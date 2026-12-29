import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  archiveCandidate,
  catalog,
  check,
  checkTracked,
  copyCandidate,
  dockerignore,
  editManifest,
  isRuntime,
  MANIFEST,
  readManifest,
  verifyCandidate,
} from "../scripts/source-candidate.js";
import { notices } from "../scripts/notices.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "vc-source-test-"));
after(() => rmSync(work, { recursive: true, force: true }));

function put(dir, path, data = "synthetic\n") {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), data);
}

// A tiny synthetic project with the same catalog modules and layout.
function fixture(changes = {}) {
  const dir = mkdtempSync(join(work, "project-"));
  const files = {
    "README.md": "[Server](src/server.js)\n",
    LICENSE: "Synthetic licence\n",
    "package.json": '{"type":"module","dependencies":{}}\n',
    ".dockerignore": "",
    "src/server.js": 'import "./state.js";\n',
    "src/state.js": "export const state = 1;\n",
    "studio/episodes/studies.js": 'export const studyIds = ["signal"];\n',
    "studio/episodes/films.js": "export const films = { modo: {} };\n",
    "studio/episodes/scores.js":
      'export const directorTracks = { modo12: { file: "score-modo12.m4a" } };\n',
    "examples/a.mp4": "a",
    "examples/b.mp4": "b",
    "examples/signal.mp4": "signal",
    "examples/signal.jpg": "poster",
    "examples/modo-shots.jpg": "strip",
    "examples/score-modo12.m4a": "score",
    ...changes,
  };
  for (const [path, data] of Object.entries(files)) put(dir, path, data);
  put(dir, ".agents/skills/vc-demo/SKILL.md");
  mkdirSync(join(dir, ".claude/skills"), { recursive: true });
  symlinkSync(
    "../../.agents/skills/vc-demo",
    join(dir, ".claude/skills/vc-demo"),
  );
  put(dir, MANIFEST, "# Synthetic manifest\n");
  editManifest(dir, "add", [
    ...Object.keys(files),
    MANIFEST,
    ".agents/skills/vc-demo/SKILL.md",
    ".claude/skills/vc-demo",
  ]);
  return dir;
}

const newTree = () => join(mkdtempSync(join(work, "out-")), "tree");

function inventory(dir, prefix = "") {
  return readdirSync(join(dir, prefix), { withFileTypes: true })
    .flatMap((entry) => {
      const path = prefix ? prefix + "/" + entry.name : entry.name;
      return entry.isDirectory() ? inventory(dir, path) : [path];
    })
    .sort();
}

test("a copy holds exactly the listed files and matches its receipt", async () => {
  const source = fixture();
  assert.deepEqual(await check(source), []);
  const tree = newTree();
  const result = await copyCandidate(source, tree);
  const { files, links } = readManifest(source);
  assert.deepEqual(inventory(tree), [...files, ...links.keys()].sort());
  assert.equal(
    lstatSync(join(tree, ".claude/skills/vc-demo")).isSymbolicLink(),
    true,
  );
  assert.equal(
    readFileSync(result.receipt, "utf8").trim().split("\n").length,
    files.length,
  );
  assert.deepEqual(verifyCandidate(source, tree), []);
  const again = await copyCandidate(source, newTree());
  assert.equal(again.digest, result.digest);
});

test("the receipt rejects malformed or duplicate assertions even when all expected hashes match", async () => {
  const source = fixture();
  const { tree, receipt } = await copyCandidate(source, newTree());
  const first = readFileSync(receipt, "utf8").split("\n")[0];
  appendFileSync(receipt, first + "\ninvalid\n");
  const errors = verifyCandidate(source, tree).join("\n");
  assert.match(errors, /Duplicate receipt entry/);
  assert.match(errors, /Malformed receipt line/);
});

test("a standalone Git audit catches staged data, committed extras and modified files", async (t) => {
  if (spawnSync("git", ["--version"]).error?.code === "ENOENT")
    return t.skip("Git is required for the tracked audit");
  const source = fixture();
  const git = (...args) => {
    const result = spawnSync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      {
        cwd: source,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          HOME: work,
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
        },
      },
    );
    assert.equal(result.status, 0, result.stderr);
  };
  git("init", "--template=", "--quiet");
  git("add", "-f", ".");
  git("commit", "-qm", "fixture");
  assert.deepEqual(await checkTracked(source), []);
  put(source, ".local/extra", "test");
  git("add", "-f", ".local/extra");
  assert.match((await checkTracked(source)).join("\n"), /Index differs/);
  git("commit", "-qm", "unexpected local file");
  appendFileSync(join(source, "README.md"), "changed\n");
  const errors = (await checkTracked(source)).join("\n");
  assert.match(errors, /Unlisted committed path/);
  assert.match(errors, /Committed bytes differ: README.md/);
});

test("declared licenses and integrity for every locked distribution are reviewable offline", () => {
  const lock = JSON.parse(
    readFileSync(join(root, "package-lock.json"), "utf8"),
  );
  const inventory = notices(lock);
  assert.equal(
    inventory,
    readFileSync(join(root, "THIRD_PARTY_NOTICES.md"), "utf8"),
  );
  const entries = Object.values(lock.packages).filter((pkg) => pkg.resolved);
  for (const spec of entries) assert.ok(inventory.includes(spec.resolved));
  const first = entries[0];
  for (const field of ["license", "integrity", "resolved"]) {
    const value = first[field];
    delete first[field];
    assert.throws(() => notices(lock), /Review registry/);
    first[field] = value;
  }
});

test("the archive is repeatable, strips host metadata and rejects stale copies", async (t) => {
  if (spawnSync("python3", ["--version"]).error?.code === "ENOENT")
    return t.skip("Python 3 is required for archive checks");
  const source = fixture();
  const a = await copyCandidate(source, newTree());
  const b = await copyCandidate(source, newTree());
  const dest = a.tree + ".tar.gz";
  const digest = archiveCandidate(source, a.tree, dest);
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(archiveCandidate(source, b.tree, b.tree + ".tar.gz"), digest);
  const inspection = spawnSync(
    "python3",
    [
      "-c",
      `
import hashlib, sys, tarfile
assert hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest() == sys.argv[2]
with tarfile.open(sys.argv[1]) as archive:
    members = archive.getmembers()
    assert len(members) == int(sys.argv[3])
    assert all(m.name.startswith("video-creation/") for m in members)
    assert all(m.uid == m.gid == m.mtime == 0 for m in members)
    assert not any(m.uname or m.gname or m.pax_headers for m in members)
    link = archive.getmember("video-creation/.claude/skills/vc-demo")
    assert link.issym() and link.linkname == "../../.agents/skills/vc-demo"
`,
      dest,
      digest,
      String(a.files + a.links),
    ],
    { encoding: "utf8" },
  );
  assert.equal(inspection.status, 0, inspection.stderr);
  assert.throws(() => archiveCandidate(source, a.tree, dest));
  assert.throws(
    () => archiveCandidate(source, a.tree, join(source, "public.tar.gz")),
    /outside/,
  );
  appendFileSync(join(b.tree, "README.md"), "changed");
  assert.throws(
    () => archiveCandidate(source, b.tree, newTree() + ".tar.gz"),
    /receipt/,
  );
});

test("local private material is neither copied nor required to be listed", async () => {
  const source = fixture();
  for (const path of [
    ".env",
    ".local/workspace.sqlite",
    "planning/notes",
    "exports/final.mp4",
    "inbox/family.mov",
    ".impeccable/critique/review.md",
    ".claude/settings.local.json",
    "src/.env",
    "studio/clip.mov",
  ])
    put(source, path);
  // A worktree has a .git file, and dependencies may be linked.
  put(source, ".git", "gitdir: elsewhere\n");
  symlinkSync(work, join(source, "node_modules"));
  assert.deepEqual(await check(source), []);
  const tree = newTree();
  await copyCandidate(source, tree);
  assert.deepEqual(verifyCandidate(source, tree), []);
  assert.equal(
    inventory(tree).some((path) => /env|sqlite|planning|mov$/.test(path)),
    false,
  );
});

test("unlisted decoys inside source folders stop the copy and stay out of the image", async () => {
  const source = fixture();
  const decoys = [
    "src/private-client.js",
    "studio/episodes/client-brief.html",
    "deploy/passwords.txt",
    "examples/family.jpg",
  ];
  for (const path of decoys) put(source, path);
  const problems = await check(source);
  for (const path of decoys)
    assert.ok(problems.includes("Neither listed nor excluded: " + path), path);
  await assert.rejects(copyCandidate(source, newTree()), /not ready/);
  const context = readFileSync(join(source, ".dockerignore"), "utf8");
  for (const path of decoys) assert.equal(context.includes(path), false);

  editManifest(source, "exclude", decoys);
  assert.deepEqual(await check(source), []);
  const tree = newTree();
  await copyCandidate(source, tree);
  for (const path of decoys)
    assert.equal(inventory(tree).includes(path), false, path);
});

test("verification reports extra, missing, changed and outdated files", async () => {
  const source = fixture();
  const tree = newTree();
  await copyCandidate(source, tree);
  put(tree, "src/extra.js");
  put(tree, ".git/HEAD");
  appendFileSync(join(tree, "src/state.js"), "// tampered\n");
  rmSync(join(tree, "examples/score-modo12.m4a"));
  appendFileSync(join(source, "LICENSE"), "newer\n");
  const problems = verifyCandidate(source, tree).join("\n");
  assert.match(problems, /Unexpected file: src\/extra\.js/);
  assert.match(problems, /Unexpected directory: \.git/);
  assert.match(problems, /Does not match the receipt: src\/state\.js/);
  assert.match(problems, /Missing from the candidate: examples\/score-modo12/);
  assert.match(problems, /Differs from the current source: LICENSE/);
});

test("catalog tracks, imports and links must be part of the list", async () => {
  const source = fixture();
  editManifest(source, "remove", ["examples/score-modo12.m4a", "src/state.js"]);
  const problems = (await check(source)).join("\n");
  assert.match(
    problems,
    /Catalog media not listed: examples\/score-modo12\.m4a/,
  );
  assert.match(
    problems,
    /src\/server\.js refers to an unlisted path: src\/state/,
  );
  rmSync(join(source, "examples/signal.mp4"));
  assert.match(
    (await check(source)).join("\n"),
    /Missing: examples\/signal\.mp4/,
  );
});

test("personal media, secrets, home paths and symlinks are rejected", async () => {
  const key = "sk-" + "x".repeat(40);
  const home = ["", "Users", "somebody", "clip"].join("/");
  const source = fixture({
    "src/state.js": `export const state = "${key}";\n`,
    "README.md": `[Missing](docs/absent.md) ${home}\n`,
    "examples/holiday.jpg": "personal",
  });
  put(source, "outside.txt");
  rmSync(join(source, "LICENSE"));
  symlinkSync(join(source, "outside.txt"), join(source, "LICENSE"));
  const problems = (await check(source)).join("\n");
  assert.match(problems, /Possible API key in src\/state\.js/);
  assert.match(problems, /Personal home directory path in README\.md/);
  assert.match(problems, /Media outside the catalog: examples\/holiday\.jpg/);
  assert.match(problems, /Not a regular file: LICENSE/);
  assert.match(problems, /unlisted path: docs\/absent\.md/);
  assert.equal(problems.includes(key), false);
});

test("the destination must be new and outside the source", async () => {
  const source = fixture();
  await assert.rejects(
    copyCandidate(source, join(source, "candidate")),
    /outside the source/,
  );
  const taken = newTree();
  mkdirSync(taken);
  await assert.rejects(copyCandidate(source, taken), /EEXIST/);
});

test("adding refuses files that can never be source", () => {
  const source = fixture();
  for (const path of ["planning/draft", "src/key.pem", "examples/take.mov"]) {
    put(source, path);
    assert.throws(() => editManifest(source, "add", [path]), /Not an allowed/);
  }
});

test("the repository list is complete and ready to copy", async () => {
  assert.deepEqual(
    await check(root),
    [],
    "Run node scripts/source-candidate.js check and see docs/release.md",
  );
});

test("the repository list carries the whole catalog", async () => {
  const media = await catalog(root);
  const { files } = readManifest(root);
  assert.equal(media.videos.length, 11);
  assert.equal(media.scores.length, 21);
  assert.equal(media.demo.length, 2);
  for (const path of Object.values(media).flat())
    assert.ok(files.includes(path), path);
});

test("the image context is an exact list of runtime files", () => {
  const { files } = readManifest(root);
  const context = readFileSync(join(root, ".dockerignore"), "utf8");
  assert.equal(context, dockerignore(files));
  const rules = context
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));
  assert.equal(rules[0], "**");
  for (const rule of rules.slice(1)) {
    assert.match(rule, /^![\w./-]+$/);
    assert.ok(isRuntime(rule.slice(1)), rule);
    assert.equal(lstatSync(join(root, rule.slice(1))).isFile(), true, rule);
  }
});

test("Git ignore rules do not hide a listed file", (t) => {
  const { files } = readManifest(root);
  const result = spawnSync(
    "git",
    [
      "-c",
      "core.excludesFile=/dev/null",
      "check-ignore",
      "--no-index",
      "--stdin",
    ],
    { cwd: root, input: files.join("\n"), encoding: "utf8" },
  );
  // Exit 1 means nothing matched. A candidate has no repository to ask.
  if (result.error || result.status === 128)
    return t.skip("Git repository not available");
  assert.equal(result.stdout, "");
});
