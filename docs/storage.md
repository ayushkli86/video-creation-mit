# Storage, retention and project removal

`deploy/storage.js` is an offline tool for the person who operates an installation. It reports disk use per project, warns about a quota, retires one project reversibly and purges a retired project on a separate request. It never removes anything on a schedule or because space is low.

## Before you start

1. **Stop the service and every MCP client.** The tool cannot verify this. `--service-stopped` is your statement that nothing else is writing.
2. **Take a [cold backup](self-hosting.md#cold-backup)** before the first removal.
3. **Set `VC_DATA`** to an absolute path. The tool has no default, so it cannot pick the desktop `.local` folder by accident.

In a Compose installation, keep the usual project name and options. `VC_DATA` is already `/data`.

```sh
docker compose stop
docker compose run --rm --no-deps -T app node deploy/storage.js inventory
# Run the commands below the same way, then:
docker compose start
```

For an installation run from a checkout:

```sh
VC_DATA=/absolute/path/to/data node deploy/storage.js inventory
```

## Inventory and warnings

```sh
node deploy/storage.js inventory --quota-gib 50 --min-free-gib 10
```

Each project shows originals, working media, revision history and proposals, deliveries, MCP exports and leftover temporary files. Retired projects are listed separately. **Shared and unattributed** covers the database, the layer editor, layer renders and files that belong to no single project.

The quota applies to the whole data folder, including retired projects. It can also come from `VC_STORAGE_QUOTA_GIB` in the Compose environment. The tool warns at 80% and again above 100%, and when free space is below `--min-free-gib` (10 by default). Exit status is `2` when there is a warning, `0` without one and `1` on failure. The command-line `--quota-gib` option only changes the report. To enforce a workspace limit, set `VC_STORAGE_QUOTA_GIB` to a positive decimal GiB value and restart the service and any local MCP processes with the same setting. It is unset by default. The owner sees a warning in Home at 80%. Media creation and project imports check space on entry and before committing their new files. When the check fails, the new staging files are removed. Existing projects can still be edited, reviewed, downloaded and recovered. This is an application check. Temporary work, simultaneous writers, metadata and recovery can exceed the threshold. Reserve headroom and use filesystem quotas for a strict disk ceiling. Sizes are file sizes, not allocated disk blocks. Add `--json` for scripts.

## Retire a project

Preview first. Copy the id and revision from the inventory.

```sh
node deploy/storage.js retire PROJECT_ID --revision 4
```

The preview changes nothing and prints a token. Check the name, revision and size, then confirm.

```sh
node deploy/storage.js retire PROJECT_ID --revision 4 --confirm TOKEN --service-stopped
```

The token is valid only while the project's files and pending renders stay as previewed. Retirement:

- moves `episodes/PROJECT_ID` and its `exports/PROJECT_ID-…` folders to `retired/PROJECT_ID/`
- cancels its queued and interrupted renders by adding a new record revision, keeping the earlier one
- keeps every other database record, including notes, rights, approvals and AI billing history

**Retirement frees no disk space.** The project leaves the editor, but its database records remain. In particular, its results can still appear among the comparisons of other projects.

The command refuses to continue when:

- the revision differs from the one you passed
- the project has an AI charge that is reserved or held. Verify it with the provider and reconcile it in the Studio first
- another project's current state, a shared record or a layer timeline mentions its id. Remove that mention in the Studio
- it finds a symbolic link, a hard link, a special file or a media recovery lock. Inspect these by hand

The reference check looks for the full project id. It cannot detect footage that someone copied or re-imported into another project, which is an independent copy with its own id.

## Restore

```sh
node deploy/storage.js restore PROJECT_ID
node deploy/storage.js restore PROJECT_ID --confirm TOKEN --service-stopped
```

The project returns to the same place with its history. Cancelled renders stay cancelled, so nothing starts on its own. Retry them from **Exports**. Then run the doctor, open the project and play an existing delivery.

## Purge

Purging is permanent. It is allowed only for a retired project, 30 days after retirement by default.

```sh
node deploy/storage.js purge PROJECT_ID
node deploy/storage.js purge PROJECT_ID --confirm TOKEN --service-stopped
```

If you have agreed a different period, state it in both commands with `--retention-days N`. Zero allows an immediate purge. The retention date uses the server clock.

Purge removes the retired recordings, working media, revisions, proposals, deliveries and MCP exports. It leaves `retired/PROJECT_ID/manifest.json` as a receipt with the id, revision, size, file count, dates and the retention period applied, without the project name.

## What purge does not erase

**A purge is not complete erasure of a customer's data.** Say so when answering a deletion request.

- **The workspace database** keeps titles, post text, notes, ideas, rights, calendar entries, rehearsals, results and speech reviews saved for that project, with their history. It also keeps render records and AI billing history.
- **Shared resources** such as brand profiles, accounts, layer projects, layer renders and files that cannot be attributed are never removed.
- **Copies elsewhere** are untouched: cold backups, volume or disk snapshots, restored installations, downloaded project ZIPs and deliveries, files an MCP client copied, original recordings kept outside the workspace, logs, and data sent to AI or social providers.
- **The disk itself** is not securely overwritten.

Set a retention period for backups and snapshots, and delete them under that policy. Restoring a backup made before a purge brings the project back. Keep a note of purged ids **outside** the installation, because an older backup also predates the receipt, and repeat `retire` and `purge` after such a restore. Reconcile AI spending [before enabling paid requests again](self-hosting.md#restore-to-a-new-volume).

## A full disk

1. Run the inventory. Look for large deliveries, MCP exports and temporary files.
2. Purge projects that are already retired and due. This is the only action here that frees space.
3. Otherwise enlarge the volume, or move a verified backup off the disk.

Retire and purge write a small record before moving or removing anything. On a completely full disk they stop without touching the project. Free a few megabytes or enlarge the volume, then preview again. Never delete `workspace.sqlite` or its journal to make room.

## After an interruption

Each operation records its state in `retired/PROJECT_ID/manifest.json` before acting. Run the inventory to see it.

| State       | Continue with                                                  |
| ----------- | -------------------------------------------------------------- |
| `retiring`  | `retire` again to finish, or `restore` to go back              |
| `restoring` | `restore` again                                                |
| `purging`   | `purge` again. The project can no longer be restored from here |

Preview again to get a new token. A killed process can leave `VC_DATA/.storage.lock`. After checking that no storage command is running, remove that one file. If the tool reports that both copies exist or that one is missing, stop and compare the folders with your backup.
