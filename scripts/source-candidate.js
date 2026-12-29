// Build and verify a clean source candidate from a file-by-file list.
// Only the separate "tracked" audit reads Git. Ignore rules cannot change the archive.
// See docs/release.md.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import {
  basename,
  dirname,
  join,
  posix,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { notices } from "./notices.js";

export const MANIFEST = "scripts/source-manifest.txt";
const project = fileURLToPath(new URL("../", import.meta.url));

// A listed path must also match one of these shapes.
const ALLOWED = [
  /^(\.dockerignore|\.editorconfig|\.gitattributes|\.gitignore|\.mcp\.json|\.nvmrc|\.prettierignore|t3\.json)$/,
  /^(AGENTS|CHANGELOG|CODE_OF_CONDUCT|CONTRIBUTING|DESIGN|PRODUCT|README|SECURITY|THIRD_PARTY_NOTICES|TRADEMARK)\.md$/,
  /^(LICENSE|Dockerfile|compose\.yaml|package\.json|package-lock\.json)$/,
  /^\.codex\/config\.toml$/,
  /^\.github\/(workflows|ISSUE_TEMPLATE)\/[\w-]+\.(yml|md)$/,
  /^\.github\/pull_request_template\.md$/,
  /^\.agents\/skills\/vc-[a-z]+\/(SKILL\.md|agents\/openai\.yaml)$/,
  /^\.claude\/skills\/vc-[a-z]+$/,
  /^src\/([\w-]+\/)*[\w.-]+\.js$/,
  /^studio\/([\w-]+\/)*[\w.-]+\.(js|css|html|svg)$/,
  /^deploy\/([\w-]+\.js|self-host\.env\.example)$/,
  /^docs\/[\w-]+\.(md|png|gif)$/,
  /^test\/[\w.-]+\.test\.js$/,
  /^scripts\/[\w.-]+\.(js|html)$/,
  /^scripts\/source-manifest\.txt$/,
  /^scripts\/(audit-image|archive-source)\.py$/,
  /^examples\/[\w-]+\.(js|mp4|jpg|m4a)$/,
  /^examples\/films\/[\w-]+\.(js|py|json)$/,
];

// Local state that is never a candidate and need not be listed or excluded.
const LOCAL_ANYWHERE = new Set([".git", "node_modules", "__pycache__"]);
const LOCAL_AT_ROOT = new Set([
  ".local",
  ".impeccable",
  ".ruff_cache",
  "exports",
  "inbox",
  "planning",
  "review",
]);
const LOCAL_PATHS = [
  /^examples\/[^/]+\.mp4\.build-[^/]*$/,
  /^\.claude\/(settings\.local\.json|worktrees)$/,
  /^docs\/social\.png$/,
  /(^|\/)\.DS_Store$/,
  /(^|\/)\.env(\.[^/]*)?$/,
  /\.(log|mov|mp4|pyc)$/i,
];

const SECRETS = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["API key", /\b(sk-(ant-|proj-)?|xai-)[A-Za-z0-9_-]{24,}/],
  ["access token", /\b(gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}\b)/],
];
// Placeholder account names that test fixtures may use.
const HOME_PATH =
  /\/(?:Users|home)\/(?!(?:example|me|you|user|node|runner|PRIVATE-SENTINEL)\/)[A-Za-z0-9._-]+\//;
const INTERNAL = [
  ["private planning reference", /planning\/[\w-]+\.(md|csv|pdf|html)/],
  ["local tool ref", /refs\/t3\//],
];
const BINARY = /\.(png|jpg|gif|mp4|m4a)$/;

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

export function readManifest(root = project) {
  const files = [],
    links = new Map(),
    excluded = [],
    problems = [],
    seen = new Set();
  for (const raw of readFileSync(join(root, MANIFEST), "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const omit = line.startsWith("exclude ");
    const [path, target] = (omit ? line.slice(8) : line).split(" -> ");
    if (
      !/^[\w./-]+$/.test(path) ||
      posix.normalize(path) !== path ||
      path.startsWith("/") ||
      path.startsWith("..")
    ) {
      problems.push("Invalid manifest path: " + path);
      continue;
    }
    if (seen.has(path)) problems.push("Listed twice: " + path);
    seen.add(path);
    if (omit) excluded.push(path);
    else if (target) links.set(path, target);
    else files.push(path);
  }
  return { files, links, excluded, problems };
}

// Every file and symlink under dir, relative and sorted. Never follows links.
function walk(dir, skip = () => false, prefix = "") {
  const found = [];
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix ? prefix + "/" + entry.name : entry.name;
    if (skip(path, entry)) continue;
    if (entry.isDirectory()) found.push(...walk(dir, skip, path));
    else found.push(path);
  }
  return found.sort();
}

function isLocal(path, entry) {
  // By name first: a worktree has a .git file and node_modules may be a link.
  if (LOCAL_ANYWHERE.has(entry.name) || LOCAL_AT_ROOT.has(path)) return true;
  if (entry.isDirectory())
    return LOCAL_PATHS.slice(0, 2).some((rule) => rule.test(path));
  return LOCAL_PATHS.some((rule) => rule.test(path));
}

export function unlisted(root = project) {
  const { files, links, excluded } = readManifest(root);
  const known = new Set([...files, ...links.keys(), ...excluded]);
  return walk(root, isLocal).filter((path) => !known.has(path));
}

// A listed file must be a plain file reached without any symlink.
function plainFile(root, path) {
  const full = join(root, path);
  const stat = lstatSync(full, { throwIfNoEntry: false });
  if (!stat) return "Missing: " + path;
  if (!stat.isFile()) return "Not a regular file: " + path;
  if (realpathSync(full) !== join(realpathSync(root), path))
    return "Reached through a symlink: " + path;
  return null;
}

export async function catalog(root = project) {
  const load = (name) =>
    import(pathToFileURL(join(root, "studio/episodes", name)).href);
  const [{ studyIds }, { films }, { directorTracks }] = await Promise.all([
    load("studies.js"),
    load("films.js"),
    load("scores.js"),
  ]);
  return {
    videos: studyIds.map((id) => `examples/${id}.mp4`),
    posters: studyIds.map((id) => `examples/${id}.jpg`),
    strips: Object.keys(films).map((id) => `examples/${id}-shots.jpg`),
    scores: Object.values(directorTracks).map((t) => "examples/" + t.file),
    demo: ["examples/a.mp4", "examples/b.mp4"],
  };
}

export function isRuntime(path) {
  return (
    /^(package\.json|package-lock\.json|LICENSE|deploy\/[\w-]+\.js)$/.test(
      path,
    ) ||
    /^(src|studio)\//.test(path) ||
    (/^examples\/[\w-]+\.(mp4|jpg|m4a)$/.test(path) &&
      !/^examples\/[ab]\.mp4$/.test(path))
  );
}

export function dockerignore(files) {
  return (
    [
      "# Generated from scripts/source-manifest.txt. Do not edit by hand.",
      "# Run: node scripts/source-candidate.js dockerignore",
      "**",
      ...files
        .filter(isRuntime)
        .sort()
        .map((path) => "!" + path),
    ].join("\n") + "\n"
  );
}

// Local references that must resolve inside the candidate.
function references(path, text) {
  const found = [];
  const add = (target, base = posix.dirname(path)) => {
    const clean = target.split(/[?#]/)[0];
    if (!clean) return;
    const full = posix.join(base, clean).replace(/\/$/, "");
    found.push(full);
  };
  const all = (pattern, each) => {
    for (const match of text.matchAll(pattern)) each(match[1]);
  };
  const served = (target) => {
    // Browser paths are served from studio/. Icons come from a dependency.
    if (target.startsWith("/icons/")) return;
    if (target.startsWith("/")) add(target.slice(1), "studio");
    else add(target);
  };
  if (path.endsWith(".js")) {
    all(
      /(?:\bfrom\s+|\bimport\s*\(\s*|^\s*import\s+)["'](\.{1,2}\/[^"']+)["']/gm,
      add,
    );
    all(/new URL\(\s*["'](\.{1,2}\/[^"']*)["'],\s*import\.meta\.url/g, add);
    if (path.startsWith("studio/"))
      all(/(?:\bfrom\s+|\bimport\s*\(\s*)["'](\/[^"']+\.js)["']/g, served);
    if (!path.startsWith("test/"))
      all(
        /["'`]((?:src|studio|examples|deploy|scripts|node_modules)\/[\w./@-]+\.(?:js|html|css|svg|json|mp4|jpg|woff2))["'`]/g,
        (target) => add(target, "."),
      );
  } else if (path.endsWith(".html")) {
    all(/\b(?:src|href)="([^":]+\.(?:js|css|svg|png|jpg|html))"/g, served);
  } else if (path.endsWith(".css")) {
    all(/@import\s+(?:url\()?["']([^"':]+\.css)["']/g, served);
  } else if (path.endsWith(".md")) {
    all(/\]\((?![a-z]+:|#)([^)\s]+)\)/g, add);
    all(/<(?:img|a)\b[^>]*?\b(?:src|href)="(?![a-z]+:|#)([^"]+)"/g, add);
  } else if (path === "package.json" || path === "t3.json") {
    all(
      /\b((?:src|scripts|examples|test|deploy)\/[\w./-]+\.(?:js|mp4))/g,
      (target) => add(target, "."),
    );
  }
  return found;
}

function packageOf(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

export async function check(root = project) {
  const manifest = readManifest(root);
  const { files, links, problems } = manifest;
  const listed = new Set([...files, ...links.keys()]);
  const directories = new Set(["."]);
  for (const path of listed)
    for (let dir = posix.dirname(path); dir !== "."; dir = posix.dirname(dir))
      directories.add(dir);

  for (const path of listed)
    if (!ALLOWED.some((rule) => rule.test(path)))
      problems.push("Not an allowed kind of source file: " + path);
  const present = [];
  for (const path of files) {
    const problem = plainFile(root, path);
    if (problem) problems.push(problem);
    else present.push(path);
  }
  for (const [path, target] of links) {
    const full = join(root, path);
    const skill = `../../.agents/skills/${basename(path)}`;
    if (!lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink())
      problems.push("Expected a symlink: " + path);
    else if (
      !/^\.claude\/skills\/vc-[a-z]+$/.test(path) ||
      realpathSync(dirname(full)) !== join(realpathSync(root), dirname(path)) ||
      target !== skill ||
      readlinkSync(full) !== target
    )
      problems.push("Unexpected symlink target: " + path);
    else if (!listed.has(`.agents/skills/${basename(path)}/SKILL.md`))
      problems.push("Symlink to an unlisted skill: " + path);
  }
  for (const path of unlisted(root))
    problems.push("Neither listed nor excluded: " + path);

  try {
    const media = await catalog(root);
    const expected = new Set(Object.values(media).flat());
    for (const path of expected)
      if (!listed.has(path)) problems.push("Catalog media not listed: " + path);
    for (const path of files)
      if (/^examples\/.*\.(mp4|jpg|m4a)$/.test(path) && !expected.has(path))
        problems.push("Media outside the catalog: " + path);
  } catch (error) {
    problems.push("Cannot read the media catalog: " + error.message);
  }

  let dependencies = {},
    devDependencies = {};
  if (present.includes("package.json"))
    ({ dependencies = {}, devDependencies = {} } = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    ));
  if (present.includes("package-lock.json")) {
    const lock = JSON.parse(
      readFileSync(join(root, "package-lock.json"), "utf8"),
    );
    for (const [name, entry] of Object.entries(lock.packages ?? {}))
      if (
        entry.resolved &&
        !entry.resolved.startsWith("https://registry.npmjs.org/")
      )
        problems.push("Lockfile entry outside the public registry: " + name);
    if (present.includes("THIRD_PARTY_NOTICES.md")) {
      try {
        if (
          readFileSync(join(root, "THIRD_PARTY_NOTICES.md"), "utf8") !==
          notices(lock)
        )
          problems.push("Update the npm inventory with npm run notices.");
      } catch (error) {
        problems.push(error.message);
      }
    }
  }

  const linkedMedia = new Set();
  for (const path of present) {
    const data = readFileSync(join(root, path));
    const text = data.toString(BINARY.test(path) ? "latin1" : "utf8");
    if (HOME_PATH.test(text))
      problems.push("Personal home directory path in " + path);
    if (BINARY.test(path)) continue;
    for (const [label, pattern] of [...SECRETS, ...INTERNAL])
      if (pattern.test(text)) problems.push(`Possible ${label} in ${path}`);

    for (let target of references(path, text)) {
      if (path.endsWith(".md")) linkedMedia.add(target);
      // Fonts and icons come from declared packages installed by npm ci.
      const module = target.match(/(?:^|\/)node_modules\/(.+)$/);
      if (module) {
        const name = packageOf(module[1]);
        if (
          name !== "@fontsource" &&
          !dependencies[name] &&
          !devDependencies[name]
        )
          problems.push(`${path} uses an undeclared package: ${name}`);
        continue;
      }
      // Some tests run code from the repository root.
      if (path.startsWith("test/") && !listed.has(target))
        target = target.replace(/^test\/(?=src\/)/, "");
      if (!listed.has(target) && !directories.has(target))
        problems.push(`${path} refers to an unlisted path: ${target}`);
      else if (
        isRuntime(path) &&
        /^(src|studio|deploy)\/.*\.js$/.test(path) &&
        listed.has(target) &&
        !isRuntime(target) &&
        !/^examples\//.test(target)
      )
        problems.push(`${path} needs a file left out of the image: ${target}`);
    }
    if (/^(src|deploy)\/.*\.js$/.test(path))
      for (const match of text.matchAll(
        /^\s*(?:import|export)\s+(?:[\w*{}\s,$]+?\bfrom\s*)?["']([^"'./][^"']*)["']|^[^"'`\n]*\bimport\(\s*["']([^"'./][^"']*)["']/gm,
      )) {
        const name = packageOf(match[1] ?? match[2]);
        if (
          !name.startsWith("node:") &&
          !builtinModules.includes(name) &&
          !dependencies[name]
        )
          problems.push(
            `${path} imports ${name}, which is not a runtime dependency` +
              (devDependencies[name] ? " (development only)" : ""),
          );
      }
  }
  for (const path of present)
    if (/^docs\/.*\.(png|gif)$/.test(path) && !linkedMedia.has(path))
      problems.push("Documentation media that no page links to: " + path);

  if (
    !present.includes(".dockerignore") ||
    readFileSync(join(root, ".dockerignore"), "utf8") !== dockerignore(files)
  )
    problems.push(
      ".dockerignore is stale. Run: node scripts/source-candidate.js dockerignore",
    );
  return problems;
}

// Compare the actual Git objects with the approved working bytes. A file can
// already be committed even when .gitignore and the copy operation omit it.
export async function checkTracked(root = project) {
  const problems = await check(root);
  if (problems.length) return problems;
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  if (
    realpathSync(git("rev-parse", "--show-toplevel").trim()) !==
    realpathSync(root)
  )
    return [
      "Run the tracked audit at the root of an independent Git checkout.",
    ];
  const algorithm = git("rev-parse", "--show-object-format").trim();
  const { files, links } = readManifest(root);
  const missing = new Set([...files, ...links.keys()]);
  const objects = git("ls-tree", "-r", "-z", "--full-tree", "HEAD");
  for (const record of objects.split("\0")) {
    if (!record) continue;
    const split = record.indexOf("\t");
    const path = record.slice(split + 1);
    const [mode, type, oid] = record.slice(0, split).split(" ");
    if (!missing.delete(path)) {
      problems.push("Unlisted committed path: " + JSON.stringify(path));
      continue;
    }
    const link = links.has(path);
    if (type !== "blob" || mode !== (link ? "120000" : "100644"))
      problems.push("Wrong committed type or mode: " + path);
    const data = link
      ? Buffer.from(links.get(path))
      : readFileSync(join(root, path));
    const expected = createHash(algorithm)
      .update("blob " + data.length + "\0")
      .update(data)
      .digest("hex");
    if (oid !== expected) problems.push("Committed bytes differ: " + path);
  }
  for (const path of missing) problems.push("Missing from HEAD: " + path);
  if (
    git("diff", "--cached", "--no-ext-diff", "--name-only", "-z", "HEAD", "--")
  )
    problems.push("Index differs from HEAD. Review staged changes.");
  return problems;
}

const inside = (parent, child) => {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(".." + sep);
};

export async function copyCandidate(root = project, destination) {
  const problems = await check(root);
  if (problems.length)
    throw Error("The source is not ready:\n" + problems.join("\n"));
  const tree = destination
    ? resolve(destination)
    : join(mkdtempSync(join(tmpdir(), "vc-source-")), "tree");
  const receipt = tree + ".sha256";
  const parent = realpathSync(dirname(tree));
  if (inside(realpathSync(root), join(parent, basename(tree))))
    throw Error("Choose a destination outside the source directory.");
  if (existsSync(receipt)) throw Error("Receipt already exists: " + receipt);
  mkdirSync(tree); // Fails if anything is already there.

  const { files, links } = readManifest(root);
  const sums = [];
  for (const path of files.sort()) {
    const data = readFileSync(join(root, path));
    const target = join(tree, path);
    mkdirSync(dirname(target), { recursive: true });
    // Write bytes only, leaving extended attributes behind.
    writeFileSync(target, data, { flag: "wx" });
    chmodSync(target, 0o644);
    sums.push(`${sha256(data)}  ${path}`);
  }
  for (const [path, value] of links) {
    mkdirSync(dirname(join(tree, path)), { recursive: true });
    symlinkSync(value, join(tree, path));
  }
  const text = sums.join("\n") + "\n";
  writeFileSync(receipt, text, { flag: "wx" });
  return {
    tree,
    receipt,
    files: files.length,
    links: links.size,
    digest: sha256(text),
  };
}

export function verifyCandidate(root = project, destination) {
  const tree = resolve(destination);
  const { files, links, problems } = readManifest(root);
  if (!lstatSync(tree, { throwIfNoEntry: false })?.isDirectory())
    return [...problems, "Not a directory: " + tree];
  const sums = new Map();
  if (!lstatSync(tree + ".sha256", { throwIfNoEntry: false })?.isFile())
    problems.push("Missing receipt: " + tree + ".sha256");
  else {
    const lines = readFileSync(tree + ".sha256", "utf8").split("\n");
    if (lines.at(-1) === "") lines.pop();
    for (const line of lines) {
      const match = line.match(/^([0-9a-f]{64}) {2}(.+)$/);
      if (!match) problems.push("Malformed receipt line.");
      else if (sums.has(match[2]))
        problems.push("Duplicate receipt entry: " + match[2]);
      else sums.set(match[2], match[1]);
    }
  }

  const expected = new Set([...files, ...links.keys()]);
  const directories = new Set();
  for (const path of expected)
    for (let dir = posix.dirname(path); dir !== "."; dir = posix.dirname(dir))
      directories.add(dir);
  const found = new Set(
    walk(tree, (path, entry) => {
      if (entry.isDirectory() && !directories.has(path)) {
        problems.push("Unexpected directory: " + path);
        return true;
      }
      return false;
    }),
  );
  for (const path of found)
    if (!expected.has(path)) problems.push("Unexpected file: " + path);
  for (const path of expected)
    if (!found.has(path)) problems.push("Missing from the candidate: " + path);
  for (const path of files) {
    if (!found.has(path)) continue;
    if (!lstatSync(join(tree, path)).isFile()) {
      problems.push("Not a regular file: " + path);
      continue;
    }
    const hash = sha256(readFileSync(join(tree, path)));
    if (hash !== sums.get(path))
      problems.push("Does not match the receipt: " + path);
    if (
      plainFile(root, path) ||
      hash !== sha256(readFileSync(join(root, path)))
    )
      problems.push("Differs from the current source: " + path);
  }
  for (const path of sums.keys())
    if (!files.includes(path)) problems.push("Unlisted receipt entry: " + path);
  for (const [path, target] of links)
    if (
      found.has(path) &&
      (!lstatSync(join(tree, path)).isSymbolicLink() ||
        readlinkSync(join(tree, path)) !== target)
    )
      problems.push("Wrong symlink: " + path);
  return problems;
}

// tar normally stores local usernames, timestamps and sometimes extended
// attributes. Pass an explicit inventory to the optional archive writer.
export function archiveCandidate(root, tree, destination) {
  const problems = verifyCandidate(root, tree);
  if (problems.length) throw Error(problems.join("\n"));
  const target = resolve(destination);
  const parent = realpathSync(dirname(target));
  if (
    !target.endsWith(".tar.gz") ||
    [root, tree].some((dir) => inside(realpathSync(dir), parent))
  )
    throw Error(
      "Choose a new .tar.gz file outside the source and candidate directories.",
    );
  const { files, links } = readManifest(root);
  const hashes = files
    .sort()
    .map((path) => [path, sha256(readFileSync(join(root, path)))]);
  return execFileSync(
    "python3",
    [join(project, "scripts/archive-source.py"), realpathSync(tree), target],
    {
      input: JSON.stringify({
        hashes,
        links: [...links].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      }),
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    },
  ).trim();
}

// add, exclude and remove keep the list sorted and regenerate .dockerignore.
export function editManifest(root, action, paths) {
  if (!paths.length) throw Error("Name at least one path.");
  const { files, links, excluded } = readManifest(root);
  const kept = new Set(files),
    omitted = new Set(excluded);
  for (const raw of paths) {
    const path = posix.normalize(raw.split(sep).join("/")).replace(/\/$/, "");
    kept.delete(path);
    omitted.delete(path);
    links.delete(path);
    if (action === "remove") continue;
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stat || stat.isDirectory())
      throw Error("Name an existing file: " + raw);
    if (action === "exclude") omitted.add(path);
    else if (!ALLOWED.some((rule) => rule.test(path)))
      throw Error("Not an allowed kind of source file: " + path);
    else if (stat.isSymbolicLink())
      links.set(path, readlinkSync(join(root, path)));
    else kept.add(path);
  }
  const header = readFileSync(join(root, MANIFEST), "utf8")
    .split("\n")
    .filter((line) => line.startsWith("#"));
  const entries = [
    ...[...kept].map((path) => [path, path]),
    ...[...links].map(([path, target]) => [path, `${path} -> ${target}`]),
  ].sort(([a], [b]) => (a < b ? -1 : 1));
  writeFileSync(
    join(root, MANIFEST),
    [
      ...header,
      ...entries.map(([, line]) => line),
      ...[...omitted].sort().map((path) => "exclude " + path),
    ].join("\n") + "\n",
  );
  writeFileSync(join(root, ".dockerignore"), dockerignore([...kept]));
}

async function main([command, ...args]) {
  const report = (problems, success) => {
    for (const problem of problems) console.error(problem);
    if (problems.length) process.exitCode = 1;
    else console.log(success);
  };
  if (command === "check")
    report(await check(), `${readManifest().files.length} files are ready.`);
  else if (command === "tracked")
    report(
      await checkTracked(),
      "HEAD matches the reviewed inventory, modes and file contents.",
    );
  else if (command === "copy") {
    const result = await copyCandidate(project, args[0]);
    console.log(
      `Copied ${result.files} files and ${result.links} symlinks.\n` +
        `Tree:    ${result.tree}\nHashes:  ${result.receipt}\n` +
        `Digest:  ${result.digest}`,
    );
  } else if (command === "verify" && args[0])
    report(
      verifyCandidate(project, args[0]),
      "Inventory and hashes match the source.",
    );
  else if (command === "archive" && args.length === 2)
    console.log(
      "Archive SHA-256 " + archiveCandidate(project, args[0], args[1]),
    );
  else if (["add", "exclude", "remove"].includes(command))
    editManifest(project, command, args);
  else if (command === "dockerignore")
    writeFileSync(
      join(project, ".dockerignore"),
      dockerignore(readManifest().files),
    );
  else
    throw Error(
      "Use: check | tracked | copy [new-directory] | verify <directory> | " +
        "archive <tree> <new.tar.gz> | add <file...> | exclude <file...> | remove <file...> | dockerignore",
    );
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
