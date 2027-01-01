# CodeChatter

A collaborative IDE in the browser. People in a room edit the same files live, and run them in the room's own isolated sandbox. The room also brings databases, a live preview of its dev server, AI help and design tools into the same place.

![A room: two people in the same file, and the room's dev server running](docs/images/room.png)

## What it does

- **Edit together.**
  - One shared editor (Monaco on a Yjs CRDT): live cursors and presence, and follow mode.
  - Search and replace across files, split and diff editors, and a command palette.
  - Ghost-text AI completions as you type.
- **Run anything.** Every room has its own sandbox: a container on Docker, or a pod on Kubernetes.
  - Any language: over 45 are known already, and [room.json](docs/room-config.md) says how to run the rest.
  - Any framework: common ones are recognised from the project's files, and the AI works out the others.
  - Terminals, a debugger, notebooks, and tests against expected output.
  - A preview of the room's dev server, on an origin of its own.
- **Start from a template.** React, Vue, Svelte, Next.js, Nuxt, Angular, Astro, FastAPI, Flask, Django, Express, NestJS, Gin, Axum, Spring Boot, Laravel, Ruby on Rails, ASP.NET Core and more, or from a GitHub repository.
- **Build a phone app.** Kotlin, React Native or Flutter: the room builds it for Android, and you scan a code to put it on your phone.
- **One-click databases.** PostgreSQL, MySQL, MariaDB, MongoDB and Redis per room. Each comes with a table browser to sort, filter and edit rows, a query editor that knows your tables, a diagram of them, queries written by the AI, backups and seeds.
- **AI in the room.**
  - Chat about the code, edits you review as diffs, and completions as you type.
  - An agent that runs commands in the sandbox, with your approval.
  - [Werk](https://github.com/n8n-io/werk), n8n's open-source agent: give it a task, and it works through it in the sandbox by itself.
  - [Your own agent](docs/nod.md), such as n8n's [Nod](https://github.com/n8n-io/nod), in your rooms: you choose where, and how much it may do.
  - Answers from the whole codebase, diagrams from code, and a summary for whoever just joined.
  - Runs on Ollama, Claude, Gemini or any OpenAI-compatible API. An organisation can use its own account.
- **From your own terminal.** [`cc`](docs/api.md) keeps a folder on your computer the same as the room, for working in your own editor, and runs the room's tests from CI. There's a REST API under it.
- **Tools beside the code.**
  - Docs, a task board, a whiteboard, a design canvas and diagrams.
  - An HTTP client, an MCP inspector, a prompt playground and code analysis.
  - [Pipelines](docs/pipelines.md): checks, tests and builds, stage by stage, by hand, on a schedule or after a commit.
  - Automations: flows that run on a schedule, a webhook or an event in the room.
  - For data: notebooks, dbt, Spark with Delta Lake, and MLflow.
- **Interviews.** Question papers, a timer, hidden tests, scorecards, and a fair record of what happened.
- **Ready for a company.**
  - [Single sign-on](docs/sso.md), people added and removed by the company's own [directory](docs/scim.md), and two-factor sign-in.
  - Policies, an audit log, [security events](docs/security-events.md), and signed webhooks to other systems.
  - Its own AI account, usage, and monthly limits on AI and sandbox hours.
  - Everything in the organisation as one file, and people's own data to download or delete.

| One-click databases | The design canvas |
|---|---|
| ![PostgreSQL's console in a room](docs/images/databases.png) | ![A design with a frame, shapes and layers](docs/images/design.png) |

## Safe to share a room

- **Keys stay yours.** No AI is shown a key or password from a room, and you're warned before one gets out in code, chat or a public room.
- **Encrypted where it's kept.** Code, chat, files and recordings are encrypted in the database and the object store, with keys of their own for each room.
- **Locked-down sandboxes.**
  - Each room's sandbox runs as a non-root user, with a read-only root, no capabilities, seccomp, and memory and process limits.
  - None of the server's secrets are in it. A fork bomb or a program that runs out of memory resets the sandbox, not the server.
- **Private networks.**
  - A room's network reaches only the room's own services: not the internet, not the host, not other rooms.
  - Package installs open only when the room's owner allows them, through a proxy that lets HTTPS reach package registries and nothing else.
- **On Kubernetes, the same rules.**
  - A NetworkPolicy per room, and a Secret per room for its database password.
  - The runner has only the access it needs, and an admission policy keeps it to its rooms' namespaces.

## How it fits together

```mermaid
flowchart LR
  browser([Browser]) --> edge[Caddy<br/>one origin]
  edge --> web[web<br/>Next.js]
  edge --> api[api<br/>NestJS: REST, auth,<br/>Socket.IO, terminals]
  edge --> collab[collab<br/>Hocuspocus / Yjs]
  api --> runner[runner]
  runner -- "a peer on each room's files" --> collab
  api & collab --> pg[(PostgreSQL)]
  api & collab --> valkey[(Valkey)]
  subgraph room["Each room: Docker containers, or a Kubernetes namespace"]
    sandbox[sandbox<br/>agent, runs, terminals]
    dbs[(its databases)]
    proxy[package proxy<br/>only while allowed]
  end
  runner --> room
```

The runner is the only part that can reach Docker or the cluster, and only the API can reach the runner. The runner keeps each room's files in sync between the shared document and the sandbox, through a small agent inside the sandbox.

## Built with

| | |
|---|---|
| Web | Next.js 16, React 19, Tailwind CSS 4, shadcn/ui, Monaco, xterm.js |
| Real time | Yjs with Hocuspocus, Socket.IO |
| API | NestJS, Better Auth (sessions, email verification, Google and GitHub sign-in), zod contracts shared across the monorepo |
| Data | PostgreSQL 18 with Drizzle, Valkey 9 |
| Sandboxes | Docker, or Kubernetes through `@kubernetes/client-node`; a Helm chart for the whole app |
| Quality | TypeScript end to end, Vitest, Playwright, pnpm and Turborepo |

## Run it locally

With Node 24, pnpm and Docker Desktop:

```sh
pnpm install
cp .env.example .env    # then set BETTER_AUTH_SECRET, DATA_KEY and SERVICE_SECRET, as the file shows
pnpm setup              # databases, migrations, test data, the sandbox image
pnpm dev                # http://localhost:8080
```

Sign in as `test1@codechatter.local` with the password `codechatter123`, and open the room "Team playground".

## Run it on Kubernetes

The Helm chart in [`infra/helm/codechatter`](infra/helm/codechatter/README.md) runs the whole app on a cluster. Each room gets a namespace of its own on the same cluster. Its defaults are a demo on Docker Desktop's built-in Kubernetes:

```sh
pnpm k8s:images && pnpm sandbox:build
helm install codechatter infra/helm/codechatter --namespace codechatter --create-namespace
# then open http://localhost:8090
```

## Tested end to end

Features are tested against the running app, with real sandboxes, real databases and a real browser: over 200 suites, run by `scripts/e2e-ci.mjs`. The sandbox suites run on Docker and on Kubernetes. Unit tests cover the logic underneath, and [scanners, attacks and load](docs/testing.md) check the rest. [Developing](docs/development.md#test-it) says how to run them.

## Read more

- **Use it:** [user guide](docs/user-guide.md), [room.json](docs/room-config.md), [for companies](docs/for-companies.md)
- **Run it:** [deploying](docs/deploy.md), [settings](docs/configuration.md), [security](docs/security.md)
- **Build it:** [developing](docs/development.md), [architecture](docs/architecture.md), [code map](docs/code-map/README.md), [decisions](docs/adr)
- **Follow it:** [roadmap](docs/roadmap.md) and [what's left](docs/pending.md)

[Everything else](docs/README.md) is in the docs index.
