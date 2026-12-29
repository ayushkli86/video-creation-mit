import { once } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

// Never inherit provider credentials, an active storage location, an external
// origin or a role password when launching one of the isolated smoke servers.
export async function studio(dir, settings = {}) {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith("VC_") && !/(API_KEY|PASSWORD|TOKEN|SECRET)/i.test(key),
    ),
  );
  const child = spawn(process.execPath, ["scripts/studio-fixture.js"], {
    env: { ...env, ...settings, PORT: String(port), VC_DATA: dir },
    stdio: ["ignore", "pipe", "inherit", "ipc"],
  });
  const ready = once(child.stdout, "data", {
    signal: AbortSignal.timeout(15000),
  });
  try {
    await Promise.race([
      ready,
      once(child, "exit").then(() => {
        throw Error("Test studio closed before listening.");
      }),
    ]);
  } catch (error) {
    child.kill();
    throw error;
  }
  return {
    url: "http://127.0.0.1:" + port,
    async stop() {
      if (child.exitCode !== null || child.signalCode) return;
      const done = once(child, "exit");
      child.kill();
      await done;
    },
  };
}
