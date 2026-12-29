# Architecture

How CodeChatter is put together and why. For every file and what it exports, see the [code map](code-map/README.md). For the reasoning behind each choice, see the [decision records](adr/).

## The parts

```mermaid
flowchart LR
  browser([Browser]) --> caddy[Caddy<br/>one origin]
  caddy --> web[web<br/>Next.js :3000]
  caddy --> api[api<br/>NestJS :4000]
  caddy --> collab[collab<br/>Hocuspocus :4100]
  browser <-. calls .-> livekit[LiveKit]
  api --> runner[runner :4200]
  api & runner --> collab
  api & collab --> pg[(PostgreSQL)]
  api & collab --> valkey[(Valkey)]
  api --> s3[(Object store)]
  subgraph room[Each room]
    sandbox[sandbox]
    dbs[(databases)]
    proxy[package proxy]
  end
  runner --> room
```

| Part | Does | Never does |
|---|---|---|
| `apps/web` | Pages and the room's screens | Talk to the database |
| `apps/api` | Accounts, rooms, permissions, chat, AI, webhooks. Passes terminals and previews on to the runner | Touch Docker or the cluster |
| `apps/collab` | Holds the live documents, decides who may read and write them, saves them to Postgres | Run code |
| `apps/runner` | Makes and removes sandboxes, databases and package proxies, on Docker or Kubernetes | Answer a browser |
| `sandbox/agent` | Inside each sandbox: keeps files in step and carries preview traffic | Hold any of the server's secrets |
| `packages/*` | Shared types and rules, the file-tree model, the database schema, sign-in, emails | |

Browsers reach one address. Caddy sends each path to its service: `/` to web, `/api`, `/socket.io` and `/ws` to the API, `/collab` to collab.

## Who trusts whom

- **Browser to services:** the session cookie, checked on every request.
- **Service to service:** short-lived tokens signed with `SERVICE_SECRET`, made for one receiver.
- **Services to the database:** the API and collab encrypt code, chat, files and keys before they write them, with `DATA_KEY`, which the database never sees ([ADR 0013](adr/0013-encryption-at-rest.md)).
- **Room rules:** a role gives a fixed set of actions, written once in `packages/contracts/src/permissions.ts`. The API and collab enforce them; the web app reads the same table to hide what you can't do.
- **Organisation rules:** `packages/contracts/src/org-policy.ts`, also enforced by both.

## What happens when you…

**Type.** Monaco writes to a Yjs document in your browser. Collab sends the change to everyone in the room and saves it to Postgres. The runner is in the same document as one more participant, so the change also reaches the file in the sandbox. When a program changes a file, it comes back the same way.

**Press Run.** The browser asks the API over Socket.IO. The API checks you may run code and calls the runner. The runner wakes the sandbox if it's asleep, works out the command (the room's own, then the language's), runs it as an unprivileged user, and streams the output to everyone in the room.

**Open a terminal.** A WebSocket goes through the API to the runner, into a tmux session in the sandbox. That's why a terminal survives a reload. Terminals are your own; the dev server's terminal is the one everyone shares.

**Preview an app.** Each dev server gets an address of its own, on another site than the app, so its pages can't read your session. Requests pass from the API to the runner and through the agent into the sandbox. The sandbox opens no port to the outside.

**Install a package.** The sandbox has no internet. When a room's owner allows installs, the runner starts a proxy beside the sandbox for an hour. It passes HTTPS to a fixed list of package registries and refuses everything else ([ADR 0007](adr/0007-room-network.md)).

**Turn an automation on.** A flow is a file in the room, and runs on Activepieces' engine inside the room's sandbox. The API holds what starts it (a webhook's address, a schedule, an event in the room) and its connections, encrypted, and wakes the sandbox when it's time. A step reaches only the services the room's owner turned on, through the same proxy.

**Build a phone app.** Gradle and the Android SDK run in the sandbox like any other tool. The runner notes that the owner accepted Google's licence, and lists the apps that were built. A link to put one on a phone is made by the API, works for 15 minutes, and gives that one file.

**Ask the AI.** The API checks the person's limit and the organisation's budget, builds the question from what the browser sent, and calls the provider: the server's, or the organisation's own account when it has one. Every key and password is swapped for a mark on the way out, whoever is asking: the panel, a program in the sandbox, or an agent ([ADR 0012](adr/0012-secrets-and-ai.md)). Text that tries to tell the AI what to do is pointed out ([security of the AI](ai-security.md)). The answer streams back. Edits arrive as a diff to accept or refuse.

## Where data lives

| Data | Where |
|---|---|
| Accounts, organisations, rooms, audit log, usage | PostgreSQL |
| Chat, and the keys people save | PostgreSQL, encrypted |
| Live documents (files, docs, designs, boards) and checkpoints | PostgreSQL, as Yjs updates, encrypted |
| Sessions, rate limits, messages between API instances | Valkey |
| Images, PDFs, fonts, interview recordings | An S3-compatible object store, encrypted |
| A room's installed packages and home folder | A Docker volume or a Kubernetes volume claim |
| A room's databases | A volume for each database |

The shared document is the truth for a room's text files. A sandbox can be thrown away and made again from it.

## Two ways to run rooms

The runner has one interface for each job (sandbox, databases, package proxy) and two versions of each. `RUNNER_DRIVER` picks one:

- **`docker`** (the default): a few containers for each room, on a network of the room's own.
- **`kubernetes`**: a namespace for each room, with a NetworkPolicy that does the same.

On either, `SANDBOX_RUNTIME` can put rooms' code behind gVisor, a kernel of its own ([ADR 0011](adr/0011-gvisor.md)).

The same tests run against both.

## Growing

- **web** keeps no state, so run as many as you like.
- **api** and **collab** share what they need through Valkey, so several can run side by side. One of each has been enough so far.
- **runner** is one for each Docker host. To spread rooms over several machines, use the Kubernetes driver.

[Load testing](load-testing.md) measures live editing, and [metrics](metrics.md) shows what to watch.
