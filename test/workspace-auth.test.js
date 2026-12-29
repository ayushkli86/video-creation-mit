import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAuth } from "../src/workspace/auth.js";

const hosted = {
  VC_SELF_HOST: "1",
  VC_OWNER_PASSWORD: "J7r!kD5x9FaB:3Vz",
  VC_EDITOR_PASSWORD: "River autumn blue 32",
  VC_REVIEWER_PASSWORD: "Luz de otoño 92 + 🎬",
};

function basic(name, password) {
  return "Basic " + Buffer.from(`${name}:${password}`).toString("base64");
}

function challenge(auth, authorization, headersDistinct) {
  const headers = {};
  const res = {
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    end(body) {
      this.ended = true;
      this.body = body;
    },
  };
  const actor = auth.authenticate(
    { headers: { authorization }, headersDistinct },
    res,
  );
  assert.equal(actor, null);
  assert.equal(res.statusCode, 401);
  assert.equal(res.ended, true);
  assert.match(
    headers["www-authenticate"],
    /^Basic realm="[^"]+", charset="UTF-8"$/,
  );
  assert.equal(headers["cache-control"], "no-store");
  return { headers, body: res.body };
}

test("local mode needs no credentials and ignores self-hosted configuration", () => {
  for (const flag of [undefined, "0", "true"]) {
    const auth = createAuth({ VC_SELF_HOST: flag, VC_OWNER_PASSWORD: "" });
    assert.equal(auth.enabled, false);
    const actor = auth.authenticate({ headers: {} });
    assert.deepEqual(actor, { id: "local", role: "owner" });
    assert.equal(auth.authorize(actor, "administer"), true);
  }
});

test("self-hosted Basic authentication and the complete permission matrix", () => {
  const auth = createAuth(hosted);
  assert.equal(auth.enabled, true);
  const permissions = ["read", "edit", "review", "deliver", "administer"];
  const grants = {
    owner: permissions,
    editor: ["read", "edit"],
    reviewer: ["read", "review"],
  };
  for (const [role, allowed] of Object.entries(grants)) {
    const password = hosted[`VC_${role.toUpperCase()}_PASSWORD`];
    const authorization = basic(role, password).replace("Basic ", "bAsIc  ");
    const actor = auth.authenticate({ headers: { authorization } });
    assert.deepEqual(actor, { id: role, role });
    for (const permission of [...permissions, "unknown", "toString"]) {
      if (allowed.includes(permission)) {
        assert.equal(auth.authorize(actor, permission), true);
      } else {
        assert.throws(() => auth.authorize(actor, permission), {
          httpStatus: 403,
        });
      }
    }
  }
  for (const actor of [null, {}, { role: "admin" }, { role: "__proto__" }]) {
    assert.throws(() => auth.authorize(actor, "read"), { httpStatus: 403 });
  }
});

test("missing, malformed and incorrect credentials get the same generic challenge", () => {
  const auth = createAuth(hosted);
  const expected = challenge(auth);
  const valid = basic("owner", hosted.VC_OWNER_PASSWORD);
  for (const authorization of [
    "",
    "Bearer token",
    "Basic " + Buffer.from("owner").toString("base64"),
    valid + "!",
    valid + "=",
    valid + ", " + valid,
    [valid],
    basic("owner", ""),
    basic("owner", hosted.VC_OWNER_PASSWORD + " "),
    basic("owner", hosted.VC_EDITOR_PASSWORD),
    basic("Owner", hosted.VC_OWNER_PASSWORD),
    basic("__proto__", hosted.VC_OWNER_PASSWORD),
  ]) {
    assert.deepEqual(challenge(auth, authorization), expected);
  }
  assert.deepEqual(
    challenge(auth, valid, { authorization: [valid, valid] }),
    expected,
  );
});

test("self-hosted startup rejects missing, weak, ambiguous and shared credentials", () => {
  for (const bad of [
    { VC_OWNER_PASSWORD: undefined },
    { VC_OWNER_PASSWORD: "" },
    { VC_EDITOR_PASSWORD: "" },
    { VC_REVIEWER_PASSWORD: "                " },
    { VC_OWNER_PASSWORD: "123456789012345" },
    { VC_EDITOR_PASSWORD: "12345678901234🎬" },
    { VC_EDITOR_PASSWORD: "x".repeat(32) },
    { VC_EDITOR_PASSWORD: "-".repeat(16) },
    { VC_OWNER_PASSWORD: "change-me-please-1234" },
    { VC_OWNER_PASSWORD: "owner-change-me-now" },
    { VC_OWNER_PASSWORD: "default-password" },
    { VC_OWNER_PASSWORD: "passwordpassword" },
    { VC_REVIEWER_PASSWORD: "password-12345678" },
    { VC_OWNER_PASSWORD: hosted.VC_REVIEWER_PASSWORD },
    { VC_EDITOR_PASSWORD: hosted.VC_REVIEWER_PASSWORD },
    { VC_OWNER_PASSWORD_FILE: "ambiguous-path" },
    { VC_EDITOR_PASSWORD: undefined, VC_EDITOR_PASSWORD_FILE: "" },
  ]) {
    assert.throws(
      () => createAuth({ ...hosted, ...bad }),
      (error) => {
        assert.match(error.message, /password/i);
        for (const value of Object.values({ ...hosted, ...bad })) {
          if (value?.length > 1) assert.ok(!error.message.includes(value));
        }
        return true;
      },
    );
  }
});

test("file credentials handle line endings, reject unsafe input and stay isolated", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vc-auth-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "synthetic");
  const env = { VC_SELF_HOST: "1", VC_OWNER_PASSWORD_FILE: path };
  const invalidUtf8 = Buffer.concat([
    Buffer.from(hosted.VC_OWNER_PASSWORD),
    Buffer.of(255),
  ]);
  for (const invalid of [
    undefined,
    "",
    "short",
    "multiline\nfixture 123456",
    invalidUtf8,
  ]) {
    if (invalid !== undefined) writeFileSync(path, invalid, { mode: 0o600 });
    assert.throws(
      () => createAuth(env),
      (error) => {
        assert.ok(!error.message.includes(path));
        assert.ok(!error.message.includes("fixture"));
        return true;
      },
    );
  }
  writeFileSync(path, hosted.VC_OWNER_PASSWORD + "\r\n");
  assert.throws(() =>
    createAuth({ ...env, VC_EDITOR_PASSWORD: hosted.VC_OWNER_PASSWORD }),
  );
  const first = createAuth(env);
  writeFileSync(path, hosted.VC_EDITOR_PASSWORD + "\n");
  const second = createAuth({
    ...env,
    VC_REVIEWER_PASSWORD: hosted.VC_REVIEWER_PASSWORD,
  });
  const authorization = basic("owner", hosted.VC_OWNER_PASSWORD);
  const owner = { id: "owner", role: "owner" };
  assert.deepEqual(first.authenticate({ headers: { authorization } }), owner);
  challenge(second, authorization);
  const rotated = basic("owner", hosted.VC_EDITOR_PASSWORD);
  assert.deepEqual(
    second.authenticate({ headers: { authorization: rotated } }),
    owner,
  );
  challenge(first, basic("editor", hosted.VC_OWNER_PASSWORD));
  challenge(first, basic("reviewer", hosted.VC_REVIEWER_PASSWORD));
});

test("individual logins keep the reviewer identity apart from the role and fail closed", (t) => {
  const temp = mkdtempSync(join(tmpdir(), "vc-logins-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const file = join(temp, "users.json");
  const env = { ...hosted, VC_USERS_FILE: file };
  const alice = {
    id: "alice",
    role: "reviewer",
    password: "approved coral view 47",
  };
  const lee = {
    id: "lee",
    role: "owner",
    password: "flame rail 29 salt quartz",
  };
  writeFileSync(file, JSON.stringify([alice, lee]), { mode: 0o600 });
  const auth = createAuth(env);
  for (const { id, role, password } of [alice, lee]) {
    const actor = auth.authenticate({
      headers: { authorization: basic(id, password) },
    });
    assert.deepEqual(actor, { id, role });
    assert.ok(auth.authorize(actor, "review"));
    challenge(auth, basic(role, password));
    if (role === "reviewer")
      assert.throws(() => auth.authorize(actor, "deliver"), /denied/);
  }
  for (const raw of [
    "{",
    "[]",
    JSON.stringify([alice, alice]),
    ...[
      { id: "local" },
      { id: "reviewer" },
      { id: "Alex:team" },
      { role: "admin" },
      { password: hosted.VC_OWNER_PASSWORD },
      { password: "short" },
      { unexpected: true },
    ].map((item) => JSON.stringify([{ ...alice, ...item }])),
  ]) {
    writeFileSync(file, raw);
    assert.throws(
      () => createAuth(env),
      (error) => {
        assert.match(error.message, /VC_USERS_FILE/);
        assert.ok(
          !error.message.includes(temp) &&
            !error.message.includes(alice.password),
        );
        return true;
      },
    );
  }
});
