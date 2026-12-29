import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatReport, inspect, readSecret } from "../deploy/doctor.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "vc-workspace-deploy-"));
const dummyOwner = "dummy-owner-pass";
const dummyEditor = "dummy-editor-pass";

after(() => rmSync(work, { recursive: true, force: true }));

// Tests must not pick up a real installation's settings.
function cleanEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("VC_")),
  );
}

function text(name) {
  return readFileSync(join(root, name), "utf8");
}

function dataDir(name) {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function selfHostEnv(dir, extra = {}) {
  return {
    VC_SELF_HOST: "1",
    VC_PUBLIC_ORIGIN: "http://127.0.0.1:4617",
    VC_DATA: dir,
    VC_OWNER_PASSWORD: dummyOwner,
    ...extra,
  };
}

test("package files pin a private loopback install without secrets or media", () => {
  const dockerfile = text("Dockerfile");
  const compose = text("compose.yaml");
  const ignore = text(".dockerignore");
  const example = text("deploy/self-host.env.example");
  const docs = text("docs/self-hosting.md");

  assert.match(dockerfile, /FROM node:22\.23\.5-trixie-slim/);
  assert.match(dockerfile, /ffmpeg/);
  assert.match(dockerfile, /libx264/);
  assert.match(dockerfile, /USER node/);
  assert.match(dockerfile, /VC_DATA=\/data/);
  assert.match(dockerfile, /\/healthz/);
  assert.doesNotMatch(dockerfile, /VC_OWNER_PASSWORD=\S+/);

  assert.match(compose, /127\.0\.0\.1:4617:4617/);
  assert.doesNotMatch(compose, /0\.0\.0\.0:4617/);
  assert.match(compose, /VC_SELF_HOST: "1"/);
  assert.match(
    compose,
    /VC_PUBLIC_ORIGIN: \$\{VC_PUBLIC_ORIGIN:-http:\/\/127\.0\.0\.1:4617\}/,
  );
  assert.match(compose, /VC_DATA: \/data/);
  assert.match(compose, /user: "1000:1000"/);
  assert.match(compose, /vc-data:\/data/);
  assert.match(compose, /read_only: true/);

  // test/source-candidate.test.js checks the complete allow list.
  const rules = ignore.split("\n").filter((l) => l && !l.startsWith("#"));
  assert.equal(rules[0], "**");
  for (const rule of rules.slice(1)) {
    assert.match(rule, /^![\w./-]+$/);
    assert.doesNotMatch(
      rule,
      /^!(\.local|planning|inbox|exports)\/|\.env$|\.mov$/,
    );
  }

  assert.match(example, /^VC_OWNER_PASSWORD=$/m);
  assert.match(example, /^VC_EDITOR_PASSWORD=$/m);
  assert.match(example, /^VC_REVIEWER_PASSWORD=$/m);
  assert.match(example, /VC_OWNER_PASSWORD_FILE/);
  assert.doesNotMatch(example, /VC_OWNER_PASSWORD=.+/);

  assert.match(docs, /workspace\.sqlite/);
  assert.match(docs, /Cold backup/);
  assert.match(docs, /GET \/healthz/);
  assert.match(docs, /one customer/i);
  assert.match(docs, /docker compose stop/);
});

test("doctor accepts a dummy self-host env and hides password values", () => {
  const dir = dataDir("ok");
  const report = inspect({
    env: selfHostEnv(dir),
    dataDir: dir,
    selfHost: true,
  });
  assert.equal(report.ok, true, formatReport(report));
  const printed = formatReport(report);
  assert.equal(printed.includes(dummyOwner), false);
  assert.match(printed, /workspace\.sqlite/);
  assert.match(printed, /libx264/);
});

test("doctor checks local codecs and native modules without touching existing files", () => {
  const dir = dataDir("local-doctor");
  const sentinel = join(dir, ".vc-doctor-write");
  writeFileSync(sentinel, "keep");
  const report = inspect({ env: { VC_DATA: dir } });
  assert.equal(report.ok, true, formatReport(report));
  for (const name of ["sqlite", "canvas", "libx264", "aac"])
    assert.equal(report.checks.find((row) => row.id === name)?.ok, true, name);
  const noAudio = inspect({
    env: { VC_DATA: dir },
    encoders: new Set(["libx264"]),
  });
  assert.equal(noAudio.ok, false);
  assert.equal(noAudio.checks.find((row) => row.id === "aac").ok, false);
  assert.deepEqual(readdirSync(dir), [".vc-doctor-write"]);
  assert.equal(readFileSync(sentinel, "utf8"), "keep");
  if (process.platform !== "win32") {
    chmodSync(dir, 0o770);
    const shared = inspect({ env: { VC_DATA: dir } });
    assert.equal(shared.ok, false);
    assert.equal(
      shared.checks.find((row) => row.id === "permissions").ok,
      false,
    );
    chmodSync(dir, 0o700);
  }
});

test("doctor rejects missing, short and placeholder owner passwords", () => {
  const dir = dataDir("passwords");
  const missing = inspect({
    env: selfHostEnv(dir, { VC_OWNER_PASSWORD: "" }),
    dataDir: dir,
    selfHost: true,
  });
  assert.equal(missing.ok, false);
  assert.equal(
    missing.checks.find((c) => c.id === "VC_OWNER_PASSWORD").ok,
    false,
  );

  const short = inspect({
    env: selfHostEnv(dir, { VC_OWNER_PASSWORD: "too-short" }),
    dataDir: dir,
    selfHost: true,
  });
  assert.equal(short.ok, false);

  const relative = inspect({
    env: selfHostEnv(dir, { VC_DATA: "relative-data" }),
    dataDir: dir,
    selfHost: true,
  });
  assert.equal(relative.checks.find((c) => c.id === "paths").ok, false);

  const placeholder = inspect({
    env: selfHostEnv(dir, { VC_OWNER_PASSWORD: "aaaaaaaaaaaaaaaa" }),
    dataDir: dir,
    selfHost: true,
  });
  assert.equal(
    placeholder.checks.find((c) => c.id === "VC_OWNER_PASSWORD").ok,
    false,
  );
});

test("doctor reads password files and optional role passwords", () => {
  const dir = dataDir("files");
  const ownerFile = join(work, "owner.pass");
  writeFileSync(ownerFile, dummyOwner + "\n", { mode: 0o600 });
  assert.equal(
    readSecret({ VC_OWNER_PASSWORD_FILE: ownerFile }, "VC_OWNER_PASSWORD"),
    dummyOwner,
  );

  const report = inspect({
    env: selfHostEnv(dir, {
      VC_OWNER_PASSWORD: "",
      VC_OWNER_PASSWORD_FILE: ownerFile,
      VC_EDITOR_PASSWORD: dummyEditor,
    }),
    dataDir: dir,
    selfHost: true,
  });
  assert.equal(report.ok, true, formatReport(report));
  assert.equal(formatReport(report).includes(dummyOwner), false);
  assert.equal(formatReport(report).includes(dummyEditor), false);

  const weakEditor = inspect({
    env: selfHostEnv(dir, { VC_EDITOR_PASSWORD: "short-editor" }),
    dataDir: dir,
    selfHost: true,
  });
  assert.equal(weakEditor.ok, false);
});

test("doctor fails on a symlink or unwritable data path", () => {
  const real = dataDir("real-data");
  const link = join(work, "link-data");
  symlinkSync(real, link);
  const linked = inspect({
    env: selfHostEnv(link),
    dataDir: link,
    selfHost: true,
  });
  assert.equal(linked.ok, false);
  assert.equal(linked.checks.find((c) => c.id === "symlink").ok, false);

  const locked = dataDir("locked");
  chmodSync(locked, 0o555);
  try {
    const report = inspect({
      env: selfHostEnv(locked),
      dataDir: locked,
      selfHost: true,
    });
    assert.equal(report.ok, false);
    assert.equal(report.checks.find((c) => c.id === "permissions").ok, false);
  } finally {
    chmodSync(locked, 0o700);
  }
});

test("doctor CLI accepts a dummy self-host environment", () => {
  const dir = dataDir("cli");
  const env = {
    ...cleanEnv(),
    ...selfHostEnv(dir),
    VC_EDITOR_PASSWORD: "",
    VC_REVIEWER_PASSWORD: "",
  };
  const cli = spawnSync(process.execPath, [join(root, "deploy/doctor.js")], {
    encoding: "utf8",
    env,
  });
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.equal((cli.stdout + cli.stderr).includes(dummyOwner), false);
});

test("compose config interpolates dummy data", (t) => {
  const compose = spawnSync(
    "docker",
    [
      "compose",
      // Never read a real .env from the repository.
      "--env-file",
      "/dev/null",
      "-f",
      join(root, "compose.yaml"),
      "config",
    ],
    {
      encoding: "utf8",
      cwd: root,
      env: {
        ...cleanEnv(),
        VC_OWNER_PASSWORD: dummyOwner,
        VC_PUBLIC_ORIGIN: "http://127.0.0.1:4617",
        VC_EDITOR_PASSWORD: "",
        VC_REVIEWER_PASSWORD: "",
      },
    },
  );
  if (
    compose.error?.code === "ENOENT" ||
    /is not a docker command|unknown (shorthand )?flag/i.test(compose.stderr)
  )
    return t.skip(
      "Docker Compose is not installed. Configuration not checked.",
    );
  if (compose.status === 0) {
    assert.match(compose.stdout, /127\.0\.0\.1/);
    assert.match(compose.stdout, /4617/);
    assert.match(compose.stdout, /VC_SELF_HOST/);
    assert.equal(compose.stdout.includes("0.0.0.0:4617"), false);
    assert.match(compose.stdout, /dummy-owner-pass/);
  } else {
    assert.match(
      compose.stderr + compose.stdout,
      /Cannot connect|docker daemon|error during connect|failed to connect/i,
    );
    const raw = text("compose.yaml");
    assert.match(raw, /127\.0\.0\.1:4617:4617/);
  }
});

test("doctor follows server origin and login rules without printing invalid secrets", () => {
  const dir = dataDir("reject-unsafe-configuration");
  for (const VC_PUBLIC_ORIGIN of [
    "https://test:private-value@example.invalid",
    "https://example.invalid/path?secret=private-value",
    "http://example.invalid",
    "bad private-value",
  ]) {
    const report = inspect({ env: selfHostEnv(dir, { VC_PUBLIC_ORIGIN }) });
    assert.equal(report.ok, false);
    assert.equal(report.checks.find((row) => row.id === "origin").ok, false);
    assert.doesNotMatch(formatReport(report), /private-value/);
  }
  const duplicate = inspect({
    env: selfHostEnv(dir, { VC_EDITOR_PASSWORD: dummyOwner }),
  });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.checks.find((row) => row.id === "logins").ok, false);
  assert.equal(formatReport(duplicate).includes(dummyOwner), false);
});
