# What's left

Every unfinished piece of CodeChatter v2, grouped by the steps of the pathway ([roadmap.md](roadmap.md)). It's updated with the pathway after every finished piece. A finished piece leaves this page, and its write-up goes into [roadmap-details.md](roadmap-details.md).

**Who:**
- **You:** the owner's own actions.
- Everything else is built in this repository, one piece at a time.

🟡 means started, ⬜ not started.

## In progress (2026-12-29)

- **Flutter apps in a room** (item 1 below).
- **A check of the whole code, by hand and with every tool we have,** for mistakes and ways round the rules. Each one found is fixed with a test that failed before.
- **Small pieces from this page:** the instance admin's log page first, then Do not disturb on a schedule, addresses of your own for published pages, and others marked 🟡 as they start.

What's finished is in [roadmap.md](roadmap.md), with its write-up in [roadmap-details.md](roadmap-details.md).

## Up next, in order

1. **Phone apps in a room** (the owner's request, 2026-12-28). A room builds Kotlin and React Native apps for Android, from a template or a repository, once its owner has accepted the Android SDK's licence. What's left:
   - 🟡 **Flutter:** the web version in the room's preview, changing as you type, and the app for Android as for the others. It's the whole SDK, fetched once per room, and its packages come from `pub.dev`;
   - ⬜ **React Native, later:** its libraries kept ready on the server as the Android template's are (a first build is most of twenty minutes), and the app reloading on a phone while someone types, which needs a way from the phone into the room;
   - ⬜ **An emulator beside the code:** only on a server with hardware virtualisation (KVM), which Docker Desktop and most small cloud servers don't have.
2. The owner's ideas under steps 9 and 13, with a verdict on each, and the improvements below.
3. At the very end, a video explaining every feature (step 12).

## Your actions

- **Push** the new commits. How CI went can be read from here, now that the repository is public (which checks failed and why, not the whole logs).
- **Keep a copy of `DATA_KEY`** from `.env` in a password manager. It was made on 27 December, and this computer's database is encrypted with it: without it, the rooms, chat, interviews, files and saved keys there can't be read.
- **Put the new Google secret in `.env`** (`GOOGLE_CLIENT_SECRET`): it still has the one v1 used, so signing in with Google stops working here once Google drops the old one. Restart the API afterwards.
- **The AI's model:** `.env` says `AI_MODEL=gemma4:e4b`, which this computer's Ollama doesn't have, so the AI panel would answer "model not found". Either `ollama pull gemma4:e4b`, or put one it has in `.env` (`gemma4:12b`, say).
- **Before deploying:**
  - make a `DATA_KEY` for the server, and keep a copy somewhere else (`docs/deploy.md`, "The data key");
  - add the Google OAuth callback (`http://localhost:8080/api/auth/callback/google`);
  - choose hosting (`docs/deploy.md`).
- **Later:** `prom-client` was deprecated in August 2026 in favour of `@prometheus-io/client`, so moving to it is a package change for you to approve. (Installing `prom-client` made pnpm keep two copies of drizzle; `@opentelemetry/api` at the root fixed that, with your OK.)

## Step 3 · A full IDE

- ⬜ Emacs key bindings, later: rectangles (`C-x r`), keyboard macros, `M-%`, and `C-s` searching as you type in the status line rather than in Monaco's find box
- ⬜ One Java language server shared by the room's editors, to save memory
- ⬜ Extensions from Open VSX through the VS Code extension host. This is the largest piece, so it comes last.
- ⬜ Languages conda-forge doesn't have, so only a room's own command runs them: Scala 3, Swift, Odin, V, Haxe
- ⬜ Databases: ClickHouse, OpenSearch, Neo4j; loading a Redis snapshot back; a table made or changed with a form instead of SQL
- ⬜ Templates: Rails, ASP.NET Core (both run already, in a room with their files); warm Go's and Cargo's caches too
- ⬜ Kubernetes:
  - real workloads;
  - then logs and port-forward in the panel.
- ⬜ Helm, later:
  - several replicas;
  - an Ingress with cert-manager and the wildcard preview host;
  - CloudNativePG;
  - the browser suites on Docker Desktop's Kubernetes with the chart's network rules on: they were proved with stand-ins, not yet with the real app;
  - an address of its own for LiveKit's API: the localhost demo can't take people out of calls, and the API needs 443 and 8443 open to any address for it.
- ⬜ The look, later: the "New to rooms?" card put away on every device, not just this browser; the tools' own header icons in their group's colour
- ⬜ The room's browser, later: click to code for Angular and Solid (they leave nothing on an element saying where its code is), slowing the network to a phone's, and breakpoints in the page's own JavaScript (the shared debugger does the server's)
- ⬜ Scale and run: autoscaling (HPA, KEDA), images built to GHCR, Argo CD

## Step 4 · AI copilot and agent

- ⬜ An organisation's own AI account, later: a model for embeddings (Ask the codebase searches by words with one now), and one for work nobody waits on
- ⬜ The agent, later: carrying on with its panel closed or on a phone (it stops and offers to carry on), terminal commands as steps, a cost limit for one task, and telling the others in the room that it's at work
- ⬜ Agent-written code in its own typeface (Monaspace Krypton)

## Step 5 · Workspace suite

- ⬜ **Docs:**
  - a picture pasted into another room shows as missing: it could come along, as copying files between rooms does;
  - a block's run starting the automations that listen for a run;
  - publishing, later: a key written inside a drawing (an SVG file) isn't hidden on a published page;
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
  - scripts, later: `require` of Postman's libraries (lodash, moment, CryptoJS), and a folder's or the collection's own scripts (imported ones are copied into each request);
  - OAuth 2.0;
  - a mock server;
  - WebSockets, later: binary messages (only text is sent now).
- ⬜ **Design canvas:**
  - styles, later: copied by name into another design (they're detached now), and folders for long lists;
  - variants;
  - prototype mode;
  - code from a frame, later: trying it with a real model, a preview of React (it means running the code in the sandbox), and a design's pictures saved as files beside it;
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
  - search across future channels and conversations (room chat unread tracking and search are complete).
- ⬜ **Across the suite:**
  - one command bar (Ctrl+K);
  - one permissions model;
  - AI everywhere.

## Step 6 · Collaboration tools

- ⬜ **TURN over TLS on a real server:** it's been rehearsed locally, but not with a public certificate from a network that only allows HTTPS. Try that when deploying, with the check in `docs/deploy.md`.
- ⬜ Binary files:
  - binary files in GitHub import and commits;
  - a streaming download.

## Step 7 · Pro editing

- ⬜ Git in the sandbox, later:
  - push and pull to a remote (through the API, since the sandbox can't reach GitHub);
  - merges and conflicts in the panel;
  - a commit in a folder's repository starting pipelines and automations: only the top folder's does now.

## Step 8 · Teams and admin

- ⬜ Teams, later: a guest role, organisation templates; policies for a member's sign-in lifetime and for which hosts installs may use
- ⬜ The organisation's export, later: carrying on a download that was cut short, and saved API requests in Postman's format too
- ⬜ Usage, later: a limit on runs, and limits for one room or person rather than the whole organisation

## Step 9 · Automations and platform

- ⬜ Dependencies:
  - a per-person rate limit;
  - a fade that shows the side tabs scroll.
- 🟡 **Automations.** What's done, piece by piece, and why it runs on Activepieces' engine: roadmap-details, "Automations, part one" to "part thirty-five". The checklist is every feature of n8n, or better (the owner's request, 2026-11-07). Left:
  - **Starting a flow:** a form or a chat with a page of its own, and waiting for a form in the middle of a run; services calling in (pieces' webhook triggers), which needs the room reachable from the internet
  - **Connections:** signing in to services with OAuth (10 of the 44 pieces need it); which hosts each secret may go to
  - **The internet:** a limit on how much goes out, and a look from the tool at which hosts were reached, and when
  - **The chart:** boxes drawn round a group of steps
  - **Steps:** Edit Image, which needs an image library in the sandbox (a package: ask the owner first); an @mention in a post to the chat telling whoever it names
  - **Runs:** hiding what a run's steps got and gave; keeping runs for a number of days (each flow keeps a number of runs now); each person's favourite flows
  - **AI:** questions answered from documents, and a step that changes data as you describe; more tools for the agent (a table searched by meaning, an MCP client); pointing out text written to steer the agent, as the AI panel does; memory in the room's PostgreSQL or Redis; guardrails; a flow as an MCP server; test cases for a flow; a flow written from a sentence, checked against the real pieces
  - **Services:** the rest of Activepieces' MIT pieces (n8n has 363 services, we have 44: measure the image first); a room's own pieces; flows in the REST API and `cc`
- 🟡 **Werk** (n8n's agent, a panel in the room). Left: a try with a stronger model, and with Claude's; a task's `.mcp.json` servers; a step that gives Werk a task from a flow
- 🟡 **Pipelines.** Done (roadmap-details, "Pipelines"): stages and steps in a file, run in the sandbox, by hand, by themselves or from CI, with the files they keep ([pipelines.md](pipelines.md)). **Left:** one pipeline over several versions of a language.
- ⬜ The API and `cc`, later: binary files, and answers as they're printed for `cc run` (they come at the end now)
- 🟡 **MCP server.** Done: Nod and other MCP clients work in rooms with a token ([nod.md](nod.md)). **Left:** signing in through the browser (OAuth), which claude.ai's connectors need; trying it by hand with Nod's desktop app, Claude Code and Cursor

## Step 10 · Hardening and launch

- ⏸️ **Deploying: put off by the owner (2026-11-06).** They'd rather not run other people's code on their own laptop, or look after a server, for now. Nothing's on the internet. When it comes back, a rehearsal found:
  - a Cloudflare Tunnel carries no UDP, so calls would need LiveKit Cloud, and Caddy would have to pass on `CF-Connecting-IP`, or everyone shares one sign-in limit;
  - docker: `internal` networks publish no ports, and Caddy's image won't start with every capability dropped;
  - a dev server's preview isn't routed in production (`PREVIEW_ORIGIN`, a wildcard host). The web needs `PREVIEW_ORIGIN` too: the room's browser is a frame on that host, and the app's security policy only lets it in when the web knows it.
- ⬜ OpenTelemetry traces
- 🟡 Instance admin, a page for the server's own log: what admins did, accounts locked and from which addresses. It's kept already, and only the database shows it (the queries are in [alerts.md](alerts.md))
- ⬜ Metrics, later:
  - move from `prom-client` to `@prometheus-io/client`.
- ⬜ gVisor, later:
  - turning it on for a real server: the owner's choice when there's one (`docs/deploy.md`, "gVisor");
  - installing packages is slower with it: look for a way round that;
  - "When did it break?" isn't on Kubernetes yet, with or without it.
- ⬜ Three packages with published problems we can't update yet, none rated high. Each is fixed only in a version the package that brings it in doesn't take:
  - `minimatch` (through `vscode-languageclient`, in the browser): a bad file pattern could slow down the tab it's in;
  - `katex` (through `mermaid`): low;
  - `esbuild` 0.18 (through `drizzle-kit`): only on a developer's machine.
- ⬜ The sandbox image's npm packages with published problems, none that reaches past the room's own sandbox (`pnpm security packages` lists them): `minimatch`, `glob`, `hono`, `@hono/node-server`, `fast-xml-parser` and `zod`, in the lockfiles of promptfoo, the MCP Inspector, Lighthouse and the automation engine. Update them when the images are next built, and run those tools' suites

## Bugs to look at

- ⬜ End-to-end tests: Edge itself sometimes crashes in the middle of a browser suite, here about once in a long run of `a11y`, on CI in the first suite of each part, and passes when run again. Since 28 December the log says how it ended: an access violation inside Edge 159 (`0xc0000005`), on a different page each time, with memory to spare. To find out: whether another Edge, or Chromium, does it too
- ⬜ Databases: once (2026-12-26), with several test suites running side by side, a new MongoDB answered but its container's health check stayed at "starting" for over two minutes, so the room said it was still starting. It took 5 seconds in the runs before and after, and the cause isn't known
- ⬜ `meaning-search` failed on its first try on GitHub (2026-12-28) and passed on the second. Why isn't known yet

## Step 11 · Interview mode: after launch

Interviews and assessments are done (`docs/interviews.md`). What's left:

- ⬜ **Before real candidates: legal advice** on recording and on AI in hiring where they live (**you**: `docs/interviews.md` says what each does)
- ⬜ The AI on real recordings: tried on real-looking stills only. `gemma4:e4b` on this laptop found about half of what was there (16 of 30, 6 false alarms), so stills are notes that say which moment to watch, and finding nothing there means nothing. Try a stronger or cloud model when there's a reason to rely on them
- ⬜ Negative marking, and sections with a time each
- ⬜ Showing Diagrams and Boards in the replay (files only now)
- ⬜ Assessment reminders, later: removing their receipts when a room or an organisation is deleted (only an interview's removal does now), tests that make mail fail on purpose, and delivery monitoring
- ⬜ Hidden tests on the Kubernetes driver (a one-off pod, as the Docker driver's throwaway container); **Run tests** refuses there until then
- ⬜ The report as a PDF (Markdown now)

## Step 12 · Recruiter kit

- ⬜ **The very last piece** (the owner's request, 2026-11-06): a good video explaining every feature and how it all fits together, made once the features are done. Recorded from the real app, driven by a script. `docs/demo-script.md` is a starting point, and the README's GIF can come from the same recording.

## Step 13 · Advanced features

- ⬜ "When did it break?", later: on Kubernetes, with the packages a version asked for, and from a failing Run or test in one click
- ⬜ "Why is this code here?", later: what a line said before it was changed; marking completions taken with Tab as the AI's (only accepted changes are now); commits made in the sandbox's terminal; and an AI-code ledger, how much of a project an AI wrote and who accepted it, from the same record
- ⬜ **More for researchers:** clicking in the PDF to go to that line of the paper (SyncTeX, which needs a PDF viewer of our own rather than the browser's), other LaTeX engines for Hindi and other scripts (XeLaTeX, chosen with `% !TEX program`), and citation styles to pick from. The layout, LaTeX and references themselves are done.
- ⬜ **The AI gateway on Kubernetes:** run `apps/runner/test/gateway.e2e.mjs` on the Kubernetes driver. It hasn't been yet, as Docker Desktop's cluster doesn't have the sandbox images loaded. The agent channel it uses is the same on both drivers.
- ⬜ **Opengrep in the Analysis tool:** only once its rules' licence is checked. Semgrep's rules don't allow SaaS use, so it may need rules of our own.
- ⬜ **A connection to a real Databricks workspace,** for people who have one, once rooms have secrets. The lakehouse itself is done, with the same open-source tools.
- ⬜ **dbt v2, when it can:** dbt's new engine says it's the default for new installs. The Flow stays on dbt Core 1.12 (Apache-2.0), as no DuckDB adapter for v2 could be confirmed, and Python recipes need dbt-duckdb. To look at again once v2 has one.
- ⬜ **Together:** suggestion mode, room branches, authorship shown beside every line, session recording and replay, smarter calls (captions, AI notes)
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
- ⬜ **Enterprise:**
  - rooms opened to one of the company directory's groups, and trying the directory with a real Okta and Entra ID, which needs accounts there;
  - SAML, if a customer has nothing else;
  - plans and billing, a plugin SDK
- ⬜ **Reach:** a Hindi and English interface, editing offline in the installed app, a mobile layout, embeddable read-only rooms

## Ideas you picked, still open (§12)

- ⬜ In-browser runner (Pyodide and JavaScript with no server), so the free demo site runs code
- ⬜ Public profile and portfolio
- ⬜ Code and algorithm visualizer, with AI narration
- ⬜ Code tours, later: a way to put a stop whose lines are gone back on other lines, import and export of tours, and undo for a deleted stop
- ⬜ Task board, later: an earlier one of two identical TODOs deleted hands its id to the one left (anchoring a comment to where it is would keep it); a full reload loses a deleted card's Undo
- ⬜ Formulas in the AI's answers, drawn as they are elsewhere
- ⬜ Mermaid in the Markdown preview: one very slow diagram still holds up the next, as Mermaid's settings are shared, until each draws in its own worker
- ⬜ VS Code extension: join a room from VS Code
- ⬜ More interface languages: Hindi first
