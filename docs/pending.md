# What's left

Every unfinished piece of CodeChatter v2, grouped by the steps of the pathway ([roadmap.md](roadmap.md)). It's updated with the pathway after every finished piece. A finished piece leaves this page, and its write-up goes into [roadmap-details.md](roadmap-details.md).

**Who:**
- **Claude:** built in this repository's sessions.
- **ChatGPT N:** a prompt in `docs/handoff/chatgpt-N-*.md`. You paste it in, bring the answer back, and Claude checks it before it counts as done.
- **You:** the owner's own actions.

🟡 means started, ⬜ not started.

## In progress (2026-11-06)

- ✅ Checked: ChatGPT's prompt 11 (nightly backups and the restore drill), prompt 10 (account security: profile, password, two-factor, active sessions), prompt 9 (teams: `/orgs/new`, members, `/invite/<id>`) and prompt 13 (webhook leases and retention, the audit CSV, the load test's `WORKERS`).
- ✅ ChatGPT 22, checked by Claude (2026-11-19): room chat unread counts across devices and room chat search, with three fixes (where counting starts for someone new, the dashboard no longer loading the chat panel, search marks visible in dark). Browser 21/21, PostgreSQL 8/8, API unit tests 30/30, accessibility 164/164; see `roadmap-details.md`.
- ✅ Just finished by Claude:
  - accessibility: no axe violations on 93 screens, open files reachable by keyboard, and Lighthouse 90+ on the marketing page (`apps/web/test/a11y.e2e.mjs`);
  - signing out a device now ends what it has open, at once: the live document, chat, terminals, language servers and the debugger;
  - the AI's review, further: signals worked out by code, checked quotes, reviewing a whole batch, and a real model (`gemma4:e4b`, in Docker: `pnpm ai:up:gpu`);
  - recording assessments (webcam and screen, with consent) and the AI's review of a sitting, which points and suggests questions and never decides (step 11);
  - interviews and assessments as two modes (step 11): live interviews on video with questions asked on the spot and the AI switch; assessments with a paper drawn for each candidate; multiple choice, short answers and system design; the integrity record; results tables; comparing code (`docs/interviews.md`);
  - managing a room's members (approve, decline, remove, change roles, leave), and the invite link from Share;
  - the browser security policy, checked against a production build (`docs/adr/0010-content-security-policy.md`);
  - access ending when a public room goes private or a room is deleted;
  - the old live-document test working again, in CI (`apps/collab/test/collab.e2e.mjs`);
  - interview mode (step 11), with the interviewer and candidate room roles (`docs/interviews.md`);
  - end-to-end tests in CI, green on GitHub (39 suites in 15 minutes, 2026-11-06);
  - metrics and dashboards checked (ChatGPT 8);
  - real git in the sandbox (step 7);
  - binary files, and deleting a room's stored files with the room.

## Up next, in order


1. **ChatGPT**, each checked before it counts: **30** (each person's status, with Do not disturb: the only one with a migration), **31** (`pm.sendRequest` in API Studio's scripts), **34** (git repositories in subfolders) and **35** (Node debugging with npm scripts, a runtime of its own, and child processes). They touch different files, so they can go to ChatGPT side by side.
2. **Claude:** gVisor, a final security review and the cutover from v1 (step 10), before launch. The owner's other ideas are under steps 9 and 13, with a verdict on each.
3. **Claude, at the very end:** a video explaining every feature (step 12).

## Your actions

- **Commit and push** what's uncommitted (the new end-to-end suites). I read the result from GitHub, so just tell me when it's pushed.
- **Point dev mail at Mailpit:** `.env` sends through real Gmail, so tests that invite people send real mail to addresses that don't exist. Set `SMTP_HOST=localhost`, `SMTP_PORT=1025` and empty `SMTP_USER`/`SMTP_PASS` unless you're testing real delivery. `org-rules` already does this for itself; `org-members` and the interview suites don't.
- **Untrack the last Codex files:** `git rm -r --cached .codex apps/web/AGENTS.md`, then commit. They stay on your disk.
- **Before deploying:**
  - rotate every v1 secret (`server/.env`);
  - add the Google OAuth callback (`http://localhost:8080/api/auth/callback/google`);
  - choose hosting (`docs/deploy.md`).
- **Later:** `prom-client` was deprecated in August 2026 in favour of `@prometheus-io/client`, so moving to it is a package change for you to approve. (Installing `prom-client` made pnpm keep two copies of drizzle; `@opentelemetry/api` at the root fixed that, with your OK.)

## Step 3 · A full IDE

- ⬜ Emacs key bindings, later: rectangles (`C-x r`), keyboard macros, `M-%`, and `C-s` searching as you type in the status line rather than in Monaco's find box
- ⬜ One Java language server shared by the room's editors, to save memory
- ⬜ Node debugging: `runtimeExecutable`, npm-script configurations, processes a program starts (**ChatGPT 35**)
- ⬜ Extensions from Open VSX through the VS Code extension host. This is the largest piece, so it comes last.
- ⬜ Languages conda-forge doesn't have, so only a room's own command runs them: Scala 3, Swift, Odin, V, Haxe
- ⬜ Databases: once (2026-12-26), with several test suites running side by side, a new MongoDB answered but its container's health check stayed at "starting" for over two minutes, so the room said it was still starting. It took 5 seconds in the runs before and after, and the cause isn't known
- ⬜ Databases: ClickHouse, OpenSearch, Neo4j; loading a Redis snapshot back; a table made or changed with a form instead of SQL
- ⬜ Templates: Rails, ASP.NET Core (both run already, in a room with their files); warm Go's and Cargo's caches too
- ⬜ Kubernetes:
  - real workloads;
  - then logs and port-forward in the panel.
- ⬜ Helm, later:
  - several replicas;
  - an Ingress with cert-manager and the wildcard preview host;
  - CloudNativePG;
  - NetworkPolicies for the app's namespace.
- ⬜ The look, later: the "New to rooms?" card put away on every device, not just this browser; the tools' own header icons in their group's colour
- ⬜ The room's browser, later: click to code for Angular and Solid (they leave nothing on an element saying where its code is), slowing the network to a phone's, and breakpoints in the page's own JavaScript (the shared debugger does the server's)
- ⬜ Scale and run: autoscaling (HPA, KEDA), images built to GHCR, Argo CD

## Step 4 · AI copilot and agent

- ⬜ An organisation's own AI account, later: a model for embeddings (Ask the codebase searches by words with one now), and one for work nobody waits on
- ⬜ Agent: auto-approve safe steps, and a loop that reads errors and tries again
- ⬜ Agent-written code in its own typeface (Monaspace Krypton)

## Step 5 · Workspace suite

- ⬜ **Docs:**
  - runnable code blocks, images, math, Mermaid;
  - typing in a block while someone else moves it can lose the typing (the moved block is a new copy in the shared document);
  - organisation-wide pages, covers, recent pages;
  - the database view UI;
  - embeds;
  - suggestions;
  - custom slugs and PDF export.
- ⬜ **Knowledge base:**
  - Markdown notes as real `.md` files;
  - line anchors (`#L10`) and hover previews in code links;
  - offline first.
- ⬜ **API studio:**
  - scripts, later: `pm.sendRequest` (scripts have no network now; **ChatGPT 31**), `require` of Postman's libraries (lodash, moment, CryptoJS), and a folder's or the collection's own scripts (imported ones are copied into each request);
  - multipart and OAuth 2.0;
  - a mock server;
  - a WebSocket and SSE tester.
- ⬜ **Design canvas:**
  - styles, later: copied by name into another design (they're detached now), and folders for long lists;
  - variants;
  - prototype mode;
  - "turn this frame into code" with the AI;
  - comments on the canvas.
- ⬜ **Diagrams:**
  - draw.io in production compose;
  - comments on shapes;
  - diagrams in Docs pages.
- 🟡 **Messaging:**
  - channels and conversations;
  - rich messages;
  - huddles;
  - slash commands and bots;
  - presence and status (**ChatGPT 30**);
  - search across future channels and conversations (room chat unread tracking and search are complete).
- ⬜ **Across the suite:**
  - one command bar (Ctrl+K);
  - one permissions model;
  - AI everywhere.

## Step 6 · Collaboration tools

- ⬜ **TURN over TLS on a real server:** it's been rehearsed locally, but not with a public certificate from a network that only allows HTTPS. Try that when deploying, with the check in `docs/deploy.md`.
- ⬜ Binary files (**Claude**):
  - collect stored objects that no file or checkpoint uses any more;
  - binary files in GitHub import and commits;
  - a streaming download.

## Step 7 · Pro editing

- ⬜ Git in the sandbox, later:
  - push and pull to a remote (through the API, since the sandbox can't reach GitHub);
  - merges and conflicts in the panel;
  - repositories in subfolders (**ChatGPT 34**).

## Step 8 · Teams and admin

- ⬜ Teams, later: a guest role, auto-join by email domain, organisation templates; policies for a member's sign-in lifetime and for which hosts installs may use
- ⬜ What signing out doesn't end yet: a video call the device is in (LiveKit knows a person, not a sign-in, so removing them would drop their other devices too), and a dev server's preview, whose own cookie lasts 12 hours and is checked against the room, not the sign-in. Both end when the person loses access to the room. Worth closing in the final security review.
- ⬜ Usage, later: a limit on runs, and limits for one room or person rather than the whole organisation

## Step 9 · Automations and platform

- ⬜ Dependencies:
  - a per-person rate limit;
  - a fade that shows the side tabs scroll.
- 🟡 **Automations on Activepieces' real engine** (the owner's decision, 2026-11-07, with Pipelines; **Claude**). Part one is done (roadmap-details, "Automations, part one"): the engine and 44 pieces in the sandbox, flows as files, the tool and its chart, 179 examples. Part two, most of n8n's editor, too ("Automations, part two"). What's left is below, from step 4, and the n8n list after it.
  - **What was tried, and why it's built this way:**
    - **n8n:** its licence only lets it be given to others free of charge for non-commercial purposes. Its features are the checklist; nothing of it is copied.
    - **Activepieces' builder embedded:** enterprise only, "From $36k a year". The owner doesn't want anything paid.
    - **Its free edition as one service:** works, at 1.4 GB, but it refuses a second team project (402, "Maximum limit of 1 team project(s)"), so every room would share one project, and a flow in one room could reach another's credentials. Not acceptable.
    - **Its engine and pieces, in each room's sandbox:** tried for real on 2026-11-07 and it works. `dist/packages/engine/main.js` from image `activepieces/activepieces:0.92.3-hotfix.2` (MIT, 633 KB), driven by a small host of ours, ran a webhook payload, code steps, a router, a loop and the real HTTP piece, with a failing step continuing, in 1.3 seconds and 176 MB, inside the jail with no network, with no Activepieces server.
  - **How the host works** (the spike is the reference): a socket.io server on `/worker/ws`, checking `auth.connectionToken`; it forks the engine with `AP_SANDBOX_WS_PORT`, `AP_SANDBOX_WS_TOKEN`, `SANDBOX_ID`, `AP_EXECUTION_MODE=UNSANDBOXED` (the room's jail is the sandbox), `AP_BASE_CODE_DIRECTORY`, `AP_CUSTOM_PIECES_PATHS`; it emits `rpc` with `{method: "executeOperation", payload: {operationType: "EXECUTE_FLOW", operation}}`, and serves on loopback `PUT /v1/files/:id` (zstd; replies with `x-ap-file-read-url`), `POST /v1/engine/run-logs`, `POST /v1/engine/run-progress`, `/v1/store-entries`, `/v1/worker/app-connections/:name`. The run's step data comes back through the file. Pieces go in `pieces/<name>-<version>/node_modules/<name>`. Code steps are `codes/<flowVersionId>/<step>/index.js`, a module exporting `code`. Expressions read `{{step_1.output.x}}` and `{{trigger.output.body.x}}` in schema version 27.
  - **To build, in order:**
    1. ✅ The engine, a host, and pieces for coding (GitHub, GitLab, Slack, Discord, HTTP and so on), pinned from a lockfile, in the sandbox images.
    2. ✅ Flows as files in the room, in Activepieces' own format, so they're edited together, versioned, and can leave.
    3. ✅ The Automations tool: n8n-like flowchart (`components/flowchart`), steps edited from each piece's own description of its fields, a test run, and each run's history with the data at every step lit up on the chart.
    4. Triggers: by hand, a webhook URL, a schedule, room events (a push, a failed test), and pieces' polling triggers. Retries and error handling come from the engine.
    5. ✅ Secrets for a room (roadmap-details, "Automations, part fourteen"): sealed with the room, given to a run from the API, never shown again.
    6. ✅ The internet (roadmap-details, "Automations, part sixteen"): the services and hosts a room's owner turns on, through the room's own proxy. **Left:** rate limits on what goes out, and a look at the proxy's log from the tool (which hosts were reached, and when). It was: Found so far (2026-11-18, in a throwaway sandbox with a stand-in proxy): Node's fetch goes through `HTTPS_PROXY` with a proper CONNECT tunnel only with `NODE_USE_ENV_PROXY=1`, and ignores it without; pieces are bundled, the HTTP piece with undici's `EnvHttpProxyAgent` (it reads `HTTP_PROXY` and `NO_PROXY`), and with the real engine (a flow's HTTP step, in a throwaway sandbox): without `NODE_USE_ENV_PROXY` a piece looks the host up itself and fails (`EAI_AGAIN`); with it, everything goes to the proxy, the engine's own loopback calls to its worker too, which breaks the run; with it and `NO_PROXY=127.0.0.1,localhost` (and the room's own service names), the step sends `CONNECT api.github.com:443` to the proxy, as wanted. The plan: the owner chooses services (each piece's hosts), kept as the room's allowlist rather than for an hour, and the room's egress proxy (today's, for package registries) opens CONNECT tunnels to those hosts only.
    7. ✅ CodeChatter's own steps (roadmap-details, "Automations, part thirteen"): Run a command in the sandbox, Ask the room's AI, Post to the room's chat. **Left:** ask the room's AI with tools (the agent step, under 7 of the n8n list), and an @mention in a post notifying whoever it names.
    8. ✅ **100-200 example automations for coding**, written here, as collections found online don't show terms that allow copying them: reviewing a pull request with the AI, release notes from commits, triaging issues, running tests on a push, explaining a failed run, dependency alerts, stale branches and so on. A gallery in the tool. **Each is checked to load in the engine; each is run for real only where the service is available to try it on, and the gallery says which.**
  - **Every n8n feature, or better** (the owner's request, 2026-11-07: "n8n ke saare features", our own UI). This list comes from n8n's own source, read for what it does. Its code isn't copied: its licence allows only internal, personal or non-commercial use, its `.ee` files need a paid licence, and either limit would land on CodeChatter. Only its permissively licensed packages may be used directly: `@n8n/tournament` (expressions, Apache-2.0), `@n8n/codemirror-lang`, `-html`, `-sql` (MIT), `@n8n/json-schema-to-zod` (ISC), `@n8n/rules-engine` (MIT). In order:
    1. 🟡 **The editor.** Done (roadmap-details, "Automations, part two"): a + on arrows and wherever nothing comes next, branch names on the chart, the right-click menu and keys (copy, cut, paste, duplicate, turn off, rename, add, remove, the arrows between boxes, Ctrl+Enter), undo and redo, a note on any step, replacing a step and changing the trigger, searching every action, Table, JSON and Schema views with Use to put data in a field and what an expression comes to, and routers with and, or, every test the engine has, more branches, and running each that matches. Expressions offered as they're typed (2026-11-18). Notes placed freely on the chart (part twenty-one), several steps chosen at once (part twenty-two), and the command bar, as the room's command palette (part twenty-three). **Left:** groups placed freely on the chart.
    2. ✅ **Trying things.** Done (roadmap-details, "Automations, part three" and "part eighteen"): one step on its own, pinning a step's output (used by hand only, as n8n's) and the trigger's, carrying a failed run on from where it stopped, sending what an earlier run was sent, and running from a chosen step on.
    3. 🟡 **Built-in steps.** Done (roadmap-details, "Automations, part four"): Edit Fields, Filter, Sort, Limit, Aggregate, Summarize, Remove Duplicates, Split Out, Rename Keys, Merge (one after the other, matched, side by side, every pairing), Compare Datasets, and Stop and Error. Execute Command is Run a command (part thirteen). Files (part seventeen): Read files and Write a file in the room, and Activepieces' File Helper, CSV and XML for Convert to File, Extract from File and Compression, now that files reach the next step. Execution Data is Save run data (part twenty). iCalendar (part thirty-two). Data tables (part thirty-three). **Left:** Edit Image (it needs an image library in the sandbox, so a package added to the image: ask the owner first). Crypto, Date, HTML, Markdown, XML, HTTP and RSS come from Activepieces' pieces.
    4. 🟡 **Starting by itself.** Done (roadmap-details, "Automations, part five"): turning a flow on and off, and webhooks: a live address and a test one, any method, JSON, forms and text, answering at once or when the flow finishes, a new address, and a moved flow still found; schedules (part six); room events (part seven); an error flow (part eight); sub-flows (part nine); webhooks checking who calls (part ten); and waiting, for a time or a call, with approvals (part eleven). Room events from what people do (part twelve): a Run or tests failing or finishing, commits in the sandbox's git, and chat messages and commands. Pieces' polling triggers (part fifteen). **Left:** Wait for a form (with forms); forms and a chat trigger with public pages; services calling in (pieces' webhook triggers), which needs the room reachable from the internet.
    5. 🟡 **Connections.** Done (part fourteen): room secrets, sealed, with each piece's kinds of sign-in (a secret, a user and password, the piece's own fields), tested on save by the piece's own check, owners only. The internet for the services the owner turns on (part sixteen). Variables (part nineteen). **Left:** OAuth2 (10 of the 44 pieces sign in with it); allowed domains per secret.
    6. 🟡 **Runs and settings.** Done (part twenty): every flow's runs in one list with filters, and custom data (Save run data); (part twenty-four) each flow's timeout and time saved, and the Insights page (runs, failures, failure rate, time saved, average time, by flow and by day); (part twenty-five) each flow's timezone, and which runs its trigger started are kept; (part twenty-six) notes on a run: good or bad, tags and a note, narrowing Every run; (part twenty-seven) which flows may call a flow; (part twenty-eight) tags on flows, narrowing the list; (part twenty-nine) a flow's versions from History, compared step by step and on the chart, and restored; (part thirty) flows' tags narrowing Every run and Insights; (part thirty-one) how many runs each flow keeps. The error flow is part eight's. **Left:** redaction (hiding what a run's steps got and gave), and for how long runs are kept (each flow keeps its own number now); favourites (each person's own).
    7. 🟡 **AI.** Done (part thirty-four): Information Extractor, Text Classifier, Sentiment Analysis and Summarize, on the server's task model (`AI_TASK_MODEL`). **Left:** an agent step with a model, memory, tools and an output parser; chains (Basic LLM, Q&A, AI Transform); tools (calculator, code, HTTP, a flow as a tool, a vector store, MCP client, think); memory (window, Postgres, Redis); vector stores, embeddings, document loaders, splitters and retrievers; a flow as an MCP server; guardrails; evaluations with test cases. All able to use the room's AI through the gateway, with no key. (n8n's own open-source agent, Werk, is a panel in the room: roadmap-details, "Werk". Left there: a try with a real model, Claude's with a real key, a task's ".mcp.json" servers, and a step that gives Werk a task from a flow.)
    8. 🟡 **More.** Done (part thirty-five): importing n8n's workflow JSON, converting what we have a step for and saying what we don't. **Left:** the rest of Activepieces' MIT pieces for services (n8n has 363 service nodes, we have 44, so measure the image first); a room's own pieces; the public API and a CLI for flows.
    - **Better than n8n:** several people editing one flow live (n8n allows one editor); flows as files, so they get git, review and History; each room's runs sealed in its own sandbox; AI steps that need no key; an AI that writes a flow from a sentence, checked against the real pieces; a flow's own tests.
    - **Already here in other forms, so not rebuilt:** projects and sharing (rooms and roles), SSO, two-factor, users, source control (the room's git), traces. **Not needed:** n8n's queue mode and workers, as each room has its own.
- ⬜ **Pipelines, Jenkins-style** (the owner's idea, 2026-11-06): stages and steps in a file in the room, run in its sandbox, with live logs and a run history, started by hand, on a schedule or by a push. Our own rather than embedding Jenkins, which is heavy and hard to make safe for many rooms. Together with the terminals, ports, databases and Kubernetes panel, this is what "DevOps online" means here. The Flow tool's way of running things is there to build on: a build that carries on after the request, with its progress and history in files that any viewer's tool reads (`sandbox/image/flow.py`), and its chart.
- ⬜ Workflow builder (n8n-style): triggers, actions, conditions, run history
- ⬜ The API and `cc`, later: binary files, and answers as they're printed for `cc run` (they come at the end now)
- 🟡 **MCP server.** Done: Nod and other MCP clients work in rooms with a token ([nod.md](nod.md)). **Left:** signing in through the browser (OAuth), which claude.ai's connectors need; trying it by hand with Nod's desktop app, Claude Code and Cursor

## Step 10 · Hardening and launch

- ⏸️ **Deploying: put off by the owner (2026-11-06).** He'd rather not run other people's code on his own laptop, or look after a server, for now. Nothing's on the internet. When it comes back, a rehearsal found:
  - a Cloudflare Tunnel carries no UDP, so calls would need LiveKit Cloud, and Caddy would have to pass on `CF-Connecting-IP`, or everyone shares one sign-in limit;
  - docker: `internal` networks publish no ports, and Caddy's image won't start with every capability dropped;
  - a dev server's preview isn't routed in production (`PREVIEW_ORIGIN`, a wildcard host). The web needs `PREVIEW_ORIGIN` too: the room's browser is a frame on that host, and the app's security policy only lets it in when the web knows it.
- ⬜ OpenTelemetry traces
- ⬜ End-to-end tests in CI: `new-room`, the first browser suite, has needed its retry in both runs we've read (it crashes on its first try, then passes). Worth finding out why.
- ⬜ Metrics, later:
  - `METRICS_TOKEN` and scraping in the Helm chart;
  - move from `prom-client` to `@prometheus-io/client`.
- ⬜ Sandbox security: the gVisor runtime
- ⬜ Cutover from v1: move the data from MongoDB, then delete `client/` and `server/`
- ⬜ A final security review

## Bugs to look at


## Step 11 · Interview mode: after launch (**Claude**)

Interviews and assessments are done (`docs/interviews.md`). What's left:

- ⬜ **Before real candidates: legal advice** on recording and on AI in hiring where they live (**you**: `docs/interviews.md` says what each does)
- ⬜ The AI on real recordings: tried on real-looking stills only. `gemma4:e4b` on this laptop found about half of what was there (16 of 30, 6 false alarms), so stills are notes that say which moment to watch, and finding nothing there means nothing. Try a stronger or cloud model when there's a reason to rely on them
- ⬜ Negative marking, and sections with a time each
- ⬜ Showing Diagrams and Boards in the replay (files only now)
- ⬜ Assessment reminders, later: removing their receipts when a room or an organisation is deleted (only an interview's removal does now), tests that make mail fail on purpose, and delivery monitoring
- ⬜ Hidden tests on the Kubernetes driver (a one-off pod, as the Docker driver's throwaway container); **Run tests** refuses there until then
- ⬜ The report as a PDF (Markdown now)

## Step 12 · Recruiter kit

- ⬜ **The very last piece** (**Claude**; the owner's request, 2026-11-06): a good video explaining every feature and how it all fits together, made once the features are done. Recorded from the real app, driven by a script. `docs/demo-script.md` is a starting point, and the README's GIF can come from the same recording.

## Step 13 · Advanced features

- ⬜ **More for researchers:** clicking in the PDF to go to that line of the paper (SyncTeX, which needs a PDF viewer of our own rather than the browser's), other LaTeX engines for Hindi and other scripts (XeLaTeX, chosen with `% !TEX program`), and citation styles to pick from. The layout, LaTeX and references themselves are done.
- ⬜ **The AI gateway on Kubernetes:** run `apps/runner/test/gateway.e2e.mjs` on the Kubernetes driver. It hasn't been yet, as Docker Desktop's cluster doesn't have the sandbox images loaded. The agent channel it uses is the same on both drivers.
- ⬜ **Opengrep in the Analysis tool:** only once its rules' licence is checked. Semgrep's rules don't allow SaaS use, so it may need rules of our own.
- ⬜ **A connection to a real Databricks workspace,** for people who have one, once rooms have secrets. The lakehouse itself is done, with the same open-source tools.
- ⬜ **Using a trained model on new rows** (a scoring recipe, as Dataiku has): an AutoML recipe predicts for the dataset it learned from, and doesn't keep the model. The Flow and AutoML themselves are done.
- ⬜ **dbt v2, when it can:** dbt's new engine says it's the default for new installs. The Flow stays on dbt Core 1.12 (Apache-2.0), as no DuckDB adapter for v2 could be confirmed, and Python recipes need dbt-duckdb. To look at again once v2 has one.
- ⬜ **Together:** suggestion mode, room branches, live authorship, session recording and replay, smarter calls (captions, AI notes)
- ⬜ **Developer tools:**
  - a test explorer with coverage;
  - a profiler (flame graphs);
  - package search and one-click add;
  - room secrets;
  - a public deploy preview.
- ⬜ **AI:**
  - an AI team (builder, reviewer, tester);
  - generated tests and docs;
  - AI code review.
- ⬜ **Learning:** classroom mode, contest and hackathon mode
- ⬜ **Enterprise:** SSO and SCIM, plans and billing, deleting rooms nobody opens after a time an organisation sets (its chat and audit log are done), an export of a whole organisation, a plugin SDK
- ⬜ **Reach:** a Hindi and English interface, editing offline in the installed app, a mobile layout, embeddable read-only rooms

## Ideas you picked, still open (§12)

- ⬜ In-browser runner (Pyodide and JavaScript with no server), so the free demo site runs code
- ⬜ Public profile and portfolio
- ⬜ Code and algorithm visualizer, with AI narration
- ⬜ Code tours, later: a way to put a stop whose lines are gone back on other lines, import and export of tours, and undo for a deleted stop
- ⬜ Task board, later (from ChatGPT 27): an earlier one of two identical TODOs deleted hands its id to the one left (anchoring a comment to where it is would keep it); a full reload loses a deleted card's Undo
- ⬜ Math (KaTeX) in the Markdown preview: it needs a package. Mermaid there is done (ChatGPT 25); one very slow diagram still holds up the next, as Mermaid's settings are shared, until each draws in its own worker
- ⬜ VS Code extension: join a room from VS Code
- ⬜ More interface languages: Hindi first
