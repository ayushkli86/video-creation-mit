# Private self-hosting

Run one installation for one customer. Use a separate Compose project, named volume, private configuration and host port for each installation. The local `npm run dev` server and the default Compose project both use port 4617. Stop the local server first or choose a separate loopback port and matching public origin.

## Install

Use Docker Engine with Compose v2. The image includes Node.js 22.23.5, FFmpeg 7+, ffprobe and libx264. Allow at least two CPU threads. The preflight requires 2 GiB free and recommends 10 GiB or more. Reserve additional space for originals, working copies, delivery files and backups. Rendering uses the CPU.

From the repository root, create a private environment file once.

```sh
umask 077
test -e .env || cp deploy/self-host.env.example .env
```

Set `VC_OWNER_PASSWORD` to a fresh random password of at least 16 characters. Each enabled role must have a different password. Keep the optional editor and reviewer passwords blank to disable them. For file-based passwords, mount a read-only secret readable by uid 1000, leave the corresponding inline variable empty and set the matching `_PASSWORD_FILE` variable to its container path. Supplying both a value and a file is an error.

```sh
docker compose up --build -d --wait
docker compose exec app node deploy/doctor.js
```

Visit [Home](http://127.0.0.1:4617/home) and use the exact role name as the HTTP Basic username. Confirm that the doctor can read and write the private data directory, inspect free space and run the installed codecs. The doctor checks the configuration without printing credentials.

| Login | Access |
| --- | --- |
| `owner` | Edit, review, export and administer the installation, including transfer, restore and optional provider requests |
| `editor` | Read and edit drafts, add media and prepare proposals |
| `reviewer` | Read the project and review edits, approvals and interval protections |

These logins represent roles. People sharing a password share the same identity. The local stdio MCP server runs with filesystem permissions independently of these logins. Restrict its use to trusted operators.

### Individual reviewers

Use one username per person to distinguish who approved a cut, who authorized a rehearsal and who recorded the outcome. Set `VC_USERS_FILE` to an absolute path **inside the container**. Mount a read-only secret there, readable by uid 1000, outside the data volume and the build context. Keep the required owner credential. Additional role logins remain optional.

The file is a JSON array with one object per person. Each object has exactly three strings named `id`, `role` and `password`. Use a unique lowercase username of 2–40 characters beginning with a letter. The remaining characters can be letters, digits, dots, underscores or hyphens. Role names, `local`, `imported` and `system` are reserved. Choose one of the three roles above and generate a different strong password for each login. Use a short handle you are comfortable showing to collaborators. Restart to apply changes. A malformed file stops startup. Never commit the file.

## Network and storage

The image sets `VC_BIND=0.0.0.0` inside the container. Compose publishes the host port only on `127.0.0.1`. The root filesystem is read-only. The process runs as uid 1000 with a temporary directory and a writable volume mounted at `/data`.

The application checks the host and any supplied origin against `VC_PUBLIC_ORIGIN`. Keep the default `http://127.0.0.1:4617` for local access. If using a trusted TLS reverse proxy, configure the exact HTTPS origin without a trailing slash and preserve the original host and origin. Keep the application listener private. The unauthenticated `GET /healthz` reports process availability. Check actual media and database access separately.

| Path inside the volume | Contents |
| --- | --- |
| `workspace.sqlite` and related files | Versioned workspace records |
| `episodes/` | Original recordings, working media, revisions, proposals and export jobs |
| `timeline.json` and layer assets | Independent layer composition |
| `exports/` | Local renders and MCP deliveries |
| `requests/` | MCP retry records. Keep them with their episodes |
| `retired/` | Reversible project removals and any purge receipts |

Use the [storage guide](storage.md) to check usage, review quota warnings and test a reversible removal. The [cost simulator](costs.md) estimates a dedicated installation per team. The local rehearsal never posts to a network.

Keep private footage and secrets out of the build context. The supplied ignore file admits only application files and the five example studies, the six films, their preview images and the Director music tracks. Blender and the film production scripts are unnecessary at runtime. Store protected copies of source recordings separately.

## Optional server AI

Server AI starts disabled. Editing, review, offline transcription with a separately installed model and rendering work without API access. The desktop edition can also use [installed Ollama models or a manual handoff](director.md#change-the-model). A self-hosted installation uses its own provider keys.

1. Set `VC_SELF_HOST=1` and `VC_AI_ENABLED=1`. Set `VC_AI_BUDGET_USD` for the cumulative workspace limit and `VC_AI_MAX_JOB_USD` for the per-request limit. Use positive decimal USD strings with up to six fractional digits.
2. Keep the corresponding `VC_AI_OPENAI_API_KEY`, `VC_AI_ANTHROPIC_API_KEY` or `VC_AI_XAI_API_KEY` on the server. Choose an exact model ID supported by the account. The billing check compares that ID with the response. A moving alias can cause a hold.
3. Configure one or both catalogues and recreate the service. In `.env` keep each JSON array on a single line. Each accepts up to 16 entries. Invalid structure or duplicate choices disable that catalogue. A missing key, invalid rate or per-request limit below the estimate hides that option. Check all prices against the provider contract when changing model, resolution or audio settings.

This example shows the syntax with **illustrative rates and placeholder text IDs**. Replace them before enabling requests. A server estimate uses your configuration and cannot guarantee the provider's final invoice. Set spending limits at the provider as well.

```dotenv
VC_AI_ENABLED=0
VC_AI_BUDGET_USD=10
VC_AI_MAX_JOB_USD=2
VC_AI_MODELS='[{"provider":"openai","model":"gpt-example","input":"1","output":"4"},{"provider":"anthropic","model":"claude-example","input":"2","output":"6"},{"provider":"xai","model":"grok-example","input":"1","output":"3"}]'
VC_VIDEO_MODELS='[{"model":"grok-imagine-video-1.5-lite","resolution":"720p","perSecond":"0.05"},{"model":"grok-imagine-video-1.5","resolution":"720p","perSecond":"0.1"}]'
```

- **Script model** in [Director](director.md) sends the brief and writing instructions to produce an editable script. **Agents & API → Proposal model** sends selected text to suggest a title, social copy or a shorter opening. A duration change requires explicit permission. Rates are USD per million input and output tokens. The supported families are [OpenAI Responses](https://platform.openai.com/docs/api-reference/responses/create) (`gpt-`), [Claude Messages](https://platform.claude.com/docs/en/api/messages/create) (`claude-`) and [Grok Responses](https://docs.grok.com/developers/rest-api-reference/inference/responses) (`grok-`). For a single text model leave `VC_AI_MODELS` empty and set `VC_AI_PROVIDER`, `VC_AI_MODEL`, `VC_AI_INPUT_USD_PER_MILLION` and `VC_AI_OUTPUT_USD_PER_MILLION`.
- **Video model** in Director sends a timed text prompt, aspect ratio, duration, resolution and audio preference for one [Grok Imagine generation](https://docs.grok.com/developers/model-capabilities/video/generation). Use an available model and resolution pair from `480p`, `720p` or `1080p`. The rate is USD per second. Source recordings stay on the installation. The server polls the returned job, downloads a verified MP4 from `https://vidgen.x.ai` up to 128 MiB and imports a new private project. Inspect cuts, sound and framing in each destination before approving.

Only the owner can authorize a request. Review the exact payload and estimate before confirming. The estimate expires after five minutes. The ledger reserves up to 2,000 input and 250 output tokens for a proposal, 4,096 and 1,200 respectively for a script, or the selected duration at the video rate. [Grok usage](https://docs.grok.com/developers/cost-tracking) is checked against the reservation. Changing the selection, configuration or workspace balance can require a new review.

The server never retries a billable generation automatically. Uncertain requests keep their reservation. Check the provider record before reconciling a held job. An interrupted reservation becomes eligible for review after five minutes for text and fifteen for video. The cumulative ledger is separate from simulated plan renewals. No customer subscription or payment is created.

## Cold backup

Choose a fresh archive path outside the checkout. Stop all writers, including any independently started local clients. Preserve the same Compose project name, file options and environment you used to start the service.

```sh
umask 077
archive="../vc-backup-$(date -u +%Y%m%dT%H%M%SZ).tgz"
docker compose stop
docker compose run --rm --no-deps -T app tar -C /data -czf - . > "$archive"
tar -tzf "$archive" > /dev/null
docker compose start
```

Check each command before relying on the backup. Verify a restore to a fresh volume. Archive the image version, store credentials separately and protect the backup like the original footage. The project ZIP transfers an individual episode. A cold backup contains the entire workspace.

## Restore to a new volume

Use the same application version and a **fresh** Compose project name. The command below refuses to extract into a non-empty volume. Set `archive` to the verified backup path. Stop the original project to free the host port. Its data remains available.

```sh
docker compose stop
docker compose -p vc-restore run --rm --no-deps -T app \
  sh -c 'test -z "$(ls -A /data)" && tar -C /data -xzf - && chmod 0700 /data && node deploy/recovery.js hold --service-stopped' < "$archive"
docker compose -p vc-restore up --no-build -d --wait
docker compose -p vc-restore exec app node deploy/doctor.js
```

Start the restored instance only after the hold command succeeds and reports a nonempty `heldSince`. Restore only a trusted backup. If extraction or the hold fails, keep the replacement offline. A manual filesystem copy alone cannot tell the application to hold spending. The hold blocks paid previews and confirmations even if the provider keys are already present. Editing, review and rendering remain available.

After a successful extraction, verify the latest revision, pending proposals, protected spans, approvals, playback and an existing delivery. Retry interrupted jobs from **Exports**. Keep the original volume until you have verified the replacement. To switch back, stop the restore project before starting the original.

### Reconcile after recovery

Compare the restored workspace with the service provider's account records, including activity after the backup. Check any purges, future calendar entries, uncertain outcomes and MCP requests made since the backup separately. A restored request log covers only operations captured in that backup. Keep later known requests out of automatic retries.

Stop the replacement before changing the ledger. `status` reports the ledger version and outstanding job IDs. Use one million integer units per USD. Resolve each reservation against the actual provider charge, including a confirmed zero. Then supply the verified **lifetime workspace total** across providers, including settled jobs and later known charges. Never add that total to the old balance. If the total cannot be established, leave paid AI on hold. Each write returns a new version. Refresh the shell variables after every write.

```sh
docker compose -p vc-restore stop
docker compose -p vc-restore run --rm --no-deps -T app node deploy/recovery.js status
# Run only for a listed pending job. Set these variables from verified records.
docker compose -p vc-restore run --rm --no-deps -T app node deploy/recovery.js resolve \
  --service-stopped --provider-checked --version "$version" --job-id "$job" --charged-micros "$charged"
# Use the updated version. Skip this step if reconciliation is incomplete.
docker compose -p vc-restore run --rm --no-deps -T app node deploy/recovery.js release \
  --service-stopped --provider-checked --version "$version" --total-micros "$total"
docker compose -p vc-restore start
```

Release rejects pending reservations, stale versions and a lower cumulative spend. The database records the hold, previous amount, verified total and reconciliation time. This is a manual check against provider records. It makes no provider request.

For an upgrade, take a cold backup and retain the prior image first. Rebuild with `docker compose up --build -d --wait` and rerun the doctor. Ordinary `docker compose down` preserves the named volume. Adding `--volumes` deletes the stored project data.
