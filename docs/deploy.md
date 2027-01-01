# Deploying CodeChatter v2

CodeChatter runs as a small set of containers on **one Linux server with Docker**.
Caddy sits in front, gets an HTTPS certificate for your domain automatically, and
puts everything on one origin, just like `http://localhost:8080` in development.

```
Internet ──443──► caddy ─┬─ /                   → web     (Next.js)
                         ├─ /api /socket.io /ws → api     (NestJS)
                         ├─ /collab             → collab  (Hocuspocus)
                         └─ /livekit            → livekit (calls; media goes to it directly)
                  api ──► runner ──► a sandbox for each room
                  api, collab ──► postgres 18 · valkey 9     (private network only)
```

Files: [`infra/compose.yaml`](../infra/compose.yaml), [`infra/docker/app.Dockerfile`](../infra/docker/app.Dockerfile),
[`infra/caddy/Caddyfile`](../infra/caddy/Caddyfile), [`infra/.env.production.example`](../infra/.env.production.example).

## Why one server and not Vercel

- Rooms keep long-lived WebSockets open (live editing, chat). Serverless platforms close them.
- Run and the terminals use a sandbox container for each room, so the host needs Docker.
- Login cookies and every socket rely on one shared origin. Splitting web and API across providers breaks that.

Any VM works: Hetzner, DigitalOcean, AWS Lightsail/EC2, Azure, GCP.
Start with **2 vCPU, 4 GB RAM, 40 GB disk, Ubuntu 24.04**. It builds the images and suits a small team. Each room in use can take up to `SANDBOX_MEMORY_MB` (768 MB), so add memory for more rooms at once. If some rooms need more, as those that build Android apps do, set `SANDBOX_LARGE_MEMORY_MB` and their owners can pick it. Those rooms take disk too: Google's SDK, Gradle and the app's libraries come to 5 to 8 GB each, most of it in the home folder. On Kubernetes, where that folder has a volume of its own, a Flutter app built for Android needs `SANDBOX_STORAGE_GB` at 9 or more. Any owner can, so leave memory for several. On the disk, a room's files and what it installs can take 10 GB ([Disk space](#disk-space)).

## First deploy

1. **Server and domain.** Create the VM. Add a DNS `A` record for your domain (for example `code.yourname.dev`) pointing at the server's IP. Wait until `ping code.yourname.dev` shows that IP.
2. **Firewall.** Allow inbound TCP 22, 80, 443 and 7881, and UDP 443, 7882 and 3478, both in the provider's firewall and in `ufw` if it is on. Caddy needs port 80 to get the certificate; calls need the direct media/TURN ports described below.
3. **Docker.**
   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER   # log out and back in
   ```
4. **Code and settings.**
   ```bash
   git clone <your repo url> codechatter && cd codechatter
   cp infra/.env.production.example infra/.env.production
   openssl rand -hex 32            # use separate generated values for each secret
   nano infra/.env.production      # fill in every value
   ```
   Add the LiveKit settings from **Calls (video and voice)** below; Compose requires its production key and secret too.
5. **Start.**
   ```bash
   alias dc='docker compose --env-file infra/.env.production -f infra/compose.yaml'
   dc up -d --build
   dc ps                           # app services healthy, LiveKit running; "migrate" exited 0
   curl https://code.yourname.dev/api/readyz
   ```
   The first build takes about 5–10 minutes. Then open `https://<DOMAIN>` and sign up. The verification email uses your SMTP settings.
6. **Warm the templates (optional).** Rooms made from a framework template then start in seconds, with nothing to download and no "Allow installs" step. It installs each template's packages once, in a clean container, into a volume every sandbox reads (never writes). It needs Node 24 and pnpm on the server; run it again after rebuilding the sandbox image:
   ```bash
   pnpm --filter @codechatter/runner exec tsx --env-file=../../infra/.env.production scripts/warm.ts
   ```
   **Apps for Android phones,** from the Android, React Native and Flutter templates, are skipped unless you say yes to a licence. Keeping their libraries ready takes one build of each here, with Google's Android SDK. Read [its licence](https://developer.android.com/studio/terms), and if you accept it, put `ANDROID_LICENCE=accepted` in front of the same command. A Kotlin app's first build then takes two or three minutes instead of a quarter of an hour, and a React Native one's about half as long as before. A Flutter one's downloads less, and takes about as long. After an update, run it again for all three. Together they take about 2.3 GB, with none of the SDK in it: each room's owner still accepts the licence for that room.

   **Flutter itself** needs no licence. What's kept for it is the whole Flutter SDK, 2.6 GB, which each room then copies instead of downloading. Warm it again after an update of CodeChatter that brings a newer Flutter: the older one makes way.
7. **Sign-in providers (optional).** Add these redirect URLs, then set the client id and secret in `.env.production` and run `dc up -d`:
   - Google Cloud Console → Credentials → your OAuth client: `https://<DOMAIN>/api/auth/callback/google`
   - GitHub → Settings → Developer settings → OAuth Apps: `https://<DOMAIN>/api/auth/callback/github`

## Calls (video and voice)

Production uses LiveKit `v1.13.11`, direct media, TURN/UDP, and TURN/TLS on public
TCP 443. Caddy keeps the website on that same port: its layer-4 listener wrapper
matches the TURN hostname by TLS SNI, terminates its TLS and forwards the stream
to LiveKit. Other connections continue through the existing HTTPS routes.
`infra/docker/caddy.Dockerfile` builds Caddy 2.11 with caddy-l4 pinned to commit
`8e984fe3cfd65719a13339ded5a91b48e6d0cf7e`; the standard image lacks this module.

Add an A record for **`turn.<DOMAIN>` to the website server's IP**. Add AAAA only
if IPv6 reaches it too. Use a DNS-only record, not a generic HTTP/CDN proxy.
Both names need public 80/443 reachability for Caddy's certificate issuance and
renewal. Caddy manages both certificates; no certificate files go into LiveKit.

Set these in `infra/.env.production`:

```dotenv
LIVEKIT_URL=wss://code.example.com/livekit
LIVEKIT_API_KEY=codechatter-production
LIVEKIT_API_SECRET=replace-with-a-separate-generated-secret
# Optional; defaults to turn.${DOMAIN}. Keep it distinct from DOMAIN.
TURN_DOMAIN=turn.code.example.com
```

Generate a separate secret and keep key/secret on one line. Compose sets
`LIVEKIT_KEYS` and the same TURN hostname in both services. LiveKit receives
`LIVEKIT_TURN_DOMAIN` through its pinned version's generated environment flag;
YAML does not expand variables. `LIVEKIT_URL` defaults to `wss://${DOMAIN}/livekit`.
The production API does not issue call tokens with missing LiveKit settings.

Caddy sends PROXYv2 with the decrypted stream, preserving the client's address.
Its TURN TLS policy explicitly accepts `stun.turn` ALPN, while retaining legacy
HTTP/1.1 negotiation and ACME's TLS challenge protocol.
The dedicated network fixes Caddy at 172.30.250.2 and LiveKit at 172.30.250.3,
so startup order cannot consume the proxy's reserved address.
LiveKit trusts only Caddy's 172.30.250.2/32 on the dedicated `turn-proxy`
network. Its internal 5349 listener uses `external_tls: true`, while browsers are
given **`turns:turn.<DOMAIN>:443?transport=tcp`**. Host 5349 is not published. If the
172.30.250.0/29 subnet overlaps your network, change its subnet and both addresses
in Compose and the matching trusted /32 in `infra/livekit/livekit.yaml` together.

| Public port | Purpose |
| --- | --- |
| TCP 80 | Certificate validation and HTTPS redirect |
| TCP 443 | Website HTTPS/WSS and TURN/TLS, selected by hostname |
| UDP 443 | Website HTTP/3 |
| TCP 7881 | Direct WebRTC TCP fallback |
| UDP 7882 | Direct media |
| UDP 3478 | Existing TURN/UDP |

Keep NAT mappings one-to-one. LiveKit discovers its public media IP; it must be
reachable. Embedded relay allocation sockets remain inside the container; do not
publish internal 30000–40000. A private media IP may need an explicit exact SFU
/32 in `turn.allow_restricted_peer_cidrs`, never whole private ranges. Test the
relay/hairpin path from outside.

Validate with test env values, then update during maintenance because replacing
LiveKit interrupts active calls:

```sh
docker compose --env-file /path/to/test.env -f infra/compose.yaml config --quiet
docker build -f infra/docker/caddy.Dockerfile -t codechatter-caddy:2.11-l4-8e984fe .
dc up -d --build caddy livekit
curl --fail https://code.example.com/livekit/    # OK: signalling only
openssl s_client -connect turn.code.example.com:443 -servername turn.code.example.com -verify_return_error </dev/null
```

The TLS check needs the correct TURN hostname and a trusted certificate chain.
It proves TLS, not authenticated media. `config` without `--quiet` prints resolved
secrets. Check startup/certificate errors in the Caddy and LiveKit logs.

For an **external relay check**, open `chrome://webrtc-internals` or
`edge://webrtc-internals`, then join a call in two browsers on different networks.
Repeat from an actual HTTPS-only network or a controlled client network allowing
DNS and outbound TCP 443 while blocking UDP and TCP 7881. A working fallback has a
selected/succeeded pair with local candidate `relay`, the TURN URL
`turns:turn.code.example.com:443?transport=tcp`, relay protocol TLS when reported,
and increasing media bytes/decoded video frames. Also share and stop a screen.
A direct call, TLS handshake, or UDP relay alone does not prove that path. Strict
HTTP CONNECT proxies or TLS inspection can still reject non-HTTP TURN traffic;
test the real policy rather than assuming that every TCP 443 network permits it.

### Development relay and screen-share tests

Development TURN/UDP is bound to **127.0.0.1:3478**, with loopback RTC candidates
and only peer 127.0.0.1/32 permitted. `advertise_internal_ip: true` preserves native
interface candidates alongside Docker's loopback mapping, supporting both direct
published-port traffic and TURN's in-container media path.
The loopback-only fixture is for browsers on this machine. Check conflicts with
`ss -lunp '( sport = :3478 )'` on Linux or
`Get-NetUDPEndpoint -LocalPort 3478` in PowerShell. If occupied, change
`turn.udp_port` in the dev LiveKit YAML and both 3478 values in that service's dev
Compose mapping to the same unused port. Recreate only LiveKit:

```sh
docker compose -f infra/compose.dev.yaml up -d --no-deps --force-recreate livekit
cd apps/web
node test/call-relay.e2e.mjs
node test/call-screen-share.e2e.mjs
node test/call.e2e.mjs
```

`?callRelay=1` sets `iceTransportPolicy: relay` only in non-production builds.
Production ignores it. Tests inject a wrapper around the public browser peer
connection API; no app hook exposes room objects, tokens, addresses or ICE secrets.
For loopback BASE URLs, the relay test also uses Chromium's
`--allow-loopback-in-peer-connection`; it enables that local adapter without
changing candidates or the relay policy. The relay test requires selected relays, media bytes and increasing decoded
frames, then proves removal of TURN prevents a call. Screen-share tests use Edge
automatic tab selection and verify remote frames and tile removal. These local
UDP checks are separate from the external TURN/TLS check above.

For Kubernetes certificates, the dedicated TURN 443 LoadBalancer, external TLS
termination and renewal, see the [chart README](../infra/helm/codechatter/README.md).

## Updating

```bash
git pull
dc up -d --build        # rebuilds changed images; migrations run automatically
docker image prune -f   # reclaim space from old images
```

## Know when something is wrong

Prometheus, Alertmanager and Grafana run beside the app, and write to you when a service is down, the disk is full, a backup is missing or somebody is guessing passwords: [turn it on](metrics.md#on-a-server). [What to do about an alert](alerts.md) has each one.

## Day to day

| Task | Command |
|---|---|
| Logs | `dc logs -f api` (or `web`, `collab`, `caddy`) |
| Restart one service | `dc restart api` |
| Database shell | `dc exec postgres psql -U codechatter` |
| Backup now | `dc run --rm --no-deps backup now` |
| Restore drill | Restore a completed archive into a scratch database; see **Backups** below |
| Stop everything | `dc down` (data stays in Docker volumes; `down -v` deletes it) |

**GitHub activity in chat** (a room's Source Control view → Activity in chat) needs GitHub to reach `APP_URL/api/github/webhooks/<room>`, so it works on a public address, not on localhost. Each delivery must be signed with the room's secret; nothing else is accepted on that path.

## Backups

Production Compose builds `infra/backup/Dockerfile`: PostgreSQL 18 client tools,
rclone **1.70.3** copied from its pinned official image, and time-zone data. The
`backup` service runs at **03:00 in `BACKUP_TZ`**, which defaults to UTC. Set an IANA
zone such as `Asia/Kolkata` to match the server's local clock. Archive names always
use UTC: `codechatter-YYYY-MM-DDTHHMMZ.dump`, with a matching `.dump.sha256`.

This backs up the database: accounts, organisations, rooms, persisted Yjs text
documents, checkpoints, chat, audit events and webhook configuration/deliveries.
Valkey sessions/caches and sandbox volumes are excluded; sandboxes are scratch
space. Binary room files and recordings live in the app's object store, outside
Postgres: these archives preserve their database references, not their object
payloads. Protect that separate bucket with its own versioning/replication policy.
This is a logical database backup, not continuous WAL archiving or point-in-time
recovery. Recovery may lose changes since the last successful nightly dump.
Keep matching production settings and encryption/authentication keys in a secure
secret manager separately, `DATA_KEY` above all: the code, chat and keys in the dump can't
be read without it. The dump does not back up `.env.production`, container
images or cluster-wide Postgres roles. A replacement server must recreate the
`codechatter` database owner and use the original app encryption keys.

The dump is written to a temporary filename, checked with `pg_restore --list`,
then published with its checksum. A shared volume lock prevents backup/restore
overlap. A failed dump, check, upload or prune exits non-zero. Logs end with
`backup ok: <file> <size> <duration>s` or `backup FAILED: <reason>` and never print
database passwords or S3 credentials.

### Off-server storage and retention

Add these to **`infra/.env.production`**, using a private bucket on a different
server or provider. These are separate from the app's `S3_*` settings:

```dotenv
BACKUP_TZ=UTC
BACKUP_S3_URL=s3://your-private-backups/codechatter
BACKUP_S3_ENDPOINT=https://s3.your-provider.example
BACKUP_S3_REGION=us-east-1
BACKUP_S3_ACCESS_KEY=replace-with-a-backup-only-access-key
BACKUP_S3_SECRET_KEY=replace-with-its-secret
BACKUP_S3_FORCE_PATH_STYLE=true
```

For AWS S3, leave the endpoint empty and use the bucket's region. For other
S3-compatible stores, use their endpoint and region. Grant list/get/put/delete
only for this dedicated backup prefix; deletion is needed for retention. Keep
the bucket private and use HTTPS. Server-side encryption and provider versioning
are additional bucket settings; account for retained versions in storage costs.

```sh
dc up -d --build backup
dc logs --tail=30 backup
```

For an immediate run when the scheduler is idle, use `dc run --rm --no-deps
backup now`. A second run in the same UTC minute is refused instead of
overwriting a completed archive. After fixing a failure, retry in a later minute.
The scheduler checks the local clock every 30 seconds, catches up once after
03:00 if it was down, and records each attempted calendar day before running.
A scheduled backup that fails is tried again an hour later, up to three more times
that day; what's left to try is kept in `/backups/retry`, so a restart doesn't lose
it. Alert on `last-failure` all the same: it goes once a backup works.
A skipped local hour during a time-zone change runs at the first observed time
after 03:00; repeated hours do not duplicate that day's scheduled attempt.

Without an S3 URL and credentials, archives stay on the `backups` Docker volume
at `/backups`; the log explicitly says they are **not off the server**. Local-only
storage does not protect against losing the host. The default retention is the
union of **7 daily, 4 Sunday and 6 first-of-month backups**, applied independently
to local and S3 inventories. Override `BACKUP_KEEP_DAILY`, `BACKUP_KEEP_WEEKLY` and
`BACKUP_KEEP_MONTHLY` if needed. A backup can satisfy more than one category.
The current run and newest timestamp are protected even after a clock rollback;
this can retain an extra archive. Each deletion is logged. Use one deployment
as the writer of a given S3 prefix; the filesystem lock does not span clusters.
Allow space for retained archives plus an extra dump-sized temporary copy used
to verify S3 uploads. A scratch restore also needs room for a second database on
the Postgres volume. Pruning happens after the new backup is safely published;
a full disk fails the run rather than deleting old copies first.

List completed local files without starting another scheduler:

```sh
dc run --rm --no-deps --entrypoint sh backup -c 'ls -lh /backups/codechatter-*.dump /backups/codechatter-*.dump.sha256'
```

### Monthly restore drill

Run this monthly and record its output. It uses the latest completed nightly
archive and leaves the live database and application services running. Check the
filename's UTC date against last night's expected run, especially after changing
time zones or fixing the server clock. If there is no archive, stop and investigate.

```sh
LAST_BACKUP=$(dc run --rm --no-deps --entrypoint sh backup -c 'for f in /backups/codechatter-*.dump; do test -f "$f.sha256" && printf "%s\n" "$f"; done | sort | tail -n 1')
test -n "$LAST_BACKUP"
SCRATCH="codechatter_restore_$(date -u +%Y%m%dT%H%M%S)_$$"
dc run --rm --no-deps -e BACKUP_RESTORE_DATABASE="$SCRATCH" backup restore "$LAST_BACKUP"
dc exec -T postgres psql -U codechatter -d "$SCRATCH" -v ON_ERROR_STOP=1 -c 'SELECT count(*) AS users FROM public."user"; SELECT count(*) AS rooms FROM public.rooms; SELECT count(*) AS snapshots FROM public.doc_snapshots; SELECT count(*) AS checkpoints FROM public.checkpoints; SELECT count(*) AS audit_events FROM public.audit_events;'
# Drop only the scratch database named above after reviewing the results.
dc exec -T postgres dropdb -U codechatter "$SCRATCH"
```

Good means: checksum and archive checks succeed, restore exits zero, all five
tables can be read, and counts match the data expected at backup time (zero can
be valid for an unused feature). For stronger confidence, check a known room or
checkpoint too. Default restoration creates a unique
`codechatter_restore_<stamp>` database and refuses to reuse an existing one.
To exercise the off-server copy instead, use its full key as the restore argument:

```sh
dc run --rm --no-deps backup restore s3://your-private-backups/codechatter/codechatter-YYYY-MM-DDTHHMMZ.dump
```

Both local and S3 restoration check the companion checksum **before creating or
replacing a database**. Restore only trusted archives: checksums detect corruption,
not malicious changes to both the dump and checksum.

### Restore the live database

For recovery, first choose and drill the archive as above. Stop the app writers
and the backup scheduler; leave Postgres up. Coordinate a maintenance window:

```sh
dc stop web api collab runner backup
# Type codechatter at the prompt only after checking the selected archive.
if dc run --rm --no-deps -e BACKUP_APP_STOPPED=yes backup restore /backups/codechatter-YYYY-MM-DDTHHMMZ.dump --into-live; then
  printf '%s\n' 'Restore completed. Check the printed row counts before restarting writers.'
else
  printf '%s\n' 'Restore failed; the live database is as it was.' >&2
fi
```

After a successful restore, reviewed counts and any required schema migrations,
restart access separately:

```sh
dc up -d web api collab runner backup
```

`--into-live` requires both the stopped-app acknowledgement and typed database
name; remaining database connections cause refusal. The archive is restored into a
new database beside the live one, and only once that has worked are the two
renamed, both or neither. If anything fails before then, the live database hasn't
been touched, and the apps can be started again.

The app then has the archive's data, without the changes made after it. The
database it replaced is kept as `codechatter_before_<stamp>` (the restore prints
its name), so you can still read those changes, or go back. Postgres needs room for
both. Drop the old one once you're sure:

```sh
dc exec -T postgres dropdb -U codechatter codechatter_before_YYYYMMDDHHMMSS_xxxxxxxx
```

Do not use `down -v`: it removes the database and backup volumes. After recovery, use the app's normal
migration/update procedure if the archive predates the deployed schema. Valkey
can still contain sessions or cache entries for newer data; invalidate those
through a separately planned cache reset before reopening access if necessary.

### Detect a missed backup

With the [monitoring](metrics.md#on-a-server) on, you get mail when no backup has worked for 26 hours, and there's
nothing more to do. Instance admin → Health shows when the last one was, with or without it. Otherwise:

`/backups/last-success` contains completion time as Unix seconds; `last-failure`
records a safe failure reason. Alert on a failure log/status and on no success in
26 hours. This one-line check exits non-zero on missing, stale or future success
time; run it hourly from host cron or an uptime monitor using the same `dc` command:

```sh
dc run --rm --no-deps --entrypoint sh backup -c 'test -s /backups/last-success && last=$(cat /backups/last-success) && now=$(date -u +%s) && test "$last" -le "$now" && test "$((now-last))" -le 93600'
```

Cron does not inherit an interactive shell alias: expand `dc` to
`docker compose --env-file /absolute/path/infra/.env.production -f /absolute/path/infra/compose.yaml`.
On Kubernetes, enable the chart's backup settings and alert when the CronJob's
`.status.lastSuccessfulTime` is absent or older than 26 hours; see the
[chart README](../infra/helm/codechatter/README.md). Kubernetes-managed external
databases are excluded from this CronJob and need their provider's backup policy.

The isolated local drill is `sh infra/backup/test-backup.sh`; it owns its own
Postgres, S3 server, network and volumes and cleans them up. It never connects to
the shared dev database.

## Safety rules the stack enforces

- **The API refuses to start** if `APP_URL` is not `https://`. Production cookies are Secure, so over plain http nobody could stay signed in.
- **The API also refuses to start** if `SMTP_HOST` points at a dev mail catcher.
- **The API and collab refuse to start** without `DATA_KEY`, or without one that the database's code is encrypted with.
- **Compose stops with a clear message** if a required secret is empty.
- **Caddy exposes HTTP/HTTPS; LiveKit exposes only media and TURN.** Postgres and Valkey have no public ports, and LiveKit signalling stays behind Caddy.
- **The app containers run as the unprivileged `node` user.**
- **Images never contain `.env` files or spikes.** The Dockerfile has its own allow-list ignore file.

**Use new secrets, never the old app's (v1).** Its Google and GitHub client secrets, Gmail sign-in and database password were changed on 27 December. Put the server's in `infra/.env.production` only.

## The data key

`DATA_KEY` encrypts the code, chat, interviews and keys in the database, and the files and recordings in the object store ([what it covers](security.md#secrets)).

**Keep a copy of it in a password manager.** Without it, neither the database nor any backup of it can be read, by anyone. Don't keep it beside the backups.

**To change it,** once a year or after a leak:

1. Make one with `openssl rand -hex 32`, and put it before the old one in `infra/.env.production`: `DATA_KEY=new,old`.
2. Run `dc up -d`. The API and collab restart, and the API starts encrypting everything again with the new key. Rooms work meanwhile.
3. When **Instance admin → Health** says "An older key isn't needed any more", take the old one out and run `dc up -d` again.
4. Keep the old key as long as you keep backups from before.

With several copies of a service, restart in two steps, so that none meets a key it doesn't have: first `old,new` everywhere, then `new,old`.

**On a server that ran without one,** set it and restart: what's there is encrypted in the background. Then clear what's left of the unencrypted copies:

- Make a new backup, and delete the ones from before.
- When few people are on, have Postgres write its tables afresh. Each is locked while it's done:

  ```sh
  dc exec postgres psql -U codechatter -c "vacuum full doc_updates" -c "vacuum full doc_snapshots" -c "vacuum full checkpoints" -c "vacuum full messages" -c "vacuum full ai_traces" -c "vacuum full rooms" -c "vacuum full room_repos" -c "vacuum full notifications" -c "vacuum full interviews" -c "vacuum full interview_questions" -c "vacuum full interview_answers" -c "vacuum full interview_runs" -c "vacuum full interview_scorecards" -c "vacuum full webhooks"
  ```

## Interviews and assessments

Recording assessments needs the object store (`S3_*`). Recordings are deleted `INTERVIEW_RECORDING_RETENTION_DAYS` (30) after they're made. They're large, at about 250 MB an hour per candidate for webcam and screen, so size the store for that. Check the law where your candidates are before turning recording or the AI review on: `docs/interviews.md` has what each does.

## The security policy (CSP)

Every page carries a Content-Security-Policy with a nonce of its own (`apps/web/lib/csp.ts`, and why in `docs/adr/0010-content-security-policy.md`). You only need to think about it in two cases:

- **LiveKit somewhere other than this site's `/livekit`:** set `LIVEKIT_URL`. Compose and the Helm chart pass it to the web service, and the policy allows that host.
- **A self-hosted draw.io:** set `NEXT_PUBLIC_DRAWIO_URL` when you **build** the image, as the Diagrams tool reads it then too.

If a call or a diagram doesn't connect, look in the browser's console for "Content Security Policy".

## Showcase on Vercel (free)

The landing page can go live on its own, with no app behind it: the code, a demo video and how to run it, for anyone you send the link to. Its sign-in buttons become "Watch the 2-minute demo", "See the code" and "Run it yourself", and the app's pages lead back home (`apps/web/lib/showcase.ts`).

In Vercel, import the repository and set:

- **Root Directory:** `apps/web` (the framework, Next.js, is detected)
- **Build Command:** `cd ../.. && pnpm turbo run build --filter=@codechatter/web`, which builds the workspace packages the web app uses first
- **Environment variables**, read at build time:
  - `NEXT_PUBLIC_SHOWCASE=1`
  - `NEXT_PUBLIC_REPO_URL=https://github.com/<you>/<repo>`
  - `NEXT_PUBLIC_DEMO_VIDEO_URL=<the video>` (optional)

The same works as a container: build `infra/docker/app.Dockerfile` with `--target web` and those three as `--build-arg`s. That container is how showcase mode was tested; a Vercel deployment itself hasn't been tried yet.

## On Kubernetes

The Helm chart [`infra/helm/codechatter`](../infra/helm/codechatter/README.md) runs the same app on a cluster, with one difference: each room's sandbox, databases and package proxy run on that cluster too, a namespace per room (`RUNNER_DRIVER=kubernetes`). Its defaults are a demo on Docker Desktop's built-in Kubernetes: `pnpm k8s:images`, `pnpm sandbox:build`, `helm install`, then http://localhost:8090. Its README lists what to change for production.

Each part of the app reaches only what it uses, where the cluster enforces NetworkPolicies. The databases open no connection to anywhere, and only the API is meant to go out to the internet, besides calls' media and backups to your bucket. That's on by default and usually needs nothing from you. For production, tell the chart where your ingress controller, database and Prometheus are, and [check that your cluster enforces it](../infra/helm/codechatter/README.md#check-that-the-cluster-enforces-them). The chart also makes a `METRICS_TOKEN` for [your Prometheus](../infra/helm/codechatter/README.md#monitoring).

Upgrade with `helm upgrade --reset-then-reuse-values`. Plain `--reuse-values` doesn't know the settings added since, and stops.

## The AI

Off until you choose a provider. Set these in `infra/.env.production`, then run `dc up -d`:

| Provider | Settings |
|---|---|
| Anthropic | `AI_PROVIDER=anthropic`, `AI_MODEL`, `ANTHROPIC_API_KEY` |
| OpenAI | `AI_PROVIDER=openai`, `AI_MODEL`, `OPENAI_API_KEY` |
| Anything with OpenAI's API (OpenRouter, Groq, Gemini) | the same, and `OPENAI_BASE_URL` |
| Ollama on this server | `AI_PROVIDER=ollama`, `AI_MODEL`. It has to listen on Docker's address, not only on localhost (`OLLAMA_HOST=172.17.0.1`), and never on the public one |

- **What it can cost:** each person gets `AI_RATE_LIMIT` (30) questions per `AI_RATE_WINDOW_SECONDS` (600), and code in a room `AI_GATEWAY_RATE_LIMIT` (120) calls. An organisation can also set a monthly budget in Settings, Policies.
- **Other models:** `AI_COMPLETE_MODEL` for suggestions as you type, `AI_TASK_MODEL` for automations, `AI_EMBEDDING_MODEL` for Ask the codebase and for searching a database by meaning. Each is optional.
- **An organisation's own account:** its owners and admins can put in their own provider and key for their rooms (Settings, AI account), also when the server has none. Their address has to be public, over https; name one inside your network in `AI_ORG_PRIVATE_HOSTS`.
- **What's kept:** calls stay in a room's Traces for `AI_TRACES_DAYS` (14); 0 keeps none.

On Kubernetes the same settings go in the chart's `ai` values.

## Binary files (images, PDFs, fonts)

Text files live in the room's document. Binary files (up to 20 MB from an upload, 5 MB from a program in the sandbox) are kept in an **S3-compatible bucket**: AWS S3, Cloudflare R2, Backblaze B2, MinIO or SeaweedFS. Without one, the app works as before: uploads of binary files are refused with a message, and binaries made in a sandbox stay there.

1. Make a private bucket, and a key that can read, write and delete objects in it (nothing else).
2. Set these in `.env.production`, then run `dc up -d`:
   ```
   S3_ENDPOINT=https://s3.eu-west-1.amazonaws.com   # or https://<account>.r2.cloudflarestorage.com, …
   S3_REGION=eu-west-1                               # "auto" on R2
   S3_BUCKET=codechatter-files
   S3_ACCESS_KEY=…
   S3_SECRET_KEY=…
   ```
3. Check it: upload an image in a room (Files view, More file actions, Upload files); it opens as an image for everyone, and `ls` in the room's terminal shows it.

Objects are kept under `rooms/<room code>/<sha256>`, encrypted with `DATA_KEY` ([the data key](#the-data-key)). Only the API reaches the bucket: browsers get files from it once it has checked the room, and so does the runner. The bucket needs no public access and no CORS. Files are deleted with their room. Before that, one goes once nothing in the room has used it for 30 days (`UNUSED_FILES_DAYS`; 0 keeps them): a picture that was replaced, a chart a program has drawn again since. What History or a deleted file could bring back counts as used.

Give each installation a bucket of its own: files of rooms that an installation doesn't know are deleted.

## Disk space

Two limits keep rooms from filling the server. Both work without being set up.

- **Each room** may take twice `SANDBOX_STORAGE_GB` (5, so 10 GB): its files, and its home folder with what it has installed. A room over that stops. Someone in it opens a terminal, where files can be deleted and not written, and it starts as usual once it's under nine tenths of the limit.
- **The server** keeps `SANDBOX_DISK_RESERVE_GB` (3) free. With less left, no sandbox or database starts, and a room or database that's writing to the disk stops. Rooms that aren't writing carry on.

Instance admin → Health shows how much is left, and marks the runner as down while the disk is nearly full. With [monitoring](metrics.md#on-a-server), an alert comes at twice what's kept free. To make room:

```sh
docker system df             # what takes it
docker image prune -a        # images no container uses, such as earlier versions
docker builder prune         # what builds left behind
```

Never run `docker volume prune -a`, or `docker system prune --volumes`: a sleeping room's files are in volumes no container uses.

## gVisor

By default rooms' code shares the server's kernel. If people you don't know can run code, put gVisor between them: [Security](security.md#the-kernel) says what it protects.

1. **Install it** on the server, on Ubuntu or Debian (gVisor's [own guide](https://gvisor.dev/docs/user_guide/install/) has other ways):
   ```bash
   curl -fsSL https://gvisor.dev/archive.key | sudo gpg --dearmor -o /usr/share/keyrings/gvisor.gpg
   echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/gvisor.gpg] https://storage.googleapis.com/gvisor/releases release main" | sudo tee /etc/apt/sources.list.d/gvisor.list
   sudo apt-get update && sudo apt-get install -y runsc
   sudo runsc install                              # adds it to /etc/docker/daemon.json
   sudo systemctl reload docker
   docker run --rm --runtime=runsc alpine uname -r # ends in "-gvisor"
   ```
   Don't make it Docker's default runtime: the app's own containers and the package proxy need Docker's.
2. **Turn it on:** set `SANDBOX_RUNTIME=runsc` in `infra/.env.production`, and run `dc up -d`.
3. **Check:** `dc logs runner` says "sandboxes run with runsc", and **Instance admin → Health** says the same.

Each room's containers are made again the next time it's used, and keep their files and databases. To go back, empty the setting.

**What it costs:** calculating is as fast, and starting a small program takes a few hundredths of a second longer. Work on thousands of small files is four to nine times slower, so installing packages takes longer. [ADR 0011](adr/0011-gvisor.md) has the measurements.

On Kubernetes, set `runner.sandbox.runtimeClass` in the Helm chart to your cluster's RuntimeClass for gVisor.

## Not in production yet

- **Dev-server previews.** Compose doesn't route `PREVIEW_ORIGIN` yet, so previews are off on one server. The Helm chart has `previewOrigin`. If you put a password or a sign-in proxy in front of CodeChatter, leave the preview addresses out of it, or have it remove the `Authorization` header there: that header goes on to the server in the room.
- **Several collab instances behind the load balancer.** The Valkey extension already supports this; one instance is plenty to start.
- **Prebuilt images from CI** (GitHub Actions to GHCR), so the server pulls images instead of building them.
