# Monitoring

Every service counts what it does. Prometheus reads the numbers, Alertmanager writes to you when something is wrong, and Grafana draws them. All of it is optional: the app runs the same without.

- **An alert came:** [what to do about it](alerts.md)
- **You run a server:** [turn it on](#on-a-server)
- **You're developing:** [see it on your machine](#on-your-machine)

## On a server

It runs beside the app, and takes about 500 MB of memory. In `infra/.env.production`:

| Setting | What |
|---|---|
| `METRICS_TOKEN` | `openssl rand -hex 32`. The services answer nobody without it. |
| `GRAFANA_PASSWORD` | For Grafana's `admin`. It's used the first time it starts; change it in Grafana after that. |
| `ALERT_EMAIL` | Who's told. Several, with commas between. |
| `ALERT_WEBHOOK_URL` | Optional: a Slack or Discord webhook, or any address that takes [Alertmanager's JSON](https://prometheus.io/docs/alerting/latest/configuration/#webhook_config). Worth having: an alert that mail doesn't work can't come by mail. |
| `ALERT_HEARTBEAT_URL` | Optional: a "dead man's switch", such as a Healthchecks address. It's called every few minutes, and that service tells you when the calls stop, because the server itself is down. |

Alerts go out through the app's own mail server (`SMTP_*`, `MAIL_FROM`). Then add the second file to the `dc` alias from [Deploying](deploy.md#first-deploy), and start it:

```sh
alias dc='docker compose --env-file infra/.env.production -f infra/compose.yaml -f infra/compose.monitoring.yaml'
dc up -d --build
```

Its pages are open only on the server itself. From your own computer, through SSH:

```sh
ssh -L 3300:127.0.0.1:3300 -L 9090:127.0.0.1:9090 -L 9093:127.0.0.1:9093 you@your-server
```

- **Grafana**, http://localhost:3300: *CodeChatter health* (is everything well?) and *CodeChatter services* (how busy is each one?).
- **Prometheus**, http://localhost:9090/targets: whether each service is read. Numbers are kept for 30 days, or 5 GB.
- **Alertmanager**, http://localhost:9093: what's firing, and **Silence** for while you work on it.

To see an alert arrive, stop something nobody needs for three minutes: `dc stop runner`, wait for the mail, `dc start runner`.

Have something outside look at your site too: any uptime checker, on `https://<your domain>/api/healthz`. Monitoring on the same server can't tell you that the server is gone, except by its heartbeat stopping.

**On Kubernetes** the chart has no monitoring of its own. It gives the three services a `METRICS_TOKEN` for your cluster's Prometheus, and [its README](../infra/helm/codechatter/README.md#monitoring) shows how to let that in and read them. The alerts in `infra/prometheus/alerts.yml` and both dashboards then work there.

## On your machine

The dev stack's `.env` needs `METRICS_TOKEN=codechatter-dev-metrics`, as `.env.example` has it. Then:

```sh
docker compose -f infra/compose.metrics.yaml up -d
docker compose -f infra/compose.metrics.yaml down      # when you're done; the numbers are kept
```

It's a project of its own beside the dev stack: Grafana without a password on http://localhost:3300, Prometheus on :9090, and Alertmanager on :9093, whose mail lands in the development mailbox (http://localhost:8025). The alerts about backups and the server's own memory are only on real servers.

On Linux, containers can't reach services that listen on `127.0.0.1` only. Give Prometheus the host's network there, rather than opening the services to others.

**After changing an alert, a dashboard or these files:** `pnpm test:monitoring`. It runs the rules' own tests (`infra/prometheus/alerts.test.yml`), then the production files themselves in throwaway containers: numbers read with the token, an alert to a mail server that wants TLS and a password, a webhook, the heartbeat, and Grafana's password. It takes about a minute, and [CI](ci.md) does it too.

A new alert needs a test there and a part in [alerts.md](alerts.md); the checks say so if one is missing.

## Who can read the numbers

The API, collab and the runner each answer `GET /metrics` on their own port (4000, 4100, 4200), and:

- only to `Authorization: Bearer <METRICS_TOKEN>`. Without a token set, in development only the machine itself can read them, and in production nobody;
- never through Caddy or another proxy, even with the right token.

Changing the token: put the new one in `.env.production` and `dc up -d`.

The numbers never have a room's code, a file's name, a person, an address or anything someone wrote. Their labels are few and fixed: a route's pattern (`/api/rooms/:id`), a language, a provider.

## The numbers

Each service also has Node's own (`codechatter_nodejs_*`, `codechatter_process_*`: memory, processor, how long things wait for their turn). They start from zero when a service restarts, which Prometheus allows for.

### The API

| Number | What it counts |
|---|---|
| `codechatter_http_requests_total{method,route,status}` | Requests, once answered or given up. Addresses that aren't a route share `unmatched`. |
| `codechatter_http_request_duration_seconds{method,route}` | How long each took, from 5 ms to 10 s. |
| `codechatter_socketio_connections` | Live connections now (chat, notifications, who's here). |
| `codechatter_chat_messages_total` | Messages people sent, not the ones integrations post. |
| `codechatter_dependency_up{name}` | 1 or 0 for `database`, `valkey`, `files` and `mail`, for those that are set up. Asked at most every 10 seconds, the mail server every 5 minutes. |
| `codechatter_backup_last_success_timestamp_seconds` | When the last backup finished; 0 if none ever did. |
| `codechatter_mail_total{outcome}` | Mail the mail server took (`sent`) or didn't (`failed`). |
| `codechatter_ai_requests_total{provider,status}` | What people asked the AI, by how it ended: `ok`, `cut` (too long), `refused` (the model wouldn't answer), `stopped` (by the person) or `error`. Not the completions as they type. |
| `codechatter_security_events_total{level}` | [Security events](security-events.md), once for each organisation that sees them. |
| `codechatter_accounts_locked_total` | Accounts locked after wrong passwords. |
| `codechatter_webhook_attempts_total{outcome}` | Events sent to organisations' own tools: `delivered`, `failed` and tried again, or `gave-up`. |

### People's browsers

They tell the API, for signed-in people only, and nothing about the person. An error's text goes in the API's log, from `Browser`.

| Number | What it counts |
|---|---|
| `codechatter_web_vital_seconds{name,page}` | How fast pages were: `LCP` (the main content; good is under 2.5 s), `INP` (answering a click or key; under 0.2 s), `FCP` (the first thing drawn) and `TTFB` (the server's first byte). |
| `codechatter_web_layout_shift{page}` | How much a page moved while it was open. |
| `codechatter_web_errors_total{page}` | Errors nobody caught: each different one once per page load, ten at most. |

### Collab

| Number | What it counts |
|---|---|
| `codechatter_collab_connections` | Live editors connected now. |
| `codechatter_collab_documents_loaded` | Documents open now. |
| `codechatter_collab_updates_total`, `codechatter_collab_update_bytes_total` | Changes to them, and their size. |
| `codechatter_collab_store_duration_seconds` | How long saving took, when it worked. |
| `codechatter_collab_store_failures_total` | Times the database didn't take what people wrote. It's kept and tried again every two seconds. |

### The runner

| Number | What it counts |
|---|---|
| `codechatter_runner_runs_total{language,outcome}` | Finished Runs: `success`, `error`, `timeout`, `stopped`, `output-limit` or `reset`. Not interviews' hidden tests, or what's typed in a terminal. |
| `codechatter_runner_run_duration_seconds{language}` | How long they took, up to half an hour. |
| `codechatter_runner_sandboxes` | Sandboxes running now; `NaN` when Docker doesn't say. |
| `codechatter_runner_sandbox_starts_total{outcome}` | Sandboxes `started`, or `failed`. Not those refused because the disk is full. |
| `codechatter_runner_terminals` | Terminals people have open now. |
| `codechatter_runner_disk_free_bytes`, `codechatter_runner_disk_reserve_bytes` | Free space on the rooms' disk, and how much is kept free. `NaN` on Kubernetes. |

## The alerts

They're in `infra/prometheus/alerts.yml`, and those only a real server has in `alerts.production.yml`. [alerts.md](alerts.md) has each one, with what to do. One trouble is one message: a full disk doesn't also tell you that it's filling.

What wakes someone up (urgent) is short on purpose: a service or the database is down, edits aren't being saved, the disk is full, sandboxes don't start, or there's no backup. To change a limit, change its number there and run `pnpm test:monitoring`.
