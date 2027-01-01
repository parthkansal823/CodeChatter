# Settings

Every environment setting CodeChatter reads, by what it's for. Settings are read once, when a service starts, and a missing or malformed one stops the service with a message that names it. AI settings are the exception: a bad one only turns the AI off.

**Where they go**

| Running | File |
|---|---|
| Locally | `.env` at the root of the repository (copy `.env.example`) |
| One server, Docker | `infra/.env.production` (copy `infra/.env.production.example`) |
| Kubernetes | The Helm chart's values ([its README](../infra/helm/codechatter/README.md)) |

Keep both `.env` files out of Git. They're ignored already.

In the tables, **Services** says who reads a setting. "Fixed" means `infra/compose.yaml` sets it for you in production, so a value in `.env.production` changes nothing. "Not passed" means production Compose doesn't hand it on; add it to `infra/compose.yaml` if you need it.

## You must set these

| Setting | What it is | Services |
|---|---|---|
| `APP_URL` | The address people open. In production Compose makes it from `DOMAIN`, and it has to be `https://`. | api, collab |
| `BETTER_AUTH_SECRET` | Signs sessions, and encrypts two-factor secrets. 32 characters or more. Changing it signs everyone out, and two-factor sign-in has to be set up again. | api, collab |
| `DATA_KEY` | Encrypts the code, chat and kept keys in the database, and the files in the object store. 32 characters or more. If it's lost, they can't be read: keep a copy away from the server. Several with commas between, the newest first, while it's being changed ([how](deploy.md#the-data-key)). Development runs without one, and then keeps them as they are. | api, collab |
| `SERVICE_SECRET` | Signs tokens between services, and room database passwords come from it. 32 characters or more. | api, collab, runner |
| `DATABASE_URL` | PostgreSQL. Compose makes it from `POSTGRES_PASSWORD`. | api, collab |
| `VALKEY_URL` | Valkey (or Redis). Fixed. | api, collab |
| `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM` | Where mail goes. Sign-up sends a verification link, so nobody can join without it. | api |
| `SMTP_USER`, `SMTP_PASS` | Sign-in for the mail server, if it wants one. | api |

In production, also:

| Setting | What it is |
|---|---|
| `DOMAIN` | Your domain, pointing at the server. |
| `ACME_EMAIL` | Let's Encrypt writes here about certificate problems. |
| `POSTGRES_PASSWORD` | The database's password. |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | The key pair for calls. |

## Signing in

| Setting | Default | What it does |
|---|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | empty | Sign in with Google. Empty hides the button. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | empty | Sign in with GitHub. Empty hides the button. |
| `SSO_PRIVATE_HOSTS` | empty | Identity providers inside your own network that organisations' [single sign-on](sso.md) may use, separated by commas (`id.internal`, `10.0.0.5:8443`). Any other has to be public, over https. |
| `SSO_DNS_SERVER` | the server's own | The DNS server asked whether an organisation has proved a domain (`10.0.0.2`, `10.0.0.2:5353`). |
| `EXTRA_ORIGINS` | empty | More addresses the app may be opened at, separated by commas. |
| `DEMO_ENABLED` | on in development, off in production | One-click guest accounts ("Try the demo"). Not passed. |

## How much the API takes

Past a limit the API answers 429 and says when to try again. Sign-in, the AI, webhooks and others have tighter limits of their own.

| Setting | Default | What it does |
|---|---|---|
| `API_RATE_LIMIT` | 600 | Requests a minute from one signed-in person, chat messages and runs included. 0 turns it off. |
| `API_ADDRESS_RATE_LIMIT` | 6000 | Requests a minute from one address. High, as a whole office can share one. 0 turns it off. |
| `AGENT_RATE_LIMIT` | 120 | Requests a minute from one agent's token, over MCP and the REST API together. |

## The AI

Off until `AI_PROVIDER` is set. [Deploying](deploy.md#the-ai) has an example for each provider.

| Setting | Default | What it does |
|---|---|---|
| `AI_PROVIDER` | `none` | `anthropic`, `openai` (or anything with OpenAI's API), `ollama`, or `none`. |
| `AI_MODEL` | empty | The model for chat, edits and the agent. |
| `ANTHROPIC_API_KEY` | empty | For `anthropic`. |
| `ANTHROPIC_BASE_URL` | Anthropic's own | Another address for Claude's API, such as a company's proxy. Not passed by `infra/compose.yaml`. |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL` | empty | For `openai`. The address is for OpenRouter, Groq, Gemini and others. |
| `OLLAMA_URL` | `http://localhost:11434` | For `ollama`. |
| `AI_COMPLETE_MODEL` | `AI_MODEL` | Suggestions as you type. A small, quick one is best. |
| `AI_TASK_MODEL` | `AI_MODEL` | Automations' AI steps, where nobody is waiting. |
| `AI_EMBEDDING_MODEL` | found by itself with Ollama | Ask the codebase, which searches by words without one, and Search by meaning in PostgreSQL, which needs one. After a change, tables have to be read again: the page offers it. |
| `AI_PLAYGROUND_MODELS` | empty | More models the Prompts tool offers, separated by commas. |
| `AI_ORG_PRIVATE_HOSTS` | empty | Model servers inside your own network that an organisation's own AI account may use, separated by commas (`litellm.internal`, `10.0.0.5:8000`). Any other address has to be public, over https. |
| `AI_VISION` | on; off with Ollama | Whether the model can read images: `true` or `false`. |
| `AI_MAX_TOKENS` | set by the code for Anthropic, otherwise the provider's | The longest answer. |
| `AI_CONTEXT_CHARS` | 48000, or 8000 with Ollama | How much code goes with a question. |
| `AI_RATE_LIMIT` | 30 | Questions per person in each window. |
| `AI_RATE_WINDOW_SECONDS` | 600 | The window's length. |
| `AI_COMPLETE_RATE_LIMIT` | 30 | Suggestions per person per minute. |
| `AI_GATEWAY_RATE_LIMIT` | 120 | Calls per window from code inside one room. 0 turns that off. |
| `AI_TRACES_DAYS` | 14 | How long a room's AI calls are kept. 0 keeps none. |
| `AI_TRACES_OTLP_URL` | empty | Also send each call to a tracing tool (Langfuse, Phoenix, Jaeger). |
| `AI_TRACES_OTLP_CONTENT` | off | `true` sends the prompts and answers too, which then leave this server. |

## Sandboxes

| Setting | Default | What it does |
|---|---|---|
| `SANDBOX_MEMORY_MB` | 768 | Memory for each room. |
| `SANDBOX_CPUS` | 1 | Processors for each room. Programs that would count all of the server's (`nproc`, Python, Bundler, CMake, Go) are told this number. |
| `SANDBOX_PIDS` | 256 | Processes for each room. |
| `SANDBOX_LARGE_MEMORY_MB` | empty | Memory for a larger size, which a room's owner can pick in the Ports tab. Building Android apps takes 1536 or more, and React Native and Flutter ones 2048. Flutter takes 1536 to run at all. Empty: every room is the usual size. |
| `SANDBOX_LARGE_CPUS` | as `SANDBOX_CPUS` | Processors for the larger size. |
| `SANDBOX_LARGE_PIDS` | 512 | Processes for the larger size. |
| `SANDBOX_STORAGE_GB` | 5 | The size of each of a room's two volumes: its files, and its home folder with what it installs. On Docker they share twice this, and a room over it stops until it's cleaned up. |
| `SANDBOX_DISK_PATH` | empty | Docker only: a folder on the disk Docker keeps volumes on, which the runner watches. Empty: it doesn't. Production Compose sets it. Fixed. |
| `SANDBOX_DISK_RESERVE_GB` | 3 | How much of that disk is kept free. With less left, no sandbox starts, and a room or database that's writing to it stops. |
| `SANDBOX_RUNTIME` | empty | `runsc` runs rooms' code behind [gVisor](deploy.md#gvisor), once Docker has it. On Kubernetes, a RuntimeClass. Empty is Docker's own runtime, which shares the server's kernel. |
| `SANDBOX_IDLE_MINUTES` | 15 | A room with no run and no open terminal sleeps after this. |
| `RUN_TIMEOUT_MINUTES` | 30 | The longest a run may take. |
| `SANDBOX_TARGET` | `base` | Production Compose only: `full` builds the image with every language (several GB). |
| `SANDBOX_IMAGE` | `codechatter-sandbox:dev` | The image rooms run in. Fixed. |
| `SANDBOX_IMAGE_BASE`, `SANDBOX_IMAGE_FULL` | empty | With both set, a room's owner picks one in the Ports tab. Not passed. |
| `SANDBOX_SUBNET` | `10.213.0.0/16` | Addresses for room networks. Change it only if they clash. Not passed. |
| `SANDBOX_NAMESPACE` | `dev`, or `prod` | Keeps two deployments on one Docker host apart. Not passed. |
| `SANDBOX_DEV_SCRIPTS` | the repository's | Development only: automation scripts used without building the image. |
| `RUNNER_DRIVER` | `docker` | `docker` or `kubernetes`. |

With `RUNNER_DRIVER=kubernetes`:

| Setting | Default | What it does |
|---|---|---|
| `KUBE_CONTEXT` | the current one | Which cluster. |
| `SANDBOX_STORAGE_CLASS` | the cluster's | Their storage class. |
| `DATABASE_STORAGE_GB` | 2 | The size of each room database's volume. |
| `SANDBOX_IMAGE_PULL` | `Always` | `IfNotPresent` for a pinned image. |

## Files, recordings and calls

| Setting | Default | What it does |
|---|---|---|
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | empty | An S3-compatible store for images, PDFs, fonts and interview recordings. All four, or those are off. |
| `S3_REGION` | `us-east-1` | Its region. |
| `INTERVIEW_RECORDING_RETENTION_DAYS` | 30 | Assessment recordings are deleted after this. |
| `LIVEKIT_URL` | `wss://DOMAIN/livekit` | Where browsers reach calls. |
| `TURN_DOMAIN` | `turn.DOMAIN` | Production: the relay's name. |

## Previews

| Setting | Default | What it does |
|---|---|---|
| `PREVIEW_ORIGIN` | `http://preview.localhost:8080`; off in production | The address dev-server previews get a subdomain of. It has to be another site than `APP_URL`. Not passed: production Compose doesn't route previews yet. |

## Mail digests, webhooks and automations

| Setting | Default | What it does |
|---|---|---|
| `NOTIFICATION_DIGEST_CHECK_MS` | 15 minutes | How often to look for unread notifications. Not passed. |
| `NOTIFICATION_DIGEST_AFTER_MS` | 1 hour | How long one waits before it's emailed. Not passed. |
| `NOTIFICATION_DIGEST_EVERY_MS` | 20 hours | At most one email per person in this long. Not passed. |
| `WEBHOOK_DELIVERY_RETENTION_DAYS` | 30 | How long delivery logs are kept. |
| `UNUSED_FILES_DAYS` | 30 | Pictures and other binary files that nothing in their room has used for this many days are deleted from the object store, once a day. 0 keeps them until their room goes. |
| `WEBHOOKS_ALLOW_PRIVATE` | 0 | Development only: allow receivers on private addresses. Not passed. |
| `AUTOMATION_SCHEDULE_TICK_MS` | 20 seconds | How often schedules are checked. Not passed. |
| `ASSESSMENT_REMINDER_SWEEP_MS` | set by the code | Development only: tests look for assessment reminders more often with it. |
| `GITHUB_API_URL` | `https://api.github.com` | For GitHub Enterprise. Not passed. |

## Backups (production)

| Setting | Default | What it does |
|---|---|---|
| `BACKUP_TZ` | `UTC` | The timezone of the nightly backup. |
| `BACKUP_KEEP_DAILY`, `BACKUP_KEEP_WEEKLY`, `BACKUP_KEEP_MONTHLY` | 7, 4, 6 | How many of each to keep. |
| `BACKUP_S3_URL`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY` | empty | A copy away from the server. |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_FORCE_PATH_STYLE` | empty, `us-east-1`, `true` | For stores other than AWS. |

[Backups](deploy.md#backups) explains restoring.

## Running and watching the services

| Setting | Default | What it does | Services |
|---|---|---|---|
| `NODE_ENV` | `development` | `production` turns on the production rules. Fixed. | all |
| `METRICS_TOKEN` | empty | The password for `/metrics`. Without it, production answers nobody. [Monitoring](metrics.md#on-a-server) needs it. | api, collab, runner |
| `ALERT_EMAIL` | – | Who's told when something is wrong with the server; several, with commas between. Only with monitoring, and required there. | alertmanager |
| `ALERT_WEBHOOK_URL` | empty | Alerts go here too: Slack, Discord, or anything that takes Alertmanager's JSON. | alertmanager |
| `ALERT_HEARTBEAT_URL` | empty | Called every few minutes while the monitoring works, so that something outside can tell you when it stops. | alertmanager |
| `GRAFANA_PASSWORD` | – | For Grafana's `admin`, the first time it starts. Only with monitoring, and required there. | grafana |
| `LOG_LEVEL` | `info`; `debug` in development | How much the API logs. Not passed. | api |
| `API_PORT`, `COLLAB_PORT`, `RUNNER_PORT` | 4000, 4100, 4200 | Ports behind Caddy. | each |
| `RUNNER_HOST` | `127.0.0.1`; all addresses in production | What the runner listens on. Never put it on the internet. | runner |
| `RUNNER_URL` | `http://127.0.0.1:4200` | Where the API finds the runner. Fixed. | api |
| `COLLAB_INTERNAL_URL` | `ws://127.0.0.1:4100` | Where the runner and the API find collab. Fixed. Without it in production, an organisation's export comes without rooms' pages, drawings and tasks, and says so. | runner, api |
| `API_INTERNAL_URL` | `http://127.0.0.1:4000` | Where the runner and web find the API. Fixed. | runner, web |

## Set when the web app is built

These are part of the built pages, so changing one needs a new build.

| Setting | What it does |
|---|---|
| `NEXT_PUBLIC_DRAWIO_URL` | Your own draw.io, instead of `embed.diagrams.net`. |
| `NEXT_PUBLIC_REPO_URL` | The source code link on the home page. |
| `NEXT_PUBLIC_DEMO_VIDEO_URL` | The video on the home page. |
| `NEXT_PUBLIC_SHOWCASE` | `1` builds only the home page, for a [free showcase](deploy.md#showcase-on-vercel-free). |

`node scripts/check-docs.mjs` fails when a service reads a setting this page doesn't name.
