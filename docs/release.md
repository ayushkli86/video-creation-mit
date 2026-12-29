# Prepare a source candidate

A source candidate is a fresh directory that contains exactly the files listed in [the source manifest](../scripts/source-manifest.txt). It leaves out Git history, local workspaces, private notes, exports and anything else that happens to be in the working copy. Making a candidate publishes nothing.

The source distribution includes the editor, MCP server, [project skills](../.agents/skills), example media, tests and build recipes. Dependencies are resolved from the public npm registry. The source package contains no installed modules, model weights, user workspace or prebuilt server image.

## Make and check a copy

```sh
node scripts/source-candidate.js check
npm run notices:check
node scripts/source-candidate.js copy
```

`copy` runs the same checks, creates a new temporary directory and prints three values. **Tree** is the candidate. **Hashes** is a SHA-256 receipt stored next to it. **Digest** identifies the whole set of files. You can pass a destination that does not exist yet, outside the repository.

```sh
node scripts/source-candidate.js verify /path/to/tree
(cd /path/to/tree && shasum -a 256 -c ../tree.sha256)
```

`verify` fails on any extra, missing or changed file, on a symlink that differs and on a copy that is older than the working files. Run it before installing anything in the tree, because `npm ci` adds files. Then test the candidate on its own.

```sh
cd /path/to/tree
npm ci
npm run doctor
npm test
```

Browser checks are described in [Contributing](../CONTRIBUTING.md#check-it-in-a-browser).

## Check the intended Git tree

In the independent checkout intended for distribution, commit only the reviewed files. Keep private history and local tool references separate. Check the author and committer fields as well as the contents. Run these checks from the root of that checkout.

```sh
npm run source:tracked
git fsck --strict
git log --all --format=fuller
git for-each-ref --format='%(refname)'
git remote -v
```

`source:tracked` compares the paths, types, modes and exact bytes in HEAD against the current manifest and working sources. It rejects staged differences and extra committed files, even when ignored locally. It checks the current tree only. Review all reachable history separately. A source tarball has no Git metadata and uses `source:check` instead.

To pass a reviewed standalone branch to a second local operator, use a Git bundle with explicit refs. Use fresh output names outside the checkout. Verify the bundle and install from a separate clone before allowing distribution.

```sh
git bundle create ../video-creation.bundle HEAD refs/heads/main
git bundle verify ../video-creation.bundle
git clone ../video-creation.bundle ../verification
cd ../verification
npm run source:tracked
npm ci
npm run doctor
npm run demo:agent
npm run test:full
```

The clone points to the local bundle. Do not copy its Git configuration into a public artifact. The branch must have a reviewed history before bundling it.

## Record dependencies

Generate the lockfile-based CycloneDX inventory outside the source tree. It includes optional platform packages. The npm 10.9.9 version bundled with the development runtime emits duplicate dependency records for this lockfile. Use the tested [npm CLI](https://docs.npmjs.com/cli/v12/commands/npm-sbom/) below for this step. The first run downloads that tool to the npm cache. Normal editor installation uses the npm version bundled with Node.

```sh
npm exec --yes --ignore-scripts --package=npm@12.2.3 -- npm sbom --package-lock-only --sbom-format=cyclonedx > ../video-creation.cdx.json
npm audit
```

Validate the file with the [CycloneDX CLI](https://github.com/CycloneDX/cyclonedx-cli). Check that component references are unique and that each dependency points to a component in the document. Repeated lockfile locations for an identical distribution share a single reference. Compare the number of distinct versions with [the dependency inventory](../THIRD_PARTY_NOTICES.md).

```sh
cyclonedx validate --input-file ../video-creation.cdx.json --input-version v1_5 --fail-on-errors
```

Inspect the inventory for local paths and record the versions of npm, Node, FFmpeg and ffprobe separately. An audit queries the configured registry and can change over time. Review [media credits](assets.md) as well. The lockfile inventory does not enumerate every library statically linked inside a platform binary.

## Make a private archive

Start with a verified tree before installing dependencies. The optional archive writer uses Python 3.9 or newer. Choose a new file outside both the checkout and the candidate.

```sh
node scripts/source-candidate.js archive /path/to/tree /path/to/video-creation.tar.gz
shasum -a 256 /path/to/video-creation.tar.gz
```

The command rechecks the copy and prints the archive SHA-256. It writes one top-level directory named `video-creation` and preserves the listed skill links. Member order, file modes, timestamps and ownership are fixed. The writer omits local account names, extended attributes and the original gzip filename. Two copies of the same tree should yield the same archive with the same Python and zlib versions. Keep the receipt and archive digest separately.

Extract into a new empty directory, copy the original receipt alongside the extracted tree as `video-creation.sha256`, and run `node scripts/source-candidate.js verify /path/to/extraction/video-creation` from the original checkout. Run `npm ci` and `npm run test:full` inside the extracted tree.

## Keep the list current

The list names every file. A new file is neither copied nor built into the image until someone lists it, and `check` fails until it is either listed or excluded.

```sh
node scripts/source-candidate.js add src/new-module.js test/new-module.test.js
node scripts/source-candidate.js exclude docs/unused-image.png
node scripts/source-candidate.js remove src/deleted-module.js
```

Each command keeps the manifest sorted and regenerates `.dockerignore`. Review both diffs. Never add a directory's contents without reading the names. Excluded names appear in the public manifest, so move a privately named file out of the repository instead.

## What the checks cover

- Listed files exist, have an allowed type and location and are not reached through a symlink.
- The videos, posters, shot strips and score tracks named by the current catalog code are all listed, and no other example media is.
- Relative imports, script paths and documentation links resolve inside the list. Server imports name runtime dependencies.
- The lockfile resolves packages from the public npm registry.
- Text is scanned for a few common key formats and references to private working material. All files are scanned for personal home directory paths.
- `.dockerignore` admits only the listed runtime files.

## What still needs a person

The checks are pattern matches. They do not prove that a file holds no secret or personal data, and they cannot see what a picture or recording shows. Before anything is shared:

1. Review every listed image, video and audio track, including its metadata, and record its origin and licence. A file's presence in the list grants no permission.
2. Choose the Git history separately. The candidate has none. Check the intended branch, author metadata and all reachable commits. Keep other branches, private references, workflow logs and issue history separate.
3. Check that the [private vulnerability channel](../SECURITY.md) works, confirm who handles reports and contributions, and verify repository permissions and branch protections before accepting outside changes.
4. Record the SHA-256 digests of the source archive, receipt, bundle and dependency inventory in a separate file. Share the expected digest through a trusted channel. Checksums alone cannot identify the publisher.
5. Treat publishing the repository, tagging a version, distributing a server image and posting an announcement as separate decisions. For a binary distribution, inspect the exact image and review corresponding sources and notices first.

## Inspect a local image

Use a separate verified copy without a workspace. The following commands build locally. Keep the archive and inventory private and outside the checkout. Use Python 3.9 or newer.

```sh
docker build -t vc-candidate:local .
docker image inspect vc-candidate:local --format '{{.Id}} {{.Os}}/{{.Architecture}}'
docker run --rm --network none --read-only vc-candidate:local ffmpeg -version
docker image save -o ../vc-image.tar vc-candidate:local
python3 scripts/audit-image.py ../vc-image.tar ../vc-inventory
```

The inspector reads a single trusted Docker save archive. It checks each application layer against the generated list and the working bytes, records Debian source package names and versions, indexes available notices by SHA-256, and lists installed Node package metadata. It fails on an extra application file even when a later layer removes it. To test the context filter, add a harmless file named `vc-canary.js` in each of `src`, `studio`, `deploy` and `examples` in a disposable copy **after** verifying the copy and **before** building.

The inventory is a starting point for review. It can include multiple versions from different layers. Check bundled libraries, architecture-specific binaries, individual marks, attribution, exact source availability and redistribution terms separately. See [media and notices](assets.md). Retain the source receipt, image ID, inventory and test results together.
