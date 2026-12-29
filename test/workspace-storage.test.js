import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { apply, inventory, preview } from "../deploy/storage.js";
import { openWorkspace } from "../src/workspace/db.js";

const cli = join(
  dirname(fileURLToPath(import.meta.url)),
  "../deploy/storage.js",
);
const temp = realpathSync(mkdtempSync(join(tmpdir(), "vc-storage-")));
const template = join(temp, "template");
mkdirSync(template, { mode: 0o700 });
// Set before the editor modules load. Only synthetic data is ever touched.
process.env.VC_DATA = template;
const { createEpisode, listEpisodes, readEpisode } =
  await import("../src/episodes/store.js");
const { bootExports } = await import("../src/episodes/jobs.js");
after(() => rmSync(temp, { recursive: true, force: true }));

const A = randomUUID(),
  B = randomUUID();
const jobA = randomUUID(),
  jobB = randomUUID();
const profile = randomUUID();
const later = "2099-01-01T00:00:00.000Z";

function put(path, data = "synthetic") {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, data, { mode: 0o600 });
}

for (const [id, name, job] of [
  [A, "Synthetic A", jobA],
  [B, "Synthetic B", jobB],
]) {
  const dir = join(template, "episodes", id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  createEpisode(id, name, {
    name: "Synthetic.mp4",
    width: 320,
    height: 240,
    frames: 90,
    hasAudio: false,
    peaks: [],
  });
  put(join(dir, "original.mp4"), "o".repeat(4000));
  put(join(dir, "source.mp4"), "s".repeat(2000));
  put(join(dir, "poster.jpg"));
  put(join(dir, "deliveries", job, "tiktok", "video.mp4"));
  put(join(template, "exports", id + "-tiktok-r0-Ab12Cd", "video.mp4"));
  const db = openWorkspace(template);
  db.write("notes", id, 0, { notes: [] });
  db.write("renders", job, 0, {
    episode: id,
    job: {
      id: job,
      revision: 0,
      channels: ["tiktok"],
      created: "2026-01-01T00:00:00.000Z",
      status: "queued",
      progress: 0,
    },
  });
  db.close();
}
{
  const db = openWorkspace(template);
  db.write("brand", "global", 0, { profiles: [{ id: profile }] });
  db.write("ai", "global", 0, { jobs: [], spentMicros: 1234 });
  db.write("ai", randomUUID(), 0, { episodeId: A, status: "settled" });
  db.close();
}
put(join(template, "timeline.json"), '{"layers":[]}');
put(join(template, "exports", "edit-1-abcdef12.mp4"));

let copies = 0;
function installation() {
  const data = join(temp, "copy-" + ++copies);
  // cpSync can create the top-level directory with the caller's umask.
  mkdirSync(data, { mode: 0o700 });
  cpSync(template, data, { recursive: true });
  return data;
}

// Every file below a directory with a digest of its bytes. Links are listed,
// not followed.
function files(root, prefix = "", found = {}) {
  for (const name of readdirSync(join(root, prefix)).sort()) {
    const path = prefix ? prefix + "/" + name : name;
    const stat = lstatSync(join(root, path));
    if (stat.isDirectory()) files(root, path, found);
    else
      found[path] = stat.isFile()
        ? createHash("sha256")
            .update(readFileSync(join(root, path)))
            .digest("hex")
        : "link";
  }
  return found;
}

const only = (tree, pattern) =>
  Object.fromEntries(
    Object.entries(tree).filter(([path]) => pattern.test(path)),
  );
const ofB = (data) => only(files(data), new RegExp(B));
const project = (data, id = A) =>
  only(files(data), new RegExp("^(episodes|exports)/" + id));

function read(data, section, scope, version) {
  const db = openWorkspace(data);
  try {
    return db.read(section, scope, version);
  } finally {
    db.close();
  }
}

function write(data, section, scope, value) {
  const db = openWorkspace(data);
  try {
    db.write(section, scope, db.read(section, scope).version, value);
  } finally {
    db.close();
  }
}

function run(data, action, id = A, options = {}) {
  const plan = preview(data, action, id, options);
  return apply(data, action, id, {
    ...options,
    confirm: plan.token,
    serviceStopped: true,
  });
}

const retire = (data, options) =>
  run(data, "retire", A, { revision: 0, ...options });

test("the command needs an explicit data directory and a valid id", () => {
  for (const VC_DATA of [undefined, "", "relative/data", join(temp, "none")]) {
    const env = { PATH: process.env.PATH };
    if (VC_DATA !== undefined) env.VC_DATA = VC_DATA;
    const result = spawnSync(process.execPath, [cli, "inventory"], {
      env,
      encoding: "utf8",
    });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /VC_DATA/);
  }
  const data = installation();
  for (const id of ["../" + A, A.toUpperCase(), A.slice(0, 8), "all", ""])
    assert.throws(
      () => preview(data, "retire", id, { revision: 0 }),
      /full lowercase project id/,
    );
});

test("inventory reports each project, quota and disk without writing", () => {
  const data = installation();
  const before = files(data);
  const report = inventory(data, { minFreeBytes: 0 });
  assert.deepEqual(report.projects.map((p) => p.id).sort(), [A, B].sort());
  const a = report.projects.find((p) => p.id === A);
  assert.equal(a.name, "Synthetic A");
  assert.equal(a.sizes.original, 4000);
  assert.equal(a.sizes.working, 2009);
  assert.equal(a.sizes.deliveries, 9);
  assert.equal(a.sizes.mcpExports, 9);
  assert.equal(a.pendingRenders, 1);
  assert.equal(report.unattributedExports, 1);
  assert.deepEqual(report.warnings, []);
  assert.match(
    inventory(data, { minFreeBytes: 10, freeBytes: 1 }).warnings[0],
    /Low disk/,
  );
  assert.match(
    inventory(data, { quotaBytes: report.bytes * 1.1, minFreeBytes: 0 })
      .warnings[0],
    /Near quota/,
  );
  assert.match(
    inventory(data, { quotaBytes: 1, minFreeBytes: 0 }).warnings[0],
    /Over quota/,
  );
  assert.deepEqual(files(data), before);
});

test("preview changes nothing and confirmation is bound to it", () => {
  const data = installation();
  const before = files(data);
  const plan = preview(data, "retire", A, { revision: 0 });
  assert.equal(plan.pendingRenders.length, 1);
  assert.deepEqual(files(data), before);
  const confirm = { revision: 0, confirm: plan.token };
  assert.throws(
    () => apply(data, "retire", A, confirm),
    /Stop the service/,
    "needs the offline acknowledgement",
  );
  assert.throws(
    () => apply(data, "retire", A, { revision: 0, serviceStopped: true }),
    /Preview first/,
  );
  assert.throws(
    () => preview(data, "retire", A, { revision: 1 }),
    /revision 0, not 1/,
  );
  assert.throws(() => preview(data, "retire", A, {}), /--revision/);
  assert.throws(() => preview(data, "purge", A), /Only a retired project/);
  assert.throws(() => preview(data, "restore", A), /not been retired/);
  assert.deepEqual(files(data), before);

  put(join(data, "episodes", A, "deliveries", "late.txt"));
  assert.throws(
    () => apply(data, "retire", A, { ...confirm, serviceStopped: true }),
    /changed since the preview/,
  );
  assert.ok(existsSync(join(data, "episodes", A)));
  assert.ok(!existsSync(join(data, "retired", A)));
  assert.ok(!existsSync(join(data, ".storage.lock")));
});

test("retire and restore one project and leave the rest alone", () => {
  const data = installation();
  const before = files(data);
  const global = ["ai", "brand"].map((s) => read(data, s, "global"));
  assert.equal(retire(data).state, "retired");
  assert.deepEqual(project(data), {});
  assert.deepEqual(ofB(data), only(before, new RegExp(B)));
  assert.equal(files(data)["timeline.json"], before["timeline.json"]);
  assert.ok(files(data)["exports/edit-1-abcdef12.mp4"]);
  assert.deepEqual(
    ["ai", "brand"].map((s) => read(data, s, "global")),
    global,
  );
  assert.deepEqual(read(data, "notes", A).value, { notes: [] });
  assert.equal(read(data, "renders", jobA).value.job.status, "cancelled");
  assert.equal(read(data, "renders", jobA, 1).value.job.status, "queued");
  assert.equal(read(data, "renders", jobB).version, 1);
  const report = inventory(data, { minFreeBytes: 0 });
  assert.deepEqual(
    report.projects.map((p) => p.id),
    [B],
  );
  assert.equal(report.retired[0].state, "retired");
  assert.throws(() => retire(data), /already retired/);

  assert.equal(run(data, "restore").state, "restored");
  assert.deepEqual(project(data), only(before, new RegExp("/" + A)));
  assert.equal(read(data, "renders", jobA).value.job.status, "cancelled");
  // A second cycle keeps the earlier history in the record.
  const again = retire(data);
  assert.deepEqual(
    again.history.map((h) => h.action),
    [
      "retire-started",
      "retired",
      "restore-started",
      "restored",
      "retire-started",
      "retired",
    ],
  );
});

test("the editor hides a retired project and queues nothing for it", () => {
  assert.equal(listEpisodes().length, 2);
  retire(template);
  try {
    assert.deepEqual(
      listEpisodes().map((e) => e.id),
      [B],
    );
    assert.throws(() => readEpisode(A));
    const db = openWorkspace(template);
    const writes = [];
    bootExports({
      list: () => db.list("renders").filter((r) => r.scope === jobA),
      write: (...args) => writes.push(args),
    });
    db.close();
    assert.deepEqual(writes, []);
  } finally {
    run(template, "restore");
  }
  assert.equal(readEpisode(A).name, "Synthetic A");
  // Later copies start from an installation that never retired anything.
  rmSync(join(template, "retired"), { recursive: true });
});

test("purge waits for retention, is previewed and keeps the records", () => {
  const data = installation();
  const untouched = ofB(data);
  const ledger = read(data, "ai", "global");
  retire(data);
  assert.throws(() => preview(data, "purge", A), /Retention runs until/);
  assert.ok(preview(data, "purge", A, { now: later }));
  const before = files(data);
  const plan = preview(data, "purge", A, { retentionDays: 0 });
  assert.ok(plan.bytes > 6000);
  assert.deepEqual(files(data), before);
  const done = run(data, "purge", A, { retentionDays: 0 });
  assert.equal(done.state, "purged");
  assert.equal(done.name, undefined);
  assert.equal(done.retentionDays, 0);
  assert.deepEqual(readdirSync(join(data, "retired", A)), ["manifest.json"]);
  assert.doesNotMatch(
    readFileSync(join(data, "retired", A, "manifest.json"), "utf8"),
    /Synthetic A|Ab12Cd/,
  );
  assert.deepEqual(ofB(data), untouched);
  assert.deepEqual(read(data, "ai", "global"), ledger);
  assert.equal(read(data, "notes", A).version, 1);
  assert.throws(() => run(data, "restore"), /purged project cannot/);
  assert.throws(() => retire(data), /already purged/);
});

test("links and shared files are refused and never followed", () => {
  const outside = join(temp, "outside");
  put(join(outside, "keep.txt"), "keep");
  const cases = {
    "a link inside the project": (d) =>
      symlinkSync(outside, join(d, "episodes", A, "linked")),
    "a hard link to another project": (d) =>
      linkSync(
        join(d, "episodes", B, "source.mp4"),
        join(d, "episodes", A, "shared.mp4"),
      ),
    "a linked project folder": (d) => {
      rmSync(join(d, "episodes", A), { recursive: true });
      symlinkSync(join(d, "episodes", B), join(d, "episodes", A));
    },
    "a linked export folder": (d) => {
      const path = join(d, "exports", A + "-x-r0-Zz99Zz");
      symlinkSync(outside, path);
    },
    "a linked holding area": (d) => symlinkSync(outside, join(d, "retired")),
    "a media recovery lock": (d) =>
      put(join(d, "episodes", A, ".recover.lock"), ""),
  };
  for (const [name, damage] of Object.entries(cases)) {
    const data = installation();
    damage(data);
    const before = files(data);
    assert.throws(() => retire(data), undefined, name);
    assert.deepEqual(files(data), before, name);
    if (name !== "a linked holding area")
      assert.ok(inventory(data, { minFreeBytes: 0 }), name);
  }
  assert.deepEqual(readdirSync(outside), ["keep.txt"]);

  // A link added while retired stops both restore and purge.
  const data = installation();
  retire(data);
  symlinkSync(outside, join(data, "retired", A, "episode", "linked"));
  assert.throws(() => run(data, "restore"), /Refusing a link/);
  assert.throws(
    () => run(data, "purge", A, { retentionDays: 0 }),
    /Refusing a link/,
  );
  assert.equal(readFileSync(join(outside, "keep.txt"), "utf8"), "keep");
});

test("references and open charges block removal", () => {
  const cases = [
    [
      (d) => write(d, "ideas", B, { note: "Reuse " + A.toUpperCase() }),
      /record ideas/,
    ],
    [
      (d) => put(join(d, "timeline.json"), JSON.stringify({ from: A })),
      /timeline\.json/,
    ],
    [
      (d) =>
        put(
          join(d, "episodes", B, "proposals", randomUUID(), "proposal.json"),
          JSON.stringify({ reason: A }),
        ),
      /proposal\.json/,
    ],
    [
      (d) =>
        write(d, "ai", "global", {
          jobs: [{ id: "held-job", episodeId: A, status: "held" }],
          spentMicros: 1234,
        }),
      /reconcile the open AI charge/,
    ],
  ];
  for (const [damage, message] of cases) {
    const data = installation();
    damage(data);
    const before = files(data);
    assert.throws(() => retire(data), message);
    assert.deepEqual(files(data), before);
  }
  // A reference that appears during retention also stops the purge.
  const data = installation();
  retire(data);
  write(data, "ideas", B, { note: A });
  assert.throws(
    () => run(data, "purge", A, { retentionDays: 0 }),
    /Still referenced/,
  );
  write(data, "ideas", B, { note: "" });
  assert.equal(
    run(data, "purge", A, { retentionDays: 0 }).state,
    "purged",
    "only the current value counts",
  );
});

// Stop at the nth checkpoint, as a killed process would between two steps.
function interrupt(data, action, at, options = {}) {
  let step = 0;
  const plan = preview(data, action, A, options);
  assert.throws(
    () =>
      apply(data, action, A, {
        ...options,
        confirm: plan.token,
        serviceStopped: true,
        checkpoint: () => {
          if (++step === at) throw Error("interrupted");
        },
      }),
    /interrupted/,
  );
}

test("every interrupted step can be completed or rolled back", () => {
  // retire: journal, renders, export move, project move.
  for (let at = 1; at <= 4; at++) {
    for (const way of ["resume", "restore"]) {
      const data = installation();
      const before = project(data);
      interrupt(data, "retire", at, { revision: 0 });
      if (way === "resume") {
        assert.equal(retire(data).state, "retired");
        assert.deepEqual(project(data), {});
        assert.equal(read(data, "renders", jobA).value.job.status, "cancelled");
      }
      assert.equal(run(data, "restore").state, "restored");
      assert.deepEqual(project(data), before, way + " after step " + at);
    }
  }
  for (let at = 1; at <= 2; at++) {
    const data = installation();
    const before = project(data);
    retire(data);
    interrupt(data, "restore", at);
    assert.throws(() => run(data, "purge", A, { retentionDays: 0 }));
    assert.equal(run(data, "restore").state, "restored");
    assert.deepEqual(project(data), before);
  }
  for (let at = 1; at <= 3; at++) {
    const data = installation();
    const untouched = ofB(data);
    retire(data);
    interrupt(data, "purge", at, { retentionDays: 0 });
    assert.throws(() => run(data, "restore"), /purging project cannot/);
    assert.equal(run(data, "purge", A, { retentionDays: 0 }).state, "purged");
    assert.deepEqual(ofB(data), untouched);
  }
});

test("a leftover operator lock stops changes until it is removed", () => {
  const data = installation();
  put(join(data, ".storage.lock"), "");
  assert.throws(() => retire(data), /Another storage operation/);
  assert.ok(existsSync(join(data, ".storage.lock")));
  unlinkSync(join(data, ".storage.lock"));
  assert.equal(retire(data).state, "retired");
});

test("the command previews first and then applies the token", () => {
  const data = installation();
  const command = (...args) =>
    spawnSync(process.execPath, [cli, ...args], {
      env: { PATH: process.env.PATH, VC_DATA: data },
      encoding: "utf8",
    });
  const before = files(data);
  const shown = command("retire", A, "--revision", "0");
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /Nothing changed/);
  assert.deepEqual(files(data), before);
  const token = /--confirm ([0-9a-f]{16})/.exec(shown.stdout)[1];
  const args = ["retire", A, "--revision", "0", "--confirm", token];
  assert.match(command(...args).stderr, /service-stopped/);
  const done = command(...args, "--service-stopped");
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /is retired/);
  assert.equal(command("inventory", "--quota-gib", "0").status, 2);
  assert.match(command("purge", A).stderr, /Retention runs until/);
  assert.equal(command("delete", A).status, 1);
});
