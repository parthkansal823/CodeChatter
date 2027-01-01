# CodeChatter v2: how each piece was built

The detailed record behind the pathway: what each piece does, the code it lives in, the decisions, and the tests it passed, by section (§1 to §14).

- **The pathway** (the stages in order, with status): [roadmap.md](roadmap.md)
- **What's left**, in the order it'll be done: [pending.md](pending.md)

Statuses here match the pathway. When a piece is finished, its write-up is added here, its line in the pathway turns ✅, and it leaves pending.md.

**Legend:**
- ✅ done and tested
- 🟡 in progress
- ⬜ planned

## Build order and why

| # | Phase | Why this position |
|---|---|---|
| 1 | Foundations and live editor | ✅ Everything else builds on it |
| 2 | Run and terminal in a sandbox | ✅ The core promise of a coding room |
| 3 | Recruiter kit | Makes the project easy to show: one-click demo, README, video |
| 4 | AI copilot and AI agent | 🟡 The most impressive feature in a demo |
| 5 | Collaboration tools | Whiteboard, notes, video: what makes it a *room*, not just an editor |
| 6 | Pro editing | What professional users expect: LSP, history, comments, git |
| 7 | Interview mode | A complete product use case (hiring) |
| 8 | Teams and admin | Organisations, roles, audit: "industry use" |
| 9 | Automations and platform | n8n-style workflows, webhooks, API, CLI, MCP |
| 10 | Hardening and launch | Security, performance, observability, CI |
| 11 | Advanced features | Features most IDEs don't have. The headline ones are pulled forward (below) |
| 12 | Workspace suite (section 13) | Notion, Obsidian, Postman, Figma and Slack features built in. Runs after phase 4 (AI), in the order given in section 13 |
| 13 | Full IDE (section 14) | VS Code-level editor, every language, room network, one-click databases, frameworks, GitHub. Next after the agents' tools are checked |

**Your picks** from the idea list (section 12) are scheduled into these phases; the table at the end of section 12 shows where each one goes.

**Pulled forward** because they make the strongest demo:
- the **multiplayer debugger** comes right after Phase 2, since it needs the sandbox
- **live authorship** and **suggestion mode** come with Phase 6
- **codebase Q&A** and the **AI team** come with Phase 4

## 1. Foundations and live editor ✅

**Platform:**
- ✅ Monorepo (pnpm, Turborepo), TypeScript end to end.
- ✅ Local infrastructure with one command: Postgres 18, Valkey 9, Mailpit, S3 storage, Caddy.
- ✅ Database schema and migrations (Drizzle).

**Accounts:**
- ✅ Better Auth: email and password with verification, password reset, two-factor authentication, organisations, and admin.
- ✅ Google and GitHub sign-in (enabled by keys).
- ✅ Real email through Gmail SMTP.

**Server:**
- ✅ NestJS API covering rooms, members, invite links and audit events.
- ✅ Problem+JSON errors.
- ✅ Health and readiness checks.

**Live editing:**
- ✅ Hocuspocus servers with Postgres persistence and Valkey scale-out.
- ✅ Room file tree in Yjs: create, rename, move, trash and restore files, and templates.

**Web app:**
- ✅ Next.js 16 app with a black, white and orange design system and light and dark themes.
- ✅ Landing page with a live typing demo and a working Run demo.
- ✅ Sign in, sign up, verify, reset and two-factor pages.

**Rooms:**
- ✅ Dashboard: rooms table, new room from a template, and join by code or invite link.
  - fixed: a long invite link stretched the "room is ready" dialog, pushing the copy button and Open room outside it. Dialogs can no longer be widened by their content, and the link now wraps whole (one click selects it). Browser test `apps/web/test/new-room.e2e.mjs` (4/4, desktop and phone widths)
- ✅ Room IDE:
  - explorer, tabs, and Monaco with live cursors and presence
  - status bar and people panel
- ✅ **A calmer room layout:**
  - the activity bar has your Files, then the room's apps as their own group (Docs, API, Design, Whiteboard, Diagrams), with terminals at the foot
  - Chat (with its unread count) and AI open from small toggles in the title bar, and clicking the people there opens People
  - that side panel starts closed, so the code gets the room, and each room remembers whether you opened it
- ✅ **A tidier room** (2026-11-17, the owner: "pura UI cluttered hai"), for a laptop or desktop screen:
  - **The activity bar** keeps the code's own views (Files, Search, Outline, Source control, History, Comments, Run and debug), then the apps you pinned and the one open now, then **Apps**: a list of every app, grouped (Write and plan, Data, Build and run, Check and improve), each saying in a line what it's for, with a search, and the panels beside the code (AI, Notes, Activity, Dependencies). An app is pinned to the bar from there; pins follow you to any browser with the editor's settings (`pinnedApps`). The Research layout keeps its own apps in the bar. It was 21 icons with no names.
  - **The title bar** has who's here, Chat and AI, Run, Call, Share, **More** (Present, Fork, the theme) and the bell, rather than fourteen things; Notes, Activity and Dependencies are tabs in the side panel once it's open, and under Apps. Presenting shows "Presenting" there, to stop in one click.
  - **Share** no longer runs off its edge: a long invite link ends in "…", with its Copy button beside it.
  - **Where:** `components/room/apps-launcher.tsx` (new), `room-workspace.tsx`, `title-bar.tsx`, `fork-dialog.tsx` (`ForkDialog`, for the menu), `share-menu.tsx`, `tools/registry.ts` (each app's `description` and `group`), `editor/settings.ts` (`pinnedApps`).
  - **Tests:** the browser tests open apps with `openApp` and the More menu with `fromMore` (`test/browser.mjs`); `a11y.e2e.mjs` adds the Apps list and More, open, in both themes. Run after the change: a11y (158 checks), automations (93), analysis (24), prompts (38), task-board (21), public-rooms (15), present (14), notes (11), notifications (11).
  - read-only mode for viewers
- ✅ Room chat: history, offline outbox, code snippets, unread badge.
  - **Unread tracking and room search (verified 2026-11-19):** each person's read position is stored in Postgres and advances monotonically across devices. Room and dashboard badges count other people's retained messages, cap at 99+, and exclude own, deleted, system, GitHub and automation posts. Dashboard counts are fetched in one request.
  - **Reading:** opening chat starts at the first unread message. Only visible messages in the focused conversation advance the cursor; unseen overflow and gaps in loaded history remain unread. A paused read is rescheduled when the reader returns. Delayed pages cannot restore deleted content or mark a live gap read.
  - **Search:** literal, case-insensitive AND terms, including `%` and `_`, with highlights, author/time, 50-result pages and a jump into surrounding history. Submitting the same search refreshes newly matching messages. Integration posts remain searchable.
  - **Where:** `packages/contracts/src/chat-unread.ts`, API `messages/`, web `chat-panel.tsx` and the room/dashboard unread integration. Migrations `0017` and `0018` persist read cursors and index eligible messages; both are already present locally. No new migration was needed for the final automation exclusion.
  - **Verification:** API chat unit tests 28/28; browser `apps/web/test/chat-unread.e2e.mjs` 21/21 with two devices, delayed responses and fixture cleanup; PostgreSQL `apps/api/test/chat-unread.e2e.mjs` 6/6 with all fixtures rolled back. Contracts build, API/web typechecks and scoped web lint passed. Both end-to-end suites are registered in `scripts/e2e-ci.mjs`.
  - **Checked (2026-11-19):** the diff read against the brief; its checks run again; and the button, dashboard, the "New messages" line and search looked at in a browser, light, dark and phone width. Fixed:
    - **Where counting starts:** someone with no read position counted the room's whole history, so a new member (and every member, when this shipped) opened every room to 99+. A member now counts from when they joined (`room_members.created_at`), and a visitor from their first look (`registerChatReaderQuery`), until they've read something.
    - **The dashboard loaded the chat panel** to show a count: the hook is now `components/room/chat-unread.ts`.
    - **A search's marked words** were barely visible in dark: now stronger, and bold, not colour alone.
  - **After the fixes:** API unit tests 30/30, PostgreSQL 8/8 (adding a member who joined late, and a visitor's first look), browser 21/21, accessibility 164/164, API and web typechecks clean.

**Running and deploying:**
- ✅ Works from a phone or laptop on the same Wi-Fi.
- ✅ Production Docker images and compose file, with automatic HTTPS (docs/deploy.md).
- ✅ `pnpm dev:stop`: frees ports held by an old dev session.

**Tests:** auth flow 11/11, collab 10/10, workspace model 10/10, permissions and contracts 10/10, production smoke test 10/10.

## 2. Run and terminal in a sandbox ✅

One private Docker container per room (ADR 0003). It has no network, no secrets, a read-only system, and limits on CPU, memory and process count.

**Sandbox:**
- ✅ Sandbox image: Python 3 (with pytest), Node 24, TypeScript, C, C++, Java, Bash, git, tmux.
- ✅ File-sync agent inside the sandbox:
  - room files are written in live, and files programs or the terminal create sync back
  - dependency folders are ignored
- ✅ **Runner service:**
  - a container per room, idle stop and garbage collection
  - namespaced, so several deployments can share one Docker host
  - a sandbox that runs out of processes (fork bomb) is reset automatically before the next run
- ✅ Service tokens between the API, runner and collab.

**Run:**
- ✅ **Run button** (Ctrl+Enter) for Python, JavaScript, TypeScript, C, C++, Java and Bash. HTML files get **Preview** instead.
- ✅ Output shared with everyone in the room; typed input goes to the program (only from whoever started it).
- ✅ Stop, a 30-minute time limit and a 2 MB output limit.
- ✅ Runs always use the latest edits (Yjs state-vector barrier).

**Terminal and preview:**
- ✅ **Terminals:** tmux sessions that survive a closed tab or a reconnect, up to 4 per person, editors only.
  - **A connection that's checked** (fixed 2026-12-26): under load, Docker sometimes never answers the runner's attach to a new sandbox, or opens a connection that loses what's written to it. A room then waited a minute and said "sandbox agent timed out on reconcile". Now a connection is only used once the agent has answered on it, and another is tried when it hasn't (`apps/runner/src/agent-connect.ts`, with unit tests). Of 784 throwaway sandboxes started 12 at a time on Docker Desktop, 4 needed it, and all 784 worked.
  - **Ready means typing is safe** (fixed 2026-12-26): the runner said so before tmux had drawn anything, and a task's Ctrl+C, sent at once, ended the new terminal. So the first task in a room said "Terminal disconnected". Waiting for tmux to draw wasn't enough: it can draw an empty screen while bash is still starting, and a Ctrl+C then ended bash in 9 of 36 new terminals. Now a new session is attached to once its prompt is there (`ATTACH` in `apps/runner/src/terminal.ts`): 48 of 48, about 0.1 s later. Test: `readyTerminalSurvivesCtrlC` in `apps/runner/test/runner.e2e.mjs`.
- ✅ **Terminals, Run and the judge stay inside the workspace:**
  - `cc-jail` confines them with Landlock, a Linux kernel feature: listing `/` or reading `/opt`, `/var` and the rest gives "Permission denied", even from Python
  - `cd ..` at the workspace root explains instead of leaving
  - the prompt shows `workspace/<folder>`
- ✅ **Static web preview:** HTML/CSS/JS rebuilt live as anyone types, in a sandboxed iframe that can't reach the app or your cookies. Console output shown underneath.
- ✅ **Ports and resources tab:** live CPU, memory and processes; the ports servers listen on; Restart sandbox.
- ✅ **Dev-server preview:**
  - each port opens on its own origin (`p3000-room.preview…`) through a one-time ticket, with host-only cookies
  - traffic goes through a TCP tunnel over the agent, so the sandbox still has no network
  - hot-reload WebSockets pass through
  - the server in the sandbox never sees the app's cookies (browser test 7/7)
- ✅ **The room's browser** (2026-11-18, the owner: "in built browser… ek button… jis bhi component prr click krre toh woh uske code prr chla jaye", then "SEO lighthouse network sabh", "not only on html, do on react and every other supported"):
  - **Browser**, beside Preview above the editor (or the palette), opens a dev server's page in a pane beside the code: back, forward, reload, which server (any port listening), an address bar, Open in a new tab, and a width (Fit, phone 390, tablet 768, laptop 1280, desktop 1440).
  - **How it sees the page:** the preview proxy adds a small script, the bridge, to HTML loaded in a frame (`apps/api/src/preview/preview-bridge.ts`, served at `/__cc/bridge.js`, never to a page opened in a tab of its own). It talks only to the app's origin, and the pane listens only to the frame's own origin. To let the frame in, the proxy takes off `X-Frame-Options`, sets `frame-ancestors` to the app, and gives the frame a partitioned cookie (a one-time ticket with `frame=1`); compressed pages are unpacked to add it. The app's `frame-src` allows the preview host.
  - **DevTools**, below the page, in tabs:
    - **Console:** what the page logged and its errors, counted, kept across pages if you like; a line to run JavaScript in the page, with history
    - **Network:** every request (fetch, XHR and what the browser loaded) by kind, with its status, size and time, and each one's details
    - **Elements:** the page as a tree; hovering marks the element in the page, and picking one says what it is and where its code is
    - **Performance:** the Web Vitals as the browser measures them (TTFB, FCP, LCP, CLS, INP, long tasks), each rated
    - **SEO:** the title, description, headings, links, images without alt text, Open Graph, canonical and language, with what's missing (`browser/seo.ts`)
    - **Application:** local and session storage and cookies; delete one or clear them
    - **Lighthouse:** Google's own, run in the room's sandbox with the image's Chromium against the page shown, as a phone (throttled) or a desktop, for the categories ticked: each score, the Core Web Vitals, what failed with Lighthouse's advice, and its whole report in a dialog (the HTML preview's sandboxed frame, `/frames/document`, never the app's origin)
  - **Click to code:** turn it on, click anything in the page, and its file opens at its line. It reads what each framework leaves on elements in development: React's fiber (`_debugSource`, or React 19's `_debugStack`), Vue's component file, Svelte's `__svelte_meta`, or `data-source`-style attributes; for plain HTML it finds the element's markup in the room's files (`browser/source-map.ts`). The click picks rather than presses, and it turns itself off after one.
  - **Lighthouse in the sandbox:** Lighthouse 13.6 (`sandbox/image/lighthouse/`, a locked install) and Debian's Chromium are in both images; `sandbox/image/lighthouse.py` runs it headless inside the jail and returns a summary and the report. The runner's `/rooms/:id/lighthouse` (`apps/runner/src/lighthouse.ts`, three minutes at most) is behind the API's `POST /api/rooms/:id/lighthouse` (Run rights; not in interviews). Its input is `LighthouseInput` in `packages/contracts/src/lighthouse.ts`.
  - **Tests:** `apps/runner/test/lighthouse.e2e.mjs` 14/14 (a page with problems on purpose: every score, the missing description, language, alt text and link text, the Web Vitals, the whole report, a desktop with one category, a port with nothing on it); browser `apps/web/test/room-browser.e2e.mjs` 37/37 (the console, the network and its filters, running JavaScript, storage, the elements tree, SEO, Web Vitals, Lighthouse and its report, links, back, a tablet's width, a tab of its own, and click to code for HTML, React and Vue); unit `source-map.test.ts` 4/4 and `seo.test.ts` 4/4.
- ✅ **Competitive-programming helper** (Tests tab):
  - shared test cases per file, Run tests (compile once, time limit), and verdicts: Passed, Wrong answer, Runtime error, Time limit, Compile error
  - custom input
  - import samples from AtCoder and CSES links; Codeforces refuses automated requests, so paste those
  - judge end-to-end 9/9, browser 4/4
- ✅ Network switch (owner only, audited, turns itself off after 1 hour, allow-listed package registries): built as **package installs** (section 14, the room network; `egress.e2e.mjs` 24/24 on both drivers).
- ✅ **Python notebooks** (.ipynb), 2026-10-20:
  - a `.ipynb` file opens cell by cell, and everyone edits cells at once (each cell is its own Y.Text, `packages/workspace-model/src/notebook.ts`); a coloured line shows who is in which cell
  - cells run in an IPython kernel in the room's sandbox, inside the jail (`sandbox/image/kernel.py`, driven by `apps/runner/src/notebooks.ts`): one kernel per notebook, variables shared by everyone's cells
  - outputs arrive for everyone as they come: printed text, returned values, matplotlib plots, pandas tables (in a frame that runs no scripts), Markdown, and coloured tracebacks; they're saved with the notebook
  - Shift+Enter runs and moves on, Ctrl+Enter runs in place, Alt+Enter adds a cell below; the title bar's Run is Run all; an error stops the cells after it; Interrupt, Restart and Shut down
  - text (Markdown) cells, add, move, delete and switch cell types
  - the `.ipynb` text follows the cells (the runner is its only writer), so the sandbox, search and downloads see a real notebook
  - fixed before release: a cell went blank and stopped taking typing when a notebook was the page's first editor (VS Code's services took over its anonymous model and disposed of it); cells now have registered addresses like files
  - tests: `apps/runner/test/notebooks.e2e.mjs` 14/14, browser `apps/web/test/notebook.e2e.mjs` 24/24 (two people), `components/room/notebook/ansi.test.ts` 6/6

**Production and tests:**
- ✅ Runner and sandbox image in production compose; the production smoke test runs code end to end (11/11).
- ✅ Runner end-to-end test (22/22):
  - six languages, typed input, file sync both ways, and terminals that survive a reconnect and stay inside the workspace
  - Stop, fork-bomb recovery, no secrets in the sandbox, no network, and a non-root user with a read-only system
- ✅ Browser tests: two people share Run output (6/6); static preview (7/7).
- ✅ **Browser tests live in `apps/web/test/`:**
  - `room-people.e2e.mjs`: each person counted once even with two tabs, and no stray scrollbars (4/4)
  - `docs.e2e.mjs` (8/8)
- ✅ Tests use their own seeded room, **E2ETST "Automated tests"**, so they never leave files in rooms people use (TEAM22 was cleaned).
- ✅ **Fixed:**
  - your own other tabs no longer show as extra people ("T T T", "3 people")
  - the panel tab strips no longer draw a ▲▼ scrollbar from a 1px overflow
  - the terminal follows the theme: it used to read the colours a switch too early, so it showed the old theme (white in dark mode, black in light)
  - code suggestions are readable in the light theme (they showed white text on light grey); a test now measures their contrast
- ✅ **Tools plug-in point** in the room (`components/room/tools/registry.ts`): side tools next to Chat, main tools in the editor area.
- ✅ **Room documents:** files, pages, api, designs and boards, plus per-item page, design and board documents, all authorised and persisted by collab.
- ✅ **A test that rooms can't read each other's files** (`apps/runner/test/isolation.e2e.mjs`, 2026-10-10), 6/6 on Docker and Kubernetes:
  - another room is made through the API, with a file only it has, which its own sandbox reads
  - this room's sandbox looks everywhere it can read for that file and finds nothing; the jail leaves it `/workspace` and `/tmp` only
  - its sandbox mounts only its own storage: its two volumes (Docker), or its own namespace's claims (Kubernetes)

## 3. Recruiter kit 🟡

- ✅ **"Try the demo" button** (landing page and sign-in):
  - one click makes a guest account and opens a guided-tour room with runnable examples and pre-filled tests; no sign-up, no email
  - limited to 5 a hour per network; guests are deleted after a day; `DEMO_ENABLED` turns it on in production
  - browser test 4/4
- 🟡 **README** (2026-10-10):
  - ✅ **Written for v2** (it described v1):
    - the features, and three screenshots from the Kubernetes demo (`docs/images/`)
    - the security model, an architecture diagram (Mermaid, checked to render) and the stack
    - running it locally or on Kubernetes, and the test suites with their counts
  - ⬜ A GIF and a 2-minute video link.
- ✅ **Showcase mode** (2026-10-10):
  - **What it is:** the landing page on its own, for Vercel's free plan (`NEXT_PUBLIC_SHOWCASE=1`, `apps/web/lib/showcase.ts`; steps in `docs/deploy.md`).
  - **What changes:**
    - the buttons open the demo video, the code and how to run it, instead of signing in
    - the app's pages, sign-in included, lead back home
    - the Docker web image takes the same build arguments
  - **Tested** as a production build in a container; Vercel itself not tried yet.
  - **The landing page now claims only what's built.**
    - It advertised automations, organisations, an audit log, time travel, revocable sessions and an AI typeface, none of which exist yet.
    - Those sections are now one-click databases and dev servers, and a truthful "Safe to share a room".
    - The agent's diffs say Accept and Reject, as the panel does.
- ✅ Demo video script ([docs/demo-script.md](demo-script.md)), 2026-10-10:
  - setup, a shot list with times and what to say, and what to do with the video afterwards
  - each shot shows something that works today
  - the recording is the owner's

## 4. AI copilot and AI agent 🟡

The **AI** tab sits next to Chat. This PC runs it on **local Ollama** (`AI_PROVIDER=ollama`, `AI_MODEL=gemma4:e4b`, in Docker): free, private, no key. Other options are in `.env.example`.

Tests:
- API unit tests: 310/310
- browser:
  - `apps/web/test/ai.e2e.mjs` (11/11), against the mock AI in `apps/api/test/mock-ai.mjs`, so no paid key is needed
  - `ai-ollama.e2e.mjs` (4/4), against a real local model

**Copilot:**
- 🟡 **Provider router:**
  - ✅ **Ollama**, local and free:
    - `AI_PROVIDER=ollama` plus a model; no key or URL needed
    - with AI off, the setup panel lists the models Ollama already has
    - errors say what to do ("ollama pull …", "start Ollama")
    - a smaller context by default, so small models don't silently lose their instructions
  - ✅ Claude, or any OpenAI-compatible server: OpenAI, Gemini, Groq, OpenRouter
  - ✅ per-organisation keys, encrypted at rest ("An organisation's own AI account")
- ✅ **AI panel:**
  - streamed answers, with context chips for the file, the selection, the last Run output and the file list
  - pasted images, kept per room
  - modes:
    - Assistant
    - Explain error
    - Tutor (hints, not answers)
    - Mock interviewer
    - Complexity (Big-O)
    - Screenshot to code
    - Edit
    - Agent
    - Room summary
- ✅ **Inline completions:** ghost text as you type (350 ms pause; typing on cancels the request; Tab accepts, Esc dismisses; on/off in the status bar, settings and palette, kept per browser), from `POST rooms/:id/ai/complete` (needs AI chat and file edit rights; fill-in-the-middle on Ollama models that can, else a prompt with a cursor marker; answers cleaned of fences and repeats; own limit, `AI_COMPLETE_RATE_LIMIT` a minute; usage counted). Tests: 36 Vitest, 8 node:test, API e2e 13/13 and browser e2e 14/14 on local Ollama.
- ✅ **AI edit:**
  - describe a change, review it side by side, accept it
  - it lands as one change everyone sees live
  - Undo reverses only the AI's change, even after others have edited
- ✅ **Explain this error:**
  - a failed Run shows **Explain error** and **Fix**
  - either one opens the AI with the question already asked
- ✅ **AI diagram:** a Mermaid diagram drawn from code or a description (`components/room/ai-diagram`, `apps/web/test/ai-diagram.e2e.mjs`).

**AI coding agent:**
- ✅ It plans, then proposes steps: read, edit or create files, Run a file, run its tests. Each step waits for **approve** or **skip**, and edits show a review first.
- ✅ **Working by itself** (2026-12-27): "Without asking" over the message box says what it may do: nothing, read and run files, or change files too. Each tab starts at nothing.
  - **What:** it takes its steps in order, sends what happened back, and goes on until it's done, so a program that fails is fixed and run again. The bar over the message box says what it's doing, with **Stop** (which also ends a program it started), **Carry on** and **Undo all**. A change it made can be looked at afterwards, beside what was there. Behind another panel it carries on, and says when it's done or needs someone.
  - **What always asks**, with the reason on the step: secrets by their name; `room.json`, automations and GitHub's workflows; a file someone else has open, by name; a change that takes out more than half of a file, or that says "the rest stays the same" instead of writing it.
  - **An older version is never written over a newer one:** the AI sends whole files, so its change only goes in if the file is still as the AI last saw it. If someone typed meanwhile, the AI gets the file as it is now and tries again.
  - **When it stops:** the same error three times running, or 12 answers with nobody having a hand in it. A run that never ends is stopped after two minutes, and what it printed goes back.
  - **What one task may use** (2027-01-01): "Stop to ask after" 50k, 200k (the usual), 1M tokens or no limit, kept in the person's browser for every room. The task's answers are added up and shown in the bar. At the limit it does the steps of the answer it has, which cost no tokens, then asks the AI for nothing more until **Carry on**, which starts the count again. An answer already being written isn't cut off, so a task can go a little over. A step somebody decided themselves always goes on, as with the other limits. Tests: `agent-auto.test.ts`, and `apps/web/test/ai-agent.e2e.mjs` (44 checks).
  - **What it's working on stays in front of it:** the files it read or changed go with each message (they went only once before, so it forgot them). One with secrets goes only once.
  - **Organisations:** a new rule, "The AI changing files without asking" (`aiEdits`).
  - **Fixed on the way:** opening Chat while the AI was answering cut the answer off, and closing its panel lost the question too.
  - **Where:** `tools/ai/agent-auto.ts` (every decision, no React), `use-agent.ts` (carries them out), `agent-bar.tsx`, `agent-steps.tsx`, `agent-runner.ts`; `AGENT_LEVELS` in `packages/contracts/src/ai.ts`; the agent's instructions for each level in `apps/api/src/ai/prompts.ts`.
  - **Tests:** `agent-auto.test.ts` (14), `prompts.test.ts`, and `apps/web/test/ai-agent.e2e.mjs` (39/39; two people, real files and runs, the model stood in for). It hasn't been tried with a real model yet.
  - **The others see it at work** (2026-12-29): a spark on that person's picture in the title bar, and a line under their name in People, while the agent works by itself. It's a field of the live presence (`agent`), as being in the call is, so nothing is stored, and it goes when the agent stops, waits or finishes.
- ⬜ Agent-written code is shown in its own typeface (Monaspace Krypton).

**Also:**
- ✅ Room summary, as an AI mode, and posting it to the chat.
- ✅ **AI diagram** (2026-12-26): "Draw a diagram with the AI" in the palette and the editor's right-click menu.
  - **What:** a flowchart, sequence, class, state or entity diagram, from the open file, what's selected, or a description. It's previewed before anything is saved, a diagram Mermaid can't read goes back to the model once with the mistake, and saving makes a `.mmd` file that opens with its preview.
  - **Where:** `apps/web/components/room/ai-diagram/` (the dialog, asking, reading the answer), mode `diagram` in `apps/api/src/ai/prompts.ts`.
  - **Tests:** `apps/web/test/ai-diagram.e2e.mjs` 16/16, `answer.test.ts` 7/7, and the prompts' unit tests.
- ✅ **How a project starts, from the AI** (2026-12-26): "Work it out with the AI" in the Dev server tab, for what `detect-app.ts` doesn't know.
  - **What:** the AI reads the README, manifests and task files (six at most, and the names of the rest; never what's in `.env` files, keys or credentials) and answers with the start and install commands, port, conda-forge tools and databases. The answer only fills in the form: nothing is saved or run until someone presses Save. Each setting is kept only if `room.json` could hold it, and a command with a second, hidden line is dropped.
  - **The Dev server tab** now shows for anyone who may set it up. It used to wait for a `room.json`, so an imported project never offered the form.
  - **Where:** `apps/web/components/room/setup/ai-setup.ts` and `dev-setup.tsx`, `tools/ai/ask-once.ts` (shared with the diagrams), mode `setup` in `apps/api/src/ai/prompts.ts`.
  - **Tests:** `apps/web/test/ai-setup.e2e.mjs` 17/17, `ai-setup.test.ts` 3/3, and the prompts' unit tests.
- ✅ **A terminal command in your own words** (2026-12-26): Ctrl+I in a terminal, or its spark button.
  - **What:** say what you want ("find the ten largest files"), and the AI suggests one command and says what it does. You can change it, run it, or only put it in the terminal. Nothing runs by itself. It's sent the names of the room's files, and the end of the terminal only when you tick that, without what looks like a secret.
  - **Warnings are ours, not only the model's** (`riskOf`): deleting, throwing away or rewriting git's work, piping a download into a shell, changing a database, stopping programs, sending things out, writing over a file. With one showing, Enter only puts the command in the terminal; running it takes its own button. They're a help, not a guard: no list has every way to do harm.
  - An answer with a second line, a control character or an invisible one is refused, as it could run or read as something else.
  - In your own terminals only, not the shared Dev server and Task ones. Interview candidates get it only where the interviewer allows the AI.
  - **Where:** `apps/web/components/room/terminal/` (`ask-command.ts` the rules, `ask-command-box.tsx`), mode `command` in `apps/api/src/ai/prompts.ts`.
  - **Tests:** `apps/web/test/ask-command.e2e.mjs` 16/16 (a real terminal, the model stood in for), `ask-command.test.ts` 6/6, and the prompts' unit tests. Not tried with a real model yet.
- 🟡 Usage:
  - ✅ token counts and a per-person limit (`AI_RATE_LIMIT` per 10 minutes, shared through Valkey)
  - ✅ a monthly budget per organisation (under Enterprise, Usage)

## 5. Collaboration tools ✅

- ✅ **Whiteboard:** the **Whiteboard** tool. It is built on the same canvas engine as Design, not Excalidraw, so there is no licence and it shares one codebase.
  - sticky notes, pen, shapes, arrows, text and images, live for everyone
  - several whiteboards per room
  - **eraser** (E): drag across shapes and strokes; they fade, then go when you let go, and one undo brings them back
  - double-click empty space to type text
  - **export dialog**, like draw.io:
    - file name, format (PNG, JPEG, SVG, PDF), selection or everything
    - size, border, background (transparent, canvas or white), the grid
    - for PDF: fit to the drawing, or A4 or Letter in portrait or landscape
  - browser test 12/12, with Design
- ✅ **Flowchart:** Mermaid source edited together, with a live render:
  - A room file named `*.mmd` or `*.mermaid` gets Mermaid colouring and a preview, beside the code (Ctrl+K V) or on its own (Ctrl+Shift+V). The preview redraws as anyone types.
  - A mistake names its line ("Show in the code" jumps there), and the last good drawing stays up until it's fixed.
  - It uses `mermaid` 11.17.2 in the web package.
  - Files: `editor/mermaid-preview.tsx`, `mermaid-language.ts` and `preview-kind.ts`, and the `mmd` and `mermaid` languages in workspace-model.
  - Tests:
    - unit `preview-kind.test.ts` 6/6;
    - browser `mermaid.e2e.mjs` 12/12 (two people, a live update, a mistake, the full preview).
  - **Diagrams inside Markdown** (checked 2026-11-19): a ` ```mermaid ` block in any Markdown the app shows (a README's preview, interview questions) is drawn in place, in quotes and lists too; other code stays code.
    - **Mistakes:** a block that doesn't parse shows its code with the line marked and the mistake in words ("Line 2: Mermaid expected a closing bracket…"), counted in the block as it reads; while someone types, the last good drawing stays, faded.
    - **Many at once:** each block has its own id and draws when it comes near the screen, so a long README opens quickly; the same diagram twice draws twice. Drawings follow light and dark, a wide one scrolls inside its own box, and each has Copy code and Download SVG (not in an interview question's compact view).
    - **Safety:** a README can come from a stranger's repository. Mermaid runs at its strict level with no HTML labels, its own directives can't turn those back on (`secure`), anything that looks like HTML is refused before Mermaid sees it, and the drawing is shown as an image, where no script can run. Tried with `click A call alert(1)` and an `<img onerror>` label, raw and encoded.
    - **One renderer:** the `.mmd` preview and Markdown share it (`mermaid-renderer.ts`, `use-mermaid-drawing.ts`, `mermaid-problem.ts`). Drawings are made one at a time, as Mermaid's settings are shared: a very slow diagram still holds up the next.
    - **Where:** `editor/markdown-preview.tsx` (`MarkdownPre`), `markdown-mermaid.tsx`, `markdown-mermaid-utils.ts` (the remark plugin marking the blocks), and the shared files above; `mermaid-preview.tsx` now uses them.
    - **Tests:** unit `markdown-mermaid-utils.test.ts`, `mermaid-problem.test.ts` and `preview-kind.test.ts` (26/26), browser `markdown-mermaid.e2e.mjs` (29/29: diagrams, mistakes, the theme, drawing near the screen, the script attempts, a block too big) and `mermaid.e2e.mjs` (13/13).
    - **Checked:** the diff read against the brief, its tests run again, the web typecheck (clean for its files), accessibility (166/166), and a README with two diagrams, a broken one and JavaScript looked at in a browser, light and dark: nothing to fix.
- ✅ **Notes:** shared notes, private notes, and a shared focus timer, in a Notes side panel (`tools/notes`) beside Chat and AI. The Docs tool keeps the pages that last; this is the scratchpad.
  - Room notes are rich text edited together, with carets. They live in `room:ID:notes`, which anyone who can chat may write, viewers included.
  - My notes are in `room:ID:mine:<your id>`, which collab opens for no one else. The AI's room activity leaves them out.
  - The focus timer (`focus-timer.ts`) is shared: a focus stretch (15, 25, 45 or 50 minutes), then a break (5, 10 or 15), and around again. Anyone who can chat can start, pause, skip or reset it, and everyone sees who started it. When a stretch ends, the first browser to notice moves it on, only once, and everyone gets a message.

  Tests: timer 5/5, collab `notes-access.e2e.mjs` 4/4 (someone else's private notes are refused), browser `notes.e2e.mjs` 10/10 (two people).
- ✅ **Video and voice:** LiveKit (SFU with TURN), a dock and picture-in-picture, screen share.
  - ✅ **Calls in development** (`components/room/call/`, `apps/api/src/calls/`).
    - **Server:** the dev stack runs LiveKit 1.13.11 (`infra/livekit/livekit.dev.yaml`). Signalling goes through Caddy at `/livekit`; media goes straight to one muxed UDP port (7882), with TCP 7881 as a fallback.
    - **Tokens:** `POST /api/rooms/:id/call` signs a 6-hour LiveKit token for anyone who can chat in the room. It's an HS256 JWT made with Node's crypto, no LiveKit server package; LiveKit validates it and rejects a forged one. In development it falls back to the dev key; production needs `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`.
    - **In the room:** the title bar's Call button says how many are in the call ("Join call (2)", from presence). The dock shows a tile per person (their camera, or their initial, with a ring while they speak) and a shared screen large. It has microphone, camera, screen and Leave, and any video can go picture-in-picture. Leaving the room leaves the call.

    Tests: unit 3/3 (the token), browser `call.e2e.mjs` 10/10 (two people with the browser's fake camera and microphone; video really flows).
  - ✅ **Production**. LiveKit 1.13.11 runs in production Compose and in the Helm chart, with its built-in TURN on UDP 3478.
    - **Compose:**
      - `infra/livekit/livekit.yaml` holds no keys; `LIVEKIT_KEYS` comes from `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`, which Compose now requires.
      - Caddy routes `/livekit` to LiveKit, and the host publishes TCP 7881 and UDP 7882 and 3478.
    - **Helm:**
      - `templates/livekit.yaml` makes a ConfigMap, a Deployment, a private Service for signalling, and a media Service (`LoadBalancer` or `NodePort`; ports that don't match stop the install with a message).
      - The keys are made once and kept across upgrades, and the edge routes `/livekit` only when calls are on.
    - **Docs:** `docs/deploy.md` "Calls (video and voice)" covers the ports to open and the check (`/livekit/` answers `OK`). The chart README covers the media Service, and how to rotate keys.
    - **Checked here:**
      - `docker compose config` renders;
      - `caddy validate` passes;
      - `helm lint` passes, and `helm template` renders 28 resources;
      - every chart guard fails as it should;
      - LiveKit starts with the production config (TURN up on 3478, `/` answers `OK`).
    - **Not checked here:** a real call through a server or the Kubernetes demo (the demo isn't installed now).
  - ✅ **TURN over TLS** on port 443, for networks that only allow HTTPS (UDP TURN and TCP 7881 don't get through those).
    - **How:** Caddy, with the pinned layer-4 module (`infra/docker/caddy.Dockerfile`), routes by the name asked for on 443. `turn.<DOMAIN>` is decrypted and passed to LiveKit's TURN with PROXY protocol, and everything else goes to the site as before. LiveKit trusts PROXY headers only from Caddy's fixed address on a private network. On Kubernetes it's a separate LoadBalancer on 443, and Helm refuses settings that couldn't work.
    - **Development:** TURN over UDP on `127.0.0.1:3478`, and `?callRelay=1` on a room's address forces relaying, which production builds ignore.
    - **Checked in a throwaway copy of production's edge** (the real Caddy image, Caddyfile and LiveKit config, with a stand-in site): TURN and the website answer on one TLS port; TURN sees the client's address, not Caddy's; LiveKit offers `turns:<domain>:443?transport=tcp` beside its UDP TURN; those credentials get a relay allocated over TLS; another name doesn't reach TURN.
    - **Tests:** `apps/web/test/call-relay.e2e.mjs` (8: media flows with only relay candidates selected, and without TURN it can't connect), `call-screen-share.e2e.mjs` (7), `call.e2e.mjs` (11). `docker compose config` and `helm lint` pass, and Helm's guards refuse bad settings.
    - **Not tried:** a public certificate, from a network that only allows HTTPS. That needs a real server (in `docs/pending.md`).
- ✅ **GitHub:** import a repository, commit, push and open pull requests (done in section 14 E, through the GitHub API).
- ✅ **Files:** uploads (images and binaries in S3), zip import and export.
  - ✅ **Text files in and out** (`components/room/files-transfer.ts`, `lib/zip.ts`), from the Files view's menu (…).
    - **Upload files, Upload a folder (keeping its paths), and Import a zip.** Dropping files or a zip from your computer works too, onto the list or onto a folder.
    - **The zip reader needs no package:** it inflates with the browser's `DecompressionStream`, refuses paths that leave the folder, and stops at 5,000 entries or 100 MB unpacked whatever the headers claim.
    - **What an import takes:** a zip whose files sit in one top folder (as GitHub's do) loses it. Binaries, files over 1 MB, and `.git` and `node_modules` are skipped, and the message says which and why.
    - **Undo:** a History checkpoint of the files as they were comes first (kind `import`, "Before importing …"), so an import can be undone.
    - **Download as zip** gives anyone who can see the room its code.

    Tests: unit 10/10 (`lib/zip.test.ts`, `files-transfer.test.ts`), browser `files.e2e.mjs` 8/8.
  - ✅ **Binary files** (images, PDFs, fonts, audio, video, data files), kept in the S3-compatible object store (SeaweedFS in dev). See ADR 0009.
    - **In the file tree:** a binary file is an ordinary file with a `blob` (SHA-256, size, type) and no text. Rename, move, delete and History work as for any file.
    - **Storage:** the bytes are at `rooms/<room>/<sha256>`, so reading one needs only permission to see that room. Fork copies them on the server.
    - **Coming in:**
      - Upload files, Upload a folder, Import a zip and drops take them, up to 20 MB each.
      - Text over 1 MB and anything not UTF-8 become binary files.
      - So do known binary types (PNG, PDF, fonts, zips, office files…) whatever their bytes; SVG stays editable text.
    - **In the editor:**
      - an image fits or shows at actual size, with its pixel size;
      - a PDF opens in the browser's viewer;
      - a font shows a sample you can type, at five sizes;
      - audio and video play, and can seek, since the API serves byte ranges;
      - anything else gets a hex view of its first 512 bytes.
      - Download is always there, and Replace for editors; a replace is live for everyone.
    - **Download as zip** includes binary files.
    - **API** (`apps/api/src/blobs`):
      - Routes: `POST /rooms/:id/blobs` (raw bytes, hashed as they arrive), `GET /rooms/:id/blobs/:sha256` and `POST /rooms/:id/blobs/copy`.
      - Downloads are never served as a page: only types the editor shows keep their type, with `nosniff` and a sandbox CSP. They're cached for good, and serve 304s and ranges.
    - **Sandbox:**
      - the runner writes binary files into the sandbox;
      - a binary a program makes, up to 5 MB, comes back as a binary file, with its bytes stored;
      - text written over a binary turns it back into text;
      - bigger binaries stay in the sandbox.
      - The agent is in both sandbox images, so `pnpm sandbox:build` and `sandbox:build:full`.
    - **The S3 client** is `@codechatter/auth/s3`: Signature V4 with Node's crypto, no SDK. It's checked against AWS's published examples and against SeaweedFS, which refuses a wrong signature.
    - **Production:** the `S3_*` settings for the API and the runner, in Compose; `docs/deploy.md` "Binary files". Without them binary files are off, and uploads say so.
    - **Tests:**
      - unit: S3 signing 5/5, workspace-model 34/34, contracts blobs 4/4, API headers and ranges 5/5, web `room-files` and `files-transfer` 11/11;
      - API `blobs.e2e.mjs` 23/23: headers, 304, ranges, 413, no access from other rooms or outsiders, copy;
      - runner `blobs.e2e.mjs` 7/7: bytes in byte for byte, replaced bytes, a program's binary back with its bytes stored, text over a binary, 6 MB staying in the sandbox;
      - browser `binary-files.e2e.mjs` 11/11 (two people);
      - `files` 8/8, `history` 14/14, `public-rooms` 10/10 and `editor` 16/16 still pass.
    - ✅ (2026-11-05) **Deleting a room deletes its stored files** (`rooms/<code>/`), and the API's janitor removes those of rooms that are gone every six hours (re-checking the database first, so a room made meanwhile keeps its files). The S3 client lists and deletes by prefix. API test 24/24 checks it.
    - ✅ (2026-11-05) **The Helm chart's `objectStore` settings** (endpoint, region, bucket; keys in the Secret) reach the API and the runner; a missing key stops the install with a message.
    - ⬜ **Next:**
      - collect objects no file or checkpoint uses any more, inside a live room;
      - binary files in GitHub import and commits;
      - a streaming download instead of buffering up to 20 MB.
- ✅ **Notifications:** inbox with unread counts and an email digest, plus an activity feed per room (`apps/api/src/notifications`).
  - **What notifies you:** being @mentioned by name in a room's chat ("@Ana", any case, names with spaces too). A reply on a code comment thread you're in, or a new comment that mentions you, with the file and line; your browser names who to tell, and the API only tells people in the room, with a rate limit. Someone joining a room you own, or asking to.
    - A message in the chat from an automation or from someone's own agent (over MCP, `cc` or the REST API) tells whoever it names, too (2026-12-29): "An automation mentioned you in …", or "CI, for Ben, mentioned you in …". A room's automations can send 30 of those an hour; the rest are only in the chat.
  - **Delivery:** notifications go live to your own Socket.IO channel, wherever you're signed in, with a short message. The bell (room title bar and the app sidebar) counts the unread ones, lists them, and marks them read when opened or all at once.
  - **Email digest:** whatever stays unread for an hour is emailed, at most once a day, and each notification only once. It can be turned off from the bell. Addresses that can't exist (test accounts) only go to a local mail catcher. The timings can be changed in env (`NOTIFICATION_DIGEST_*`, for tests). Migration `0006` adds `notifications.emailed_at` and `user_settings.email_digest`.
  - **Activity** (a side tool) shows the last week: who edited what, by the hour (never anyone's private notes), commits, pull requests and publishing, saved and named checkpoints, who joined, and the repository's activity.
  - A new route, `GET /rooms/:id/members`, lists the room's people (used for @mentions in comments).

  Tests: unit 3/3 (mentions and wording), API `notifications.e2e.mjs` 13/13 (its own API on :4012, digest checked in Mailpit), browser `notifications.e2e.mjs` 10/10 (two people).
- ✅ **Public rooms:** explore page, open read-only, fork into your own room.
  - **Visibility:** people who manage a room switch it between private and public from the lock or globe beside its code in the title bar (`PATCH /api/rooms/:id`, which can also change the name, description and join policy; audited as `room.update`).
  - **Explore** (`/explore`, `GET /api/rooms/explore?q=`) lists public rooms, most recently active first, searchable by name or description, with owner, members, and what each was forked from. Anyone signed in opens one read-only.
  - **Fork** (title bar, for anyone who can see the room) makes a new private room of yours (`POST /api/rooms/:id/fork`). Your browser copies the code in as the files are now; docs, designs and chat stay in the original. The fork shows "forked from …" with a link.

  Tests: browser `public-rooms.e2e.mjs` 10/10 (two people).

## 6. Pro editing 🟡

- ✅ **Language servers in the sandbox:** Python (Pyright), Go, C/C++ (clangd), Rust. TypeScript runs in the browser. (Section 14 A.)
- ✅ **Time travel:** checkpoints of the room's files in the `checkpoints` table, taken by collab from the live document (`apps/collab/src/extensions/checkpoints.ts`). They are made:
  - automatically every 10 minutes while the files change, and when a room first loads;
  - when someone saves one (by name or not);
  - before a restore, and before every AI edit (agent steps, Replace file, and applying a proposed change).

  A browser asks for one over its own connection (a Hocuspocus stateless message), so the checkpoint includes that browser's latest edits. Only people who can edit may ask, and everyone in the room hears when the list changes. Nothing is stored twice: an unchanged state returns the newest checkpoint. Old unnamed automatic ones are let go after 100 (50 for before-restore and before-AI ones); saved and named ones are kept.

  The History view (activity bar, or the palette) has a slider from the oldest checkpoint to now and the files that differ from now. Each file opens as a diff (a shared `TextDiffView`, which source control now uses too). You can restore one file or all of them; a "Before restoring" checkpoint is saved first. You can also name or delete a checkpoint. The API (`/api/rooms/:id/checkpoints`) lists them, serves one's Yjs state for the browser to read, and handles naming and deleting.

  Tests: unit 5/5 (`checkpoint-rules.test.ts`), collab `checkpoints.e2e.mjs` 10/10, browser `history.e2e.mjs` 14/14 (two people), and `source-control.e2e.mjs` still 19/19.
- ✅ **Inline comment threads** on code, anchored so they survive edits. The threads are in a document of their own, `room:ID:comments`; collab lets anyone who can chat in the room write it, so viewers and runners can comment as well. The model is `packages/workspace-model/src/comments.ts`.

  Each thread anchors to its code with Yjs relative positions into the files document. It moves with its code as people edit around it, says when that code has changed since the comment, and falls back to its line when the code is gone.

  In the editor:
  - Select code, then press Ctrl+Alt+M (a key in the shortcuts registry), right-click and choose Add a comment, or use the palette.
  - The code is tinted, with a mark beside the line numbers that folds and unfolds the line's threads.
  - Each open thread shows under its line. A view zone makes room, and the card sits over the editor, so typing in it never reaches the code. Ctrl+Enter sends a reply instead of running the file.
  - You can reply, resolve and reopen; a reply reopens a resolved thread. You can edit and delete only your own messages, and deleting the last one takes the thread with it.

  The Comments view (activity bar, with a count of open threads) lists every thread by file, open or resolved, and opens a thread at its code. Threads on deleted files are listed under Deleted files, where they can be removed.

  Tests: model 7/7 (27/27 in the package), browser `code-comments.e2e.mjs` 19/19 (two people).
- ✅ **Search and replace** across the workspace. (Section 14 A.)
- ✅ **Split and diff editors**, up to a grid of four. (Section 14 A.)
- ✅ **Follow and Present mode:** see what a teammate sees (`editor/present.ts`).
  - Following someone now keeps their scroll as well as their file. Each person's active editor publishes its first visible line as a Yjs relative position, so it holds while others edit above.
  - Present (title bar or palette) puts a start time in your presence, and everyone else in the room follows you at once.
  - The presenter's banner says who follows. A follower's banner offers Stop following; the same presentation then doesn't pull them back, and Follow rejoins.
  - When the presentation ends, followers stop following. If two people present, the newest presentation wins.

  Tests: browser `present.e2e.mjs` 13/13 (two people); `editor` 16/16 and `room-people` 7/7 still pass.
- ✅ **Command palette and shortcuts:** one key registry (`editor/keybindings.ts`: every command's VS Code default and where it works) and one listener (`editor/shortcuts.ts`) for the editor's, the room's and the debugger's keys, which were three handlers before. Any command in the palette can be given keys, and so can Monaco's own editing commands. The shortcuts sheet (Ctrl+K Ctrl+S, the palette, or Settings) is searchable by name or key. You can add a key or a two-key chord, take one away, or reset one command or all. A key that another command had moves to the new one, with a note. Plain keys are refused, since they're for typing. Your keys are editor settings, so they follow your account. The palette and the title bar show your keys. Chords are registered in every code editor and notebook cell as well, because Monaco owns chords in there. Tests: unit 12/12, browser `shortcuts.e2e.mjs` 15/15; `editor`, `search`, `problems` and `debugger` still pass.
- ✅ **Source Control panel:** branch, diff, commit and push through the GitHub API (section 14 E), and (2026-11-05) **real git in the sandbox**.
  - **What it is:** the Source Control view's **Git in the sandbox** section. It's open in a room that isn't on GitHub, and folded below GitHub's section in one that is.
    - It works on a real repository at the room's top folder, kept in the sandbox's volume (`.git` never syncs into the room), and since 2026-12-28 on **repositories in its folders** too.
    - Things git changes in the files, such as switching branch or discarding, reach everyone through the sandbox's file sync. Git used in a terminal shows up in the panel too.
  - **What you can do:**
    - Initialise a repository (`main`); its `.git/info/exclude` leaves out what the sync keeps in the sandbox (`node_modules`, `.venv`, build output).
    - See Staged and Changes, with each file's letter. Stage, unstage and discard (a dialog first), one file or all.
    - Commit, as the signed-in person: the API adds the author, and the browser can't. With nothing staged, it's **Commit all**.
    - Open any file against the last commit, in the editor area. Switch branch, or make one from here. See the History (the last 15 commits).
    - Choose which **Repository** the panel shows, when the room has more than one: up to 20, at most three folders down, not in `node_modules` and the like, and not through links. The choice is kept for the room on that device. **New repository in a folder** makes one.
    - **Commit all** in the outer repository leaves out the repositories inside it, so their files aren't committed twice.
  - **Safety:**
    - Only these operations exist (`packages/contracts/src/git.ts`), each a fixed argument list.
    - They run inside the jail like a Run, with no shell, hooks and fsmonitor off, literal pathspecs, and paths checked to stay in the room.
    - A repository's folder is checked in the sandbox to be the very folder it names, so a link can't lead git elsewhere, and git doesn't look above it for another repository.
    - Every operation needs Run rights (a repository's config can run filters), and changes need edit rights too.
  - **Code:**
    - runner `git.ts` (porcelain v2 parsing) and `git-repositories.ts` (finding them), route `POST /rooms/:id/git`;
    - API `sandbox/git.controller.ts`;
    - web `source-control/sandbox-git-section.tsx`, `sandbox-git.ts`, `git-diff-view.tsx`.
  - **Status stays fresh:** it reloads whenever the section opens, at most 1.5 s after any change to the room's files, and every 20 s while shown.
  - **Fixed on the way:**
    - the panel didn't reload status when reopened within 2 s of the last answer, so a new file took 20 s to appear; it now asks on every open (88 ms in the test);
    - the branch picker was too wide and pushed the section sideways;
    - (2026-12-28) in Files, **New file** from a closed folder's menu showed nowhere to type the name. The folder now opens, and the closing menu no longer takes the focus from the name.
  - **Tests:**
    - unit: runner `git.test.ts` and `git-repositories.test.ts` 7 (one runs on Linux only), contracts `git.test.ts` 4/4;
    - runner `test/git.e2e.mjs` 32/32, in a disposable room: rights, init, stage, commit author, show, log, branches, a branch switch and a discard changing the room's files, repositories in folders, links and paths leading out, and the errors;
    - browser `sandbox-git.e2e.mjs` 18/18, with a second repository in a folder;
    - `source-control` 19/19 and `history` 14/14 still pass.
  - ⬜ **Next:**
    - push and pull to a remote (the sandbox has no network to GitHub; it could go through the API, as today's GitHub commits do);
    - merges and conflicts in the panel.
- ✅ **Secret scanning** before a push (`apps/api/src/github/secret-scan.ts`). A commit, a publish or a gist with a key or password in it is refused with each finding: the file and line, what kind (AWS, GitHub, GitLab, Slack, Stripe, Google, OpenAI, Anthropic, npm and SendGrid keys, private keys, a password in a database URL, a secret in an `.env` file, a hard-coded secret). The preview shows only the key's ends. Source control and the gist dialog list the findings, and each one opens its file at that line. "Commit anyway" (or Publish, or Make it) sends it, and the audit log records where and what kind, never the secret. Placeholders, names, words, documentation values (`EXAMPLE`, `abcdefg…`), local database URLs and a line marked `gitleaks:allow` are let through; the repository's 692 files and every template scan clean. Tests: unit 11/11, the API's source-control e2e 55/55 (refused commit and publish, a gist sent anyway), browser `secret-scan.e2e.mjs` 8/8.

## 7. Interview mode ✅

How it works and what it guarantees: `docs/interviews.md`.

- ✅ **Question bank:** starter files, visible and hidden tests, a rubric and a length, per organisation (`interview_questions`, `/interviews`, `components/interviews/question-form.tsx`). Removing one archives it; interviews keep their own snapshot.
- ✅ **Scheduling:** a private room with `kind: "interview"` and the creator as `interviewer`, seeded from the snapshot by collab (`persistence.ts`). The candidate's link is single-use, stored as a hash, can be replaced until used, and can be emailed (`interviewInvitationEmail`).
- ✅ **Joining:** with an account, or as a guest under the candidate's name (`DemoService.createGuestAccount`). They have no room membership until it starts, and wait on `/interview/<token>`, which shows nothing of the question.
- ✅ **Server-side timer and phases:** scheduled, live, finished or cancelled. `InterviewsService` closes interviews that run out, with conditional updates so several API instances are safe. Browsers count down from the server's `now`.
- ✅ **Rights really go:** the candidate becomes a viewer, collab closes the room's sockets (`extensions/revocation.ts`, over Valkey), and the sandbox restarts.
- ✅ **Tests panel:** the room's Interview panel (`tools/interview/`). Hidden tests run in a throwaway container with no network (`apps/runner/src/judge-box.ts`). Candidates see counts, and interviewers see every case (`interviews/views.ts`).
- ✅ **Private rubric and scorecard** (`scorecard-form.tsx`), behind `interview.rubric`.
- ✅ **Replay:** code, runs and chat on one line, rebuilt in the browser from `doc_updates` (`replay.ts`, `replay-view.tsx`).
- ✅ **Report:** Markdown to copy or download (`report.ts`).
  - **Printed, or saved as a PDF** (2027-01-01): **Print or save as PDF** lays the same report out on paper (`report-paper.tsx`, on the sheet of `components/print`). It has the candidate's own words in it, so nothing is loaded from an address in it, and no address can be pressed.
  - **Words as they were written** (2027-01-01): an answer such as `2*3*4`, `<b>` or `![x](https://…)` was read as Markdown by whatever opened the report: stars went missing, tags vanished, and a picture's address told its server that the report had been opened. Names, answers, and what the AI wrote are escaped now (`plain` in `report.ts`). The scorecard's own notes stay Markdown.
- ✅ **No AI for candidates:** refused by the API and hidden in the room. No forking interview rooms.
- ✅ **A reminder before an assessment closes** (checked 2026-11-18): candidates who haven't started get one email, at the later of 24 hours before it closes and halfway through its window (from when it was made, if it has no opening time), never in its last 15 minutes. It has the assessment's title, how long is left and the time in UTC, and its length, and points to the invitation they already have, which still works (and so does a device they've already claimed): no new link or token is sent.
  - **Once:** the existing interview timer (`ASSESSMENT_REMINDER_SWEEP_MS`, 10 seconds) looks; each reminder is claimed in Valkey (`SET NX`) and a lasting receipt is kept, so several API servers, restarts and a later closing time send no second one; Valkey losing its data allows at most one more. Eligibility is checked again just before sending, and the database read again, so someone who has just started gets none. A mail that fails isn't tried again: the interviewer sees it as not confirmed.
  - **The interviewer sees** for each candidate whether the reminder was sent, when, or why not (`interview-detail.tsx`).
  - **Receipts go with the interview** (2026-12-29): once an hour each API removes those of interviews that aren't in the database any more, as interviews go with their room, organisation or account inside the database. If the database can't be asked, they stay.
  - **Where:** `apps/api/src/interviews/assessment-reminders.ts` and `interviews.service.ts`, `apps/api/src/mail/mail.service.ts` (`sendAssessmentReminder`), `packages/emails/src/index.tsx` (`assessmentReminderEmail`), `packages/contracts/src/interviews.ts`, web `components/interviews/interview-detail.tsx`.
  - **Tests:** `assessment-reminders.test.ts` (29: the timing, its edges and exclusions, the claim, restarts, Valkey forgetting, a changed window, failures), `apps/api/test/assessment-reminders.e2e.mjs` (30: two APIs of its own with real sign-in and Mailpit, and a mail server that refuses one address: one try, the interviewer told, the other candidate's reminder sent; who gets one and who doesn't, the email's content, the original invitation still working, no duplicates from overlapping timers, restarts or a later deadline, cleanup). Run here: the API's 548 unit tests, the e2e 23/23, typechecks and lint; the code read through; the interviewer's line looked at in a browser in every state, light and dark. **Changed when checking it:** that line's wording, made short and plain ("Reminder mail failed 18 Nov 2026, 14:30 UTC" rather than "Reminder could not be confirmed sent; attempted…", which also pushed Delete onto a line of its own), with "yet" while the assessment is still to come.

Tests: `apps/api/src/interviews/views.test.ts` (6), `apps/web/components/interviews/{replay,report}.test.ts` (11), `apps/collab/src/extensions/revocation.test.ts` (2), `apps/runner/test/judge-isolated.e2e.mjs` (9), `apps/collab/test/interviews.e2e.mjs` (78, including the timer taking rights from an open editor), `apps/web/test/interviews.e2e.mjs` (32, the whole flow with a guest). All three end-to-end suites are in `scripts/e2e-ci.mjs`.

- ✅ **Interviews and assessments, as two modes** (2026-11-06, `docs/interviews.md`):
  - **An interview is live, on video.** It can start with no questions. The interviewer asks from the bank, at random, or writes one on the spot, and the candidate sees it at once (`InterviewsService.askQuestion`). Questions prepared beforehand stay hidden until asked, and so do their files. The AI is their call, with a switch in the panel (`setAi`), on the record along with each use. Answers appear live, and marks and the scorecard are in the panel.
  - **An assessment has nobody watching.** Many candidates pasted in (`parseCandidates`), a paper drawn for each from rules like "5 hard multiple choice tagged sql" (`paper.ts`), a window to start in, self-start (`startAssessment`), handing in, and **Missed** for anyone who didn't start in time.
  - **Question kinds:** coding, multiple choice marked by the server (`markChoices`), short answers, and system design in the room's Diagrams and Board, which a person marks. Bank questions have a difficulty, tags and marks, and can be imported in bulk from a pasted spreadsheet or JSON (`parseQuestionImport`), all or none.
  - **The paper** is a snapshot on the sitting (`interviews.paper`), so edits to the bank don't change it. One coding question scheduled the old way still works as it did: its 111 checks kept passing throughout.
  - **The record** (`interview_events`): the candidate's page reports leaving the tab or full screen and pasting (`integrity-guard.tsx`). The server notices what the page can't hide: two tabs or devices taking turns, a different network (a hash, not the address), the page going quiet, and big edits from the edit log. `integrityLevel` sums it up for a person to weigh. Candidates are told all this first.
  - **Protection you can turn on:** ask for full screen; block pasting from outside and copying the questions. Both are in the browser, and said to be.
  - **Results:** a table per batch with scores by kind, the record and verdicts, a CSV safe from formula injection, and **Compare their code** (`similarity.ts`, MOSS-style fingerprints of the code's shape, in the browser from the edit logs), which finds copies with every name changed and ignores starter code.
  - **Recording assessments** (`interview-recordings.service.ts`, `recorder.ts`, `recording-gate.tsx`, `recordings-view.tsx`, migration `0013`): webcam and whole screen, no sound, turned on per assessment. The candidate has to agree before it can start, and checks their camera before the clock runs. Half-minute clips that each play alone, stored under the room in the object store. Only interviewers and admins can watch, each time audited, and they're deleted after `INTERVIEW_RECORDING_RETENTION_DAYS`. Stopping the share holds the test back; clips not arriving is noticed by the server.
  - **The AI's review** (`ai-review.ts`, `interview-ai-review.service.ts`, `ai-review-card.tsx`, `contact-sheet.ts`, migration `0014`): asked for by a person, in the room or afterwards. It reads the record, how the code came about, runs, answers and files, and suggests what to check and questions only the author could answer. With the candidate told beforehand, it also looks at contact sheets of stills for another person, a phone or other apps. It's kept apart from marks and the record, never sees a name or email, can't be steered by what the candidate wrote, and isn't asked to detect AI-written code or judge faces, because neither can be done fairly.
  - **Fixed on the way:** the selected button in the scorecard went unreadable while the pointer was on it.
  - **Tests:** `apps/api/src/interviews/paper.test.ts`, `views.test.ts`, `packages/contracts/src/interviews.test.ts`, `components/interviews/similarity.test.ts`, `report.test.ts`; `apps/collab/test/interview-papers.e2e.mjs` (112), `apps/web/test/interview-modes.e2e.mjs` (63), `apps/collab/test/interview-recording.e2e.mjs` (48), `apps/web/test/interview-recording.e2e.mjs` (44) and `apps/api/test/interview-ai-review.e2e.mjs` (39), all in CI.

Found by those tests and fixed:

- Hocuspocus's `closeConnections` detaches the document but leaves the socket open, so a candidate's editor would have gone silently stale. Revocation closes the socket.
- A scorecard stayed on "Save" after saving, because `jsonb` returns keys in its own order. The form compares values.

- ✅ **A scorecard for each interviewer** (checked 2026-11-17). Each interviewer has their own, kept as a draft until they submit it; the last save no longer wins over someone else's.
  - **Blind until you've decided:** an interviewer sees their own always, and the others' (who, and when they submitted) only once they've submitted theirs; before that, only how many have. Organisation owners and admins who aren't interviewers on it see every submitted one and can't write one. The candidate never sees any (`views.ts`, `scorecardView`).
  - **Storage:** `interview_scorecards`, one row per interview and interviewer (unique on the pair, gone with the interview). Migration `0016` moved each old non-empty scorecard to a submitted row for the interview's creator, or its interviewer when there was no creator, and dropped the old column in the same migration.
  - **Pages:** the form says Draft or Submitted, saves drafts as before, and asks before submitting (`scorecard-form.tsx`); the others' appear read-only under yours (`scorecards-review.tsx`, `scorecards-panel.tsx`), on the interview's page and in the room's interview tool. The report and the batch results show each submitted scorecard, each criterion's average, the spread of recommendations, and who hasn't submitted (`report.ts`).
  - **Tests:** `views.test.ts` (who sees what, the candidate included) and `report.test.ts` (15: several scorecards, one, none); `apps/collab/test/interview-scorecards.e2e.mjs` (34 checks against the API: two drafts at the same moment both kept, blind before submitting, both seen after, an admin reading and refused writing, a candidate getting nothing, the old data's migration on throwaway rows); `apps/web/test/interview-scorecards.e2e.mjs` (20 checks: two people, a draft, submitting, the other's appearing, and the report). Checked: typecheck and lint clean, contracts' 243 tests and the API's 463 pass, and the interview tests from before still pass (78 and 112 in collab, 33 in the browser).

What's left is in `docs/pending.md` under step 11.

## 8. Teams and admin ✅

- ✅ **Managing a room's people** (`apps/api/src/rooms/room-people.service.ts`, `room-people.controller.ts`; web `components/room/people/`, `share-menu.tsx`):
  - **Approving:** a room set to ask first used to strand people, as nothing could approve them. The owner sees who's waiting on the title bar's avatars and in People, with their email (names can be anything), chooses a role, and approves or declines. The waiting page opens the room by itself.
  - **Roles and removing:** the owner can change a member's role or remove them, and members can leave. The owner can't be changed, and interview rooms stay out of it.
  - **Removed stays removed:** a new `removed` status (migration `0010`) means the link they were given doesn't let them back. So does declining. The owner can let them back, which makes them a stranger again.
  - **The invite link:** Share used to copy only the room code, so the link was lost once the new-room dialog closed. The token is now made from the server's secret (`RoomsService.inviteTokenOf`), so anyone who may invite can copy it again, and the database still holds only its hash. **Make a new link** kills the old one, and the owner can also choose who can join there.
  - **Rights changing reaches what's open:** `RoomsService.accessChanged(roomId, userId)` closes that person's editor sockets only (collab), rechecks their chat listening, closes their terminals, language servers, debugger and hot reload (`realtime/live-sockets.ts`), and takes them out of the call on the server (`calls/calls.service.ts`, LiveKit's API). Their shells are killed too (`terminals/close` on the runner). Browsers read their role again on reconnecting, so the page changes without a reload.
  - **Calls:** join tokens now last 10 minutes rather than 6 hours. LiveKit checks them only on connecting and refreshes them for people connected, so a removed person can't come back with an old one for long.
  - **Fixed on the way:** an invite link to a public room never made you a member; someone watching a debug session kept watching after a room went private.
  - **Left as it is:** a program someone started to outlive its terminal (`nohup`, a daemon) keeps going until the sandbox restarts, as everyone in a sandbox is the same user. The confirmation says so. Secrets they could read aren't changed, and in a public room someone removed can still look, like anyone.
  - **Tests:** `apps/collab/test/room-people.e2e.mjs` (62), `apps/web/test/room-members.e2e.mjs` (32, including the server ending the call while the page ignores losing access), `apps/api/src/realtime/live-sockets.test.ts` (5), `apps/collab/src/extensions/revocation.test.ts` (3). Both end-to-end suites are in CI.
- ✅ **What GitHub's first end-to-end run found** (2026-11-06), all fixed, and the runs after it were green:
  - **A cut-off copy of a large file:** if a program was still writing a binary file when the watcher looked, the room kept a piece under the limit, and no later version could replace it once the file passed 5 MB. Now the copy leaves the room (`sandbox/agent/src/workspace.ts`, `tooLarge`, with `workspace.test.ts`).
  - **CI's unit tests:** a test still expected candidates to get AI help. Also, this Vitest no longer skips `dist/`, so the API's tests ran twice locally (`apps/api/vitest.config.ts`).
  - **The PDF viewer's frame:** already fixed when the run started.

- ✅ **Organisations** (checked 2026-11-06): making a team (`/orgs/new`), the members page (`/settings/members`: roles, removing, leaving, inviting up to 20 at once, pending invitations with Copy link) and the invitation page (`/invite/<id>`, under `(auth)` so signed-out visitors can reach it). In `apps/web/components/settings/members/`, with the server's rules in `packages/auth/src/index.ts`: organisation hooks, and an adapter that locks the organisation's row so two owners can't demote each other at once.
  - Checking it found one bug, fixed: someone removed from a team, or whose team was deleted, kept it as their session's active organisation, so New room and Interviews refused them. `/api/me`, `RoomsService.create` and `InterviewsService.orgOf` now fall back to their personal workspace.
  - Tests: `apps/web/test/org-members.e2e.mjs` (51, the pages) and `org-rules.e2e.mjs` (74, the same rules tried directly against the API, on its own API with mail going to Mailpit), both in CI. An owner invitation accepted after its inviter was demoted is refused by `beforeAcceptInvitation`, read but not run: it needs a third account.
  - roles: owner, admin, member, guest
  - invitations, and joining with an address at the organisation's domain
  - organisation templates and policies
- ✅ **Room roles:** owner, editor, runner, viewer, interviewer, candidate. One permission matrix drives all of them, and interview mode (§7) gives the last two their use.
- ✅ **Accessibility** (2026-11-07): `apps/web/test/a11y.e2e.mjs` runs axe's WCAG 2.2 AA rules on 93 screens: every kind of page, each room panel, tool and tab, in light and dark, and the main ones on a phone. It's in CI. Monaco, xterm and draw.io are other people's, so what's inside them is left out. No violations (97 of 97 checks, with three by keyboard).
  - **Two small buttons** (2027-01-01): in the Flow tool and Automations, the checker counted a step cut off by the chart's edge as lying over the buttons of the panel beside it. Nothing covered them for a person, but the order was wrong: the chart (`components/flowchart/flowchart.tsx`) now keeps its steps' layers inside itself, and the panel comes after it. 206 of 206 checks in light and dark.
  - **Open files:** only the active tab could take focus, and nothing moved it, so a keyboard couldn't reach the others. Arrow keys, Home and End now move between them, and Delete closes one. The tab's close control is for the mouse alone, because a tab can't hold another control. So are terminals' tabs.
  - **The bottom panel:** closed, it has no height but stays running, and keyboards and screen readers could land on what couldn't be seen. It's hidden while closed.
  - **Targets:** file tree rows and the like went from 22px to 24px (`--row-h`), and small buttons to 24px.
  - **Orange text:** `--brand` is 3:1 on white, too pale for small text. `text-brand-text` is the same orange, darker in the light theme. Icons keep the bright one.
  - **Smaller:** "No files yet" and the like moved outside the tree, the New terminal button outside the tab list, and text-only scrolling areas take focus.
- ✅ **A friendlier look** (2026-12-26). The direction, and why, is `docs/adr/0006-design-direction.md`: true greys and one orange as before, and colour where it means something.
  - **Surfaces in layers:** what you work on is the brightest, and what frames it steps back (`--background`, `--panel`, `--chrome`; cards on `--page`). The dark theme was one flat black.
  - **Eight tones** (`--tone-*`) tell kinds of thing apart: apps by their group, settings by their section. Orange still means one thing: act here, or this is the one you're on (`--selected`).
  - **Shared pieces** in `components/ui`: `icon-tile`, `empty-state` (what this is, and what to do about it), `banner` and `stat`. Every status has a soft fill, a text colour that reads on it, and an icon or words.
  - **Pages:** a header with one main action, over cards. Settings' pages are in the sidebar, so each is one click from the others.
  - **In a room:** a "New to rooms?" card and a short guide (`room-welcome.tsx`; "Show me around the room" in the palette brings it back; put away once, it's away on every device, since it's kept with the account: `user_settings.room_welcome_done`, migration 0039, 2026-12-29), a "No file open" screen that offers to find or make one, and the side panel's tabs in `side-tabs.tsx`. Each app's own page has its icon in its group's colour, as in the bar (`tools/tool-mark.tsx`, 2026-12-29).
  - **On a phone** one thing shows at a time: the files or the side panel goes over the editor, and opening a file puts it away (`lib/use-phone.ts`). The title bar is two rows with every action, and rows are finger-sized.
  - **The code editor** follows the same surfaces, and code is in colour (see "Editor themes").
  - **The audit log's actions** are all in plain words; `components/settings/audit-actions.test.ts` fails when the API records one with no name.
  - **Fixed on the way:** Preferences loaded the whole code editor only to list its themes, and failed on the server (`window is not defined`). The list is `editor/themes.ts` now, and what needs the editor is `editor/theme-id.ts`.
  - **Tests:** every browser suite that can run here, after the change: 103 of them (accessibility 174/174, on every kind of screen in light, dark and phone), and the web's unit tests, 700/700. New: `apps/web/test/room-welcome.e2e.mjs` 13/13 (the guide, and the phone's one thing at a time)
- ✅ **Lighthouse on the marketing page** (2026-11-07), on the production image without a CDN. Performance, accessibility, best practices and SEO:
  - phone, really throttled (`--throttling-method=devtools`): 92, 100, 100, 100; desktop, simulated: 98, 100, 100, 100. Lighthouse's simulated phone run says 86 for performance: it charges all the page's JavaScript to the largest text, though that text is painted first.
  - How: the headline was typed by a script, so the largest text wasn't painted until it finished (5.3 s). On a phone, CSS now shows it from the first paint, with no typing; a desktop still types it. Only Mona Sans is preloaded, and its italic file is gone (100 KB, for the browser's slant). A heading level that was skipped is back.
- ✅ **Nightly backups** (checked 2026-11-07): `infra/backup/`, a `backup` service in `infra/compose.yaml`, a CronJob in the Helm chart, and `docs/deploy.md`, "Backups". A checked `pg_dump` every night at 03:00 in `BACKUP_TZ`, with a checksum, optionally to S3 and verified there; 7 daily, 4 weekly and 6 monthly kept; `restore` into a new database by default; `last-success` and `last-failure` for alerts.
  - Tests: `infra/backup/test-backup.sh` (Docker only, cleans up after itself). Checked by hand on real data: a copy of the dev database (46 MB, 28 tables, 15 migrations) restored into a throwaway Postgres, every table's rows matching but for a session written during it. The scheduler runs once after 03:00, not again after a restart, and carries on when the database is down, recording why. No password in logs, arguments or the volume.
- ✅ **Settings pages** (checked 2026-11-06): `/settings/account` has profile, password, two-factor sign-in (a secret and link to set up, on only once a code checks out, backup codes shown once) and where you're signed in, with Sign out for each device. `/two-factor` takes a backup code. In `apps/web/components/settings/account/`.
- ✅ **A two-factor code works once** (checked 2026-11-17). Better Auth accepted the same authenticator code again for as long as it was valid (up to 90 seconds: its 30-second period, and one either side), so someone who saw it, with the password, could sign in too. Now an accepted code is refused a second time for that person, from any browser or sign-in attempt, with "That code has just been used. Wait for the next one."; another person's identical code is unaffected.
  - **How:** `packages/auth/src/totp-replay.ts`, hooked before and after Better Auth's `/two-factor/verify-totp`. Before the plugin checks the code, it's claimed in Valkey with one atomic `SET NX PX` for the whole time it could be valid (the plugin's own period, times three), so two requests with the same code at the same moment can't both get in, which checking first and writing after would allow. If the plugin then refuses it as wrong, the claim is undone, and only by the request that made it (compare and delete), so a wrong code never uses up the right one. The person is found the way the plugin finds them (the session, or the signed sign-in challenge), never from what's sent.
  - **Nothing secret kept:** the key is an HMAC of the person and the code, with the server's secret, so a six-digit code can't be guessed back from it. Valkey's errors aren't passed on, as they can hold commands or addresses.
  - **If Valkey is down,** two-factor sign-in is refused ("Try again shortly") rather than let codes be used twice; it's the safe choice, since Valkey down already stops sessions being kept.
  - **Tests:** `totp-replay.test.ts`, `totp-replay-identity.test.ts` and `totp-replay-plugin.test.ts` (32 in `packages/auth` with the others: once, another device refused, another person's same code accepted, a wrong code forgotten, two at once, the key holding no code, a whole validity span across a period's edge, other periods, a late refusal not deleting a newer claim, Valkey away or slow, and the real plugin with two browsers); `apps/web/test/two-factor-replay.e2e.mjs` (16 checks: a throwaway account sets two-factor up with a real code, two browsers, the second refused with the kinder message and given no session or trusted-device cookie, the next code working, and the account deleted). Checked: auth's typecheck is clean, its 32 tests pass, and the browser test passes against the dev API.
  - **Noted:** someone with a session and a half-finished sign-in to another account in the same browser is asked to sign in again when setting two-factor up, as the two can't both be trusted; rare, and safe.
- ✅ **Instance admin** (checked 2026-11-18): `/admin`, for the server's own admins (Better Auth's admin role), linked from the user menu only for them. Everyone else, signed out included, gets a plain 404, from the page (`apps/web/proxy.ts` asks the API before the usual sign-in redirect, and refuses if it can't tell) and from every `api/admin` route (`InstanceAdminGuard` reads the role and any ban fresh from the database on each request).
  - **Users:** search, paged, with when they joined, a verified email, two-factor, their organisations and any ban. **Ban** (a reason and an optional end) and **unban**, which end their sessions at once and close what they had open; **sign out everywhere**; admin or not. Each asks first. An admin can't ban or demote themselves, and the last admin stays. No impersonation: it's a way into anyone's rooms and files that the audit log would have to make safe, so it's left out.
  - **Rooms:** every room, searchable by code or name, with its organisation, owner, kind, visibility, members, when it was last active, and its sandbox. Being an admin doesn't let anyone into a room: its page still needs membership, and the page says so.
  - **Health:** the database and Valkey, the runner's `/healthz` and driver, and what the runner's and collab's metrics say (sandboxes running, documents open, live connections): up, down, or couldn't tell, with when it was checked.
  - **Admins:** `pnpm seed` makes test1 one; on a real server, `pnpm --filter @codechatter/api admin:grant <email>` (and `admin:revoke`), each in the audit log, as is every change made on the page.
  - **Where:** `apps/api/src/admin/`, `apps/api/src/scripts/admin-grant.ts` and `admin-revoke.ts`, `packages/contracts/src/admin.ts`, web `app/(app)/admin/` and `components/admin/`, and `apps/web/proxy.ts` (approved for the 404).
  - **Checked:** the API's unit tests (10 for the admin rules) and typecheck; `apps/api/test/admin.e2e.mjs` (70 checks: an ordinary user's 404 from every route, lists and searches, a throwaway account banned, refused at sign-in, its open connections closed, unbanned, the self and last-admin rules, the audit log); `apps/web/test/admin.e2e.mjs` (27 checks: the three sections, searching, banning and unbanning, and an ordinary user seeing no link and a 404); `a11y.e2e.mjs` with `/admin`.
- ✅ **Instance admin's log** (2026-12-29): a fourth tab, **Log**, in `/admin`.
  - **On top, accounts locked by address:** each address that locked accounts by guessing passwords in the last 24 hours, 7 or 30 days, with how many accounts, how often and when last. **Show** narrows the log to it.
  - **Below, the log,** newest first, 50 at a time: when, what, to whom, by whom, and from which address and browser. A lock says that nobody knows who tried, since they didn't sign in. Filters: what happened, a person, an address (or the start of many, such as `203.0.113.`), from and to.
  - **What's in it:** what belongs to no organisation, everything about accounts, and people's own agents being connected. Nothing new is stored: it's read from the audit log that was already kept. What happens to an account is written in the log of each of its organisations, and shows here once.
  - **What isn't:** what people do in their organisations' rooms, which stays with those organisations' owners and admins. **Download CSV** gives what the filters find, up to 100,000 events (`GET /api/admin/log/export.csv`, 2026-12-31), written as it's read, by the code that writes an organisation's audit log. Taking it is in the log too. An organisation's deletion, or the time it keeps its log for, takes its copies of account events with it.
  - **Where:** `apps/api/src/admin/admin-log.service.ts` (`GET /api/admin/log`, `/log/actions` and `/log/locks`; a 404 for everyone else, like the rest of it), `apps/web/components/admin/admin-log.tsx`, and migration `0035_server_log`, an index on the server's own events.
  - **Tests:** `admin` in `apps/api/test` 113/113 and in `apps/web/test` 37/37, the tab checked for accessibility in light, dark and on a phone, and unit tests in contracts, the API and the web app.
- ✅ **More than one owner in a room, and handing it over** (checked 2026-11-08):
  - An owner can make an active member an owner (asking first, and saying what an owner can do), step down, leave, or remove another owner, **as long as the room keeps an active owner**. "Hand this room to…" makes someone an owner and the one handing over an editor in one transaction. Invite links and approvals still never give `owner` (`assignableRoles`); only `assignableMemberRoles`, for an active member, by an owner, does.
  - **The server enforces it:** every change to a room's people now happens inside a transaction that locks the room's row (`RoomsRepository.withPeopleLock`), and the last active owner can't be demoted, removed or leave (409), so two owners demoting each other at the same moment leave one. The old rule in `setMember` ("never an owner's row") is gone, replaced by that check. Rights changing still closes what the person had open, ends their shells and tells them; interview rooms are still refused.
  - **Checked:** the code against the brief; contracts' 243 tests and the API's 452 pass; typecheck and lint are clean. `room-people.e2e.mjs`'s three checks of the old one-owner rule were brought up to the new one.
  - **Tests:** `packages/contracts/src/permissions.test.ts`; `apps/collab/test/room-owners.e2e.mjs` (70 checks, against the API: promoting, two owners, demoting each other, the last owner refused, two demotions at the same moment, handing over and back, invite links and approvals never giving owner, the audit log, notifications, an interview room refused); `apps/web/test/room-owners.e2e.mjs` (19, in a browser); `room-people.e2e.mjs` (62) and `room-members.e2e.mjs` (32) still pass.
- ✅ **Preferences** (checked 2026-11-08): `/settings/preferences`, linked from Settings, in `apps/web/components/settings/preferences/`.
  - **Appearance:** Light, Dark or Match my device, each with a small preview, applied at once; and the editor's own settings (theme, font size, tabs, line numbers, whitespace, cursor, key bindings and the switches), through the same store and save as the editor in a room, so a change reaches an open room.
  - **Notifications:** the email digest, saved as it's switched, and put back with a plain message if saving fails.
  - **Connected accounts:** Password, and Google and GitHub only where the server has them, each connected or not. Connect goes to the provider and back here, saying what happened, including another email being refused. Disconnect asks first, and isn't offered for the last way to sign in.
  - **The server refuses the last one too** (`packages/auth/src/index.ts`): Better Auth only checks that more than one account row is left, which counts a provider the server no longer offers and an account with no password. Removing an account now locks the person's row and counts only the ways they can really sign in, so two requests at once can't both pass. Deleting a whole user goes through `deleteMany`, which this doesn't touch.
  - **Checked:** the code against the brief and the installed Better Auth (1.7.16); `listAccounts` returns no tokens or password; lint and typecheck are clean; the auth package's 11 tests pass.
  - **Not proven:** real Connect with Google or GitHub and its return, as real OAuth can't run in a test. The test stands in for the provider's answers.
  - **Tests:** `apps/web/test/preferences.e2e.mjs` (35 checks: the theme at once and after a reload, the editor's settings through their own save, the digest, a failed save put back, a stale refresh that can't undo a save, only the providers the server has, no Disconnect on the only password, a direct request refused, Connect's returns stood in for, and everything put back), and `a11y.e2e.mjs` includes the page.
  - Tests: `apps/web/test/account-security.e2e.mjs` (32, on a throwaway account). Checked by hand against its own API, 42 checks: a password alone gives no session, and can't turn it off, make codes or change the password; guessing is cut off after about 10 codes or 3 backup codes; secret and backup codes aren't readable in the database; someone else can't see or end your sessions.
  - What checking found: a code can be reused until it expires (in `docs/pending.md`), and an open room stayed connected after its device was signed out, which is fixed:
    - Any session ending (signing out, Sign out on another device, a changed password) publishes its id on Valkey (`SESSION_ENDED_CHANNEL`, from a Better Auth `session.delete` hook in `packages/auth/src/index.ts`). Collab (`revocation.ts`), Socket.IO (`events.gateway.ts`) and terminals, language servers and the debugger (`live-sockets.ts`) close what's connected on that session, and the person's other devices aren't touched.
    - The session cookie cache is off, because a cached session kept working for up to 60 seconds after being signed out, and would have let a closed socket straight back in. Each request now reads the session from Valkey.
    - The room page stops reconnecting once it's refused.
    - Tests: `apps/web/test/sign-out-device.e2e.mjs` (12), in CI, and unit tests for both closers.
  - ✅ **Previews and calls end with their sign-in too** (2026-12-27). Until then a signed-out laptop could go on looking at a preview for up to 12 hours, and stay in a call.
    - **Previews** (`apps/api/src/preview/preview-proxy.ts`): the link and its cookie name the sign-in they came from, and are only good while it is. Answers that never end (server-sent events, long downloads) and the dev server's socket stop with it. A preview opened before the update has to be opened again from the room.
    - **Calls** (`apps/api/src/calls/calls.service.ts`): LiveKit knows a person, not a sign-in, so the token carries a mark for it, and Valkey keeps which calls it's in. Only the person's place from that sign-in is taken out.
    - **Coming back:** LiveKit takes a token for up to ten minutes after its owner was removed (tried, on 1.13.11). So whoever was taken out, by signing out or by losing access to the room, is looked for every 15 seconds until it can't work.
    - **So it isn't forgotten:** `LiveSockets.watch` now asks for the sign-in, so a new kind of connection that leaves it out doesn't compile.
    - **Tests:** `apps/api/test/signed-out.e2e.mjs` 14/14, in CI (two sign-ins of one person, a real call, a token used again), and `calls.service.test.ts`. The call, preview, room members and WebSocket suites pass.
  - profile
  - security: 2FA, active sessions
  - appearance, editor, notifications, connected accounts
- ✅ **Audit log:** filters and CSV export:
  - **The page:** `/settings/audit` (linked from Settings) shows the organisation's events, newest first. It filters by action, person, room code and dates, and pages with Load more. Download CSV gets up to 10,000 events with the same filters.
  - **Who can see it:** only the organisation's owners and admins; anyone else gets 403.
  - **CSV safety:** a cell that starts with `= + - @` is defused, so a spreadsheet won't run it as a formula, and the file starts with a BOM so Excel reads it as UTF-8.
  - **Code:** `apps/api/src/audit/audit.controller.ts`, `audit-csv.ts`, contracts `audit.ts`, `components/settings/audit-log.tsx`.
  - **Tests:**
    - unit `audit-csv.test.ts`;
    - API e2e `audit.e2e.mjs` 38/38: access, every filter, paging, the CSV, and 13 invalid queries;
    - the page checked in a browser, light and dark and at phone width, where the table scrolls inside its frame.
- ✅ **Usage dashboard:** done, and written up under Enterprise in §11 ("Usage and the AI's budget"). Instance admin is above.

## 9. Automations and platform 🟡

- 🟡 **Workflow builder** (n8n-style canvas). This was the plan; it's built as **Automations**, written up part by part from "Automations, part one" on. What's left is in [pending.md](pending.md):
  - triggers: file saved, run finished, chat message, schedule, webhook, GitHub push
  - actions: run tests, AI agent, post to chat, email, Slack/Discord, HTTP request, checkpoint, GitHub PR
  - logic: conditions and delays
  - run history and retries
- ✅ **Outgoing webhooks:** signed with HMAC, with retries and a delivery log:
  - **Where they're managed:** `/settings/webhooks`, by an organisation's owners and admins.
    - Add a receiver URL, choose events (or Everything), and its secret is shown once.
    - Each webhook can send a test ping, rotate its secret, pause, or be deleted.
    - Its delivery log shows each attempt with the status, response and next try, plus Redeliver.
  - **What goes out:** every audit event of the organisation is queued after its audit row is written. A worker sends it every 5 seconds as a signed POST:
    - `X-CodeChatter-Signature` is `sha256=` followed by the HMAC of `timestamp.body`;
    - the other headers are `X-CodeChatter-Event`, `-Delivery` and `-Timestamp`.
  - **Retries:** after 1 minute, 5, 30, then 2 and 6 hours; after six attempts it's marked failed. Instances lock rows with `skip locked`, so two API copies never send the same delivery.
  - **Safety:**
    - URLs are checked against private addresses when saved and before every delivery, and the connection goes to the address that was checked; production requires https.
    - Secrets are stored encrypted (token-box).
    - `WEBHOOKS_ALLOW_PRIVATE=1` (development only) lets a test API send to 127.0.0.1, and only that process ever delivers those test webhooks.
  - **Database:** migration `0007` adds `webhooks` and `webhook_deliveries`.
  - **Docs:** `docs/webhooks.md`, for people writing a receiver, with how to verify the signature.
  - **Fixed here:** a webhook that couldn't be queued was logged as "audit write failed"; it now has its own message, and the audit row stays recorded.
  - **Follow-ups, checked 2026-11-06:**
    - **A lease:** the worker claims up to 20 deliveries in a short transaction (60 seconds, `locked_by` and `locked_until`, migration `0009`), sends them together outside any transaction (10 seconds each at most), and records each one on its own. One failed update no longer sends the whole batch again.
    - **Retention:** delivered and failed deliveries go after `WEBHOOK_DELIVERY_RETENTION_DAYS` (30), at most hourly, 1,000 at a time.
    - **Expiry:** when a webhook is resumed, deliveries left pending for over 24 hours fail with "Expired while the webhook was paused", shown in the log.
    - **Audit CSV:** streamed up to 100,000 rows. The file says so when it stops there, or fails partway.
    - **Audit filters:** the five labels line up (measured at desktop, tablet and phone widths).
    - **Load test:** `WORKERS` forks the load across processes. The default 50 rooms × 10 people passes: 500/500 connections, p95 54 ms, every update delivered. A worker killed mid-run fails the report and leaves no rooms behind.
  - **Tests:**
    - unit tests for the signature and the service;
    - `apps/api/test/webhooks-out.e2e.mjs` 48/48, with its own API on :4013 and its own receiver, and `apps/api/test/audit.e2e.mjs` 42/42;
    - the page checked in a browser.
- ✅ **Public API** with personal access tokens, and a `cc` CLI that syncs a folder with a room ([how to use them](api.md)).
- 🟡 **CodeChatter MCP server:** Claude Code, Nod and other MCP clients work in rooms with a token: read and edit files, and run code ([how](nod.md)). Signing in through the browser is left.
- ✅ **Dependency alerts (OSV)**: the **Dependencies** side tool.
  - **Reading:** it reads the room's manifests in the browser (`parseManifests` in contracts):
    - npm: `package-lock.json`, `pnpm-lock.yaml`, `package.json`;
    - PyPI: `requirements*.txt`, `poetry.lock`;
    - also `go.mod`, `Cargo.lock`, `Gemfile.lock` (2027-01-01), `composer.lock` and `pom.xml`.

    Lock files are preferred over manifests, and `node_modules`, `vendor`, `.venv` and `target` are skipped.
  - **Checking:** it asks the API (`POST /rooms/:id/dependencies/check`, room view), which queries OSV's batch API, then each advisory's details.
    - 20 checks a minute for each person (2026-12-29), as every room shares the few requests we send OSV at once. The tool itself never comes near it. `apps/api/test/api-limits.e2e.mjs` 17/17.
    - Answers are validated, and redirects refused, with a 15-second timeout.
    - Caches are bounded, for 6 hours; identical requests running at once are merged.
    - At most 2 batch and 8 detail requests go out at once, across all rooms; withdrawn advisories are dropped.
  - **Severity:** GitHub's rating when there is one, else computed from the CVSS v3 vector by a local calculator, with FIRST's rounding.
  - **The fix:** the lowest fixed version, for that ecosystem's versioning (`versions.ts`).
  - **The panel:**
    - a summary line;
    - groups by severity, critical first;
    - each package's file and line (click to open it);
    - links to osv.dev;
    - "Not checked (no exact version)";
    - Copy as Markdown.

    It checks when opened and again 10 seconds after a manifest changes.
  - **Tests:**
    - contracts 121/121 (with `parseManifests`) and API 540/540 (CVSS, versions, the service);
    - browser `dependencies.e2e.mjs` 12/12 against the real OSV (lodash 4.17.20's advisories; needs the internet).
  - **Adding a package** (2027-01-01), at the top of the same tool:
    - **Looking:** `GET /rooms/:id/dependencies/search` and `/package` (`terminal.open`, 60 a minute for each person) ask npm, PyPI, crates.io, RubyGems, Packagist and Go's proxy (`apps/api/src/dependencies/registries.ts`). Only names a package can have get that far, the addresses are fixed, redirects are refused, and an answer has a largest size. Answers are kept ten minutes. crates.io is asked once a second at most, as it asks for.
    - **The exact name comes first.** npm's search leaves out packages their makers gave up and those npm took down, so somebody who typed `left-pad` or `crossenv` would have been shown others instead.
    - **What's said first** (`packageDetails` in `packages/contracts/src/packages.ts`): a name one slip from a well-known one that far more people use, known problems (OSV), a version less than three days old, a package less than 30, hardly any downloads, given up by its maker, a script that runs when it's installed. One reported as malicious (OSV's `MAL-` reports), or taken down by npm, can't be added.
    - **Adding:** the command for the project's own tool (npm, pnpm, yarn, bun, pip, Cargo, Bundler, Composer, Go), with exactly the version that was looked at, runs in the person's Task terminal. pip doesn't write `requirements.txt`, so the page does. A room's owner can allow installs with the same click.
    - **Updating:** a package with a known problem that the project asks for by name has an **Update** button. It stays where it's listed, for the program or for development.
    - **What leaves the server:** the words searched for and package names, never who asked or from which room.
    - **Tests:** `packages` in `apps/web/test` 23/23 (real registries and real installs from PyPI and npm, a package npm took down, lodash 4.17.20 updated, a viewer refused), `packages.test.ts` in contracts, `packages.service.test.ts` in the API. Each tool's command was also run by hand in the sandbox image: Bundler's needed the project's own folder, as the server's gems can't be written to.
  - **Fixed here:**
    - the side panel's tab row overflowed with six tools, cutting off Dependencies; it now scrolls sideways and keeps the chosen tab in view;
    - the manifest path broke mid-word; it now wraps after a slash.
  - **Next:**
    - nothing yet shows that the tab row scrolls (a fade at the edge).
- ✅ **`devcontainer.json` support:** the Dev server's form is filled from it ([how](room-config.md#a-project-with-a-devcontainerjson)).

## 10. Hardening and launch 🟡

- ✅ **Browser security** (`docs/adr/0010-content-security-policy.md`):
  - **Security policy:** every page has a nonce for that response (`lib/csp.ts`, `proxy.ts`). Injected scripts, handlers and `javascript:` links don't run, and production has no `eval`.
  - **HTML preview:** runs in `/frames/document`, with a policy of its own and an opaque origin however it's reached. Dev servers already had their own origin.
  - **Every browser suite** now fails on anything the policy refuses (`test/browser.mjs`).
  - **Access ends when it should:** when a public room goes private or a room is deleted, `RoomsService.accessChanged` closes the room's editor sockets, and the gateway rechecks who hears its chat and runs. The page says "You no longer have access" instead of showing a frozen room.
  - **Deleted rooms stay deleted:** the last connection closing used to write the document back to Postgres. Now it keeps nothing (`persistence.ts`).
  - Tests: `lib/csp.test.ts` (8), `test/csp.e2e.mjs`, `apps/collab/test/collab.e2e.mjs` (24), `test/public-rooms.e2e.mjs`.
- ✅ **The AI in production** (2026-12-26): `infra/compose.yaml` passes the API its `AI_*` settings, keys and Ollama's address, and how long recordings and webhook deliveries are kept. It passed none of them, so a deployed server had no AI. `docs/deploy.md`, "The AI", says what to set. The Helm chart already did. Checked with `docker compose config`; not yet on a real server.
- ✅ **Limits on the whole API** (2026-12-26): `common/api-limits.ts`. A person gets `API_RATE_LIMIT` (600) requests a minute, counted in `SessionGuard`, so signing in again doesn't start over. An address gets `API_ADDRESS_RATE_LIMIT` (6,000), before anything else looks at the request; an IPv6 /64 counts as one, and the server's own network isn't counted. Past either: 429, with Retry-After. When Valkey is away nobody is refused. Previews' own addresses and WebSockets aren't counted. Tests: `api-limits.test.ts`, `apps/api/test/api-limits.e2e.mjs` (12).
- ✅ **Every route, tried by the wrong people** (2026-12-26): `apps/api/test/route-access.e2e.mjs` reads the API's routes from the built controllers (`routes.mjs`), so a new one is covered the day it's added. Without a session all but a written list answer 401; someone from outside is refused by every room and organisation route; a viewer by every one that changes or runs something, except a written list with reasons. Its own API lets any input past the schemas (`any-input.mjs`), so what refuses is the access check. It found one thing: a recording clip (8 MB) was read before checking who sent it. Now it's checked first (`sittingFor`).
- ✅ **The docs** (2026-12-26): `docs/README.md` lists them. New: user guide, `room.json`, for companies, security, settings, architecture, developing. `scripts/check-docs.mjs`, in CI, fails on a setting that isn't documented or a broken link.
- ✅ **A limit on a room's disk** (2026-12-27): on Docker, where volumes have no size of their own. A room's two volumes may take twice `SANDBOX_STORAGE_GB` together. The runner counts them with `du` every 20 seconds or so, less often for a room that takes long to count.
  - **Over the limit** the sandbox stops at once. The Run, the open terminals and the Ports panel say why. Nothing starts but a terminal, whose programs may not make any file bigger (`ulimit -f 0`, which can't be lifted from inside), so deleting works and writing says "File too large". Under nine tenths of the limit, the sandbox restarts as usual.
  - **The server's disk:** with `SANDBOX_DISK_PATH` (production Compose sets it), the runner looks at it every two seconds. With less than `SANDBOX_DISK_RESERVE_GB` free nothing starts, and whichever container is writing most stops: a room, which then opens only to be cleaned up, a database, or a container for hidden tests. Rooms that aren't writing carry on.
  - **Where to see it:** the Ports panel, Instance admin → Health, two gauges and the alert `CodeChatterDiskFilling`. `docs/deploy.md`, "Disk space", says what to do; `docs/security.md` what it can't see.
  - **Where:** `apps/runner/src/disk-limit.ts`; used in `sandbox.ts`, `room-session.ts`, `terminal.ts` and `runs.ts`; `diskDetail` in `apps/api/src/admin/admin-health.service.ts`.
  - Tests: `disk-limit.test.ts` (16), `apps/runner/test/disk-limit.e2e.mjs` (30, real sandboxes filled and cleaned up), `apps/web/test/room-disk.e2e.mjs` (7).
- ✅ **Rooms' code behind gVisor** (2026-12-27): `SANDBOX_RUNTIME=runsc` runs a room's sandbox, its databases and the containers for hidden tests and "When did it break?" on a kernel of their own instead of the server's. On Kubernetes it's a RuntimeClass (`runner.sandbox.runtimeClass` in the Helm chart). Off by default. ADR 0011 has the reasons and the measurements, `docs/deploy.md` the steps.
  - A runtime that isn't there starts nothing, and says why in the room and the runner's log: it never falls back. Instance admin → Health says whose kernel rooms run on.
  - Changing it makes each room's containers again at its next use, with the same files and data.
  - What gVisor needed: fixed addresses for a room's services, in the sandbox's hosts file (Docker's name server can't be reached from it); the process limit as `nproc` inside the sandbox, with the count read there too; memory and CPU from `/proc` on Kubernetes.
  - **Costs:** calculating is as fast, small programs start a few hundredths of a second later, and work on thousands of small files is four to nine times slower. Terminals can look at the image's system folders (gVisor has no Landlock), and can't change them.
  - **Where:** `apps/runner/src/runtime.ts`; used in `sandbox.ts`, `docker-databases.ts`, `judge-box.ts`, `egress.ts`, `kube-sandbox.ts` and `kube-databases.ts`; `runnerDetail` in `apps/api/src/admin/admin-health.service.ts`.
  - **Tests:** `apps/runner/test/runtime.e2e.mjs` 12/12 with gVisor (a room moved to it keeps its home folder and its database's data; 3/3 on a Docker without it), `apps/runner/src/runtime.test.ts`. With gVisor on Docker: `runner` 26/26, `network`, `isolation`, `judge`, `judge-isolated`, `when-broke`, `databases` 58/58 (all five), `egress`, `dev`, `debug` 51/51, `notebooks`, `lsp`, `git`, `automations` 79/79, `flow` 84/84, `lighthouse`, `languages` 26/26, `latex`, `lakehouse` (Spark) and `kubernetes` (the playground), among others. With gVisor on a one-node Kubernetes (k3s): `runner`, `network`, `isolation`, `judge`, `dev`, `databases` and `egress`. CI runs the sandbox's suites with gVisor on a machine of its own ("Rooms on gVisor"), not yet seen on GitHub.
- ✅ **CI's failures of 27 December, three of them bugs in the app** (2026-12-27): read from the runs' annotations, each made to happen here first.
  - **Automations and pipelines that start when files change could stop noticing** (`apps/collab/src/extensions/automation-events.ts`). A document takes a second to close after the last person leaves. Someone back within it, as on a reload, kept it open, but it was no longer watched, for as long as it stayed open. It's now watched until it's really gone. A test on the real Hocuspocus shows both.
  - **With gVisor, a database started again couldn't be reached for some 20 seconds,** as gVisor kept sending to the old container's hardware address. It now stays the same (`servicePlace`).
  - **With gVisor, the first run after one that used up the memory could fail,** when the whole sandbox ended and Docker hadn't noticed yet. The runner now sees it, says so in the output, and the next run starts the sandbox again (`endedWith` in `sandbox.ts`). Shown in a Docker with gVisor by ending the whole container on running out: every other run failed before, none of 12 after.
  - **Trivy:** 6 packages in the lockfiles of the sandbox's Automations, MCP Inspector and promptfoo (engine.io, parse5, ws, cross-spawn, Vite, mongoose) had new advisories, two of them critical. Only those moved. parse5 for Automations and cross-spawn for promptfoo needed `overrides`, as what asks for them pins an older one: take those out when it no longer does.
  - **Tests that only failed there:** Ubuntu's shell calls a write past the limit "I/O error"; the password tests hash for longer than vitest's five seconds; `when-broke` was the first to use its room's volume, and made it for root; and the audit log's suite asked for more than a person may in a minute, which the AI budget's suite then met. That one now puts its thousand entries in the database, and each suite starts with a clean count.
  - **CI says why a suite crashed:** the error and where, instead of the last three lines, and a run that never ends fails its own check by name.
  - **Tests:** with gVisor `runner` 28/28, `databases` 58/58, `runtime` 12/12 and `when-broke` 10/10; without it `automation-events` 17/17, `automation-examples` 11/11, `mcp` 21/21, `audit` 42/42 and `when-broke`. Unit tests: `sandbox.test.ts`, `runtime.test.ts`, `automation-events.test.ts`.
- ✅ **Wrong passwords, limited for each account** (2026-12-27): 10 in 15 minutes, from however many addresses. Before, only each address had a limit, so someone with many could go on guessing.
  - A try is counted before the password is looked at, so forty at once don't get in under the limit; the right one starts the count again. When the limit's reached the right password is refused too, and an address without an account behaves the same, so nothing is learnt from the answer.
  - **The owner isn't kept out.** A browser that has signed in to the account before has a count of its own. It's known by a cookie (`cc.known_browser`, 180 days, out of scripts' reach) with a random name and a mark for each of its last five accounts that only the server can make: no email address in it, and nothing kept on the server. Setting a new password from the mailed link makes that browser known too.
  - Signed-in requests that ask for the password again (changing it, two-factor sign-in) have the same limit for each session, so an open session can't be used to guess it.
  - If Valkey can't count, no password is checked (as with two-factor codes, whose limit for each account is Better Auth's own).
  - **Where:** `packages/auth/src/password-guard.ts`; `apps/web/lib/too-many-tries.ts` for what people read.
  - **Tests:** `apps/api/test/wrong-passwords.e2e.mjs` 21/21 on the running API, `password-guard.test.ts` (7, with the installed Better Auth and its two-factor plugin); `account-security` 32/32, `two-factor-replay` 16/16, `org-members` 51/51, `auth-flow` 11/11.
- ✅ **A % in a file's name** (2026-12-27): opening a file such as `100%.ts` broke the Problems list for the whole room, and `%41.ts` was listed as `A.ts`, so clicking its problems, going to its definitions and formatting it missed the file. Monaco's paths were decoded twice, in six places; they now all ask `components/room/editor/room-path.ts`. Tests: `problems` 20/20 (15/20 before the fix), `room-path.test.ts`.
- ✅ **Packages with published security problems, updated** (2026-12-27; the owner said yes to changing the lockfile):
  - On the public side: `ws` 8.23.4, `engine.io` 6.6.13, `nodemailer` 10.1.7, `qs`, `ip-address` and `fast-uri`. In the browser: `dompurify` 3.5.2 and `seroval`. For building and testing: `vite`, `vitest`, `cross-spawn`, `http-cache-semantics`, `semver`, the `auth` command, and pnpm itself (12.30.1).
  - **Where:** the versions we ask for ourselves are in each `package.json`. The rest come in through other packages, so they're `overrides` in `pnpm-workspace.yaml`, kept to the major version those packages ask for. The one exception is `domutils`, fixed only in 4.x: just the emails' plain text uses it, and all 8 emails come out the same, byte for byte.
  - `socket.io` stays at 4.8.3, the version Nest's adapter asks for exactly: a newer one puts two copies in the API.
  - Before, 22 packages in the lockfile had a published problem. Now 4 versions of 3 do (`minimatch`, `katex`, `esbuild`), none rated high (`docs/pending.md` says why they stay).
  - **Tests:** CI's two checks pass here (`pnpm audit --prod --audit-level=high`, and Trivy). So do all types and unit tests, the production images (built, and emails rendered inside), and the suites that lean on these packages: `upgrades` 34/34, `preview-paths` 17/17, `route-access` 17/17, `api-limits` 14/14, `notifications` 13/13, `runner` 26/26, `lsp` 13/13, `collab` 24/24, `room-people` 62/62, and in a browser `mermaid`, `markdown-mermaid`, `chat-unread`, `editor`, `room-members`, `ask-command`, `ai-summary-chat` and `docs`.
- ✅ **A file removed as soon as it's made goes from the room too** (2026-12-27): the sandbox's agent watches a new folder a moment (0.12 s) after it appears. If a program had removed some of the folder's files by then, nobody told the room, and they stayed in everyone's file list. The agent now also looks for what's gone when it starts watching (`Workspace.vanished` in `sandbox/agent/src/workspace.ts`), between the room's own writes. Found because the slower files under gVisor made `runner`'s check for it fail often. It needs the sandbox image built again. Tests: `workspace.test.ts`, and `runner.e2e.mjs`, "aRemovedFolderGoesFromTheRoom".
- 🟡 **Operations:** OpenTelemetry traces, Prometheus metrics, dashboards, and nightly backups.
  - ✅ **How pages feel, and what breaks in them** (2026-12-26): signed-in people's browsers report their page timings (Core Web Vitals) and uncaught errors.
    - `apps/web/lib/telemetry.ts` collects them and `POST /api/telemetry` (`apps/api/src/telemetry`) turns them into metrics by page pattern (`packages/contracts/src/web-pages.ts`), with each error in the API's log. No room codes, addresses or people, and nothing leaves the server. `docs/metrics.md` lists them.
    - Grafana has a Browsers row, and an alert says when one page keeps breaking.
    - `apps/web/instrumentation.ts` logs an error on the web server as one line of JSON, with the reference people see on the error page.
    - Tests: `web-telemetry.test.ts`, `web-metrics.test.ts`, `apps/web/lib/telemetry.test.ts` (its page list is the app's folders), `promtool` on the alert, and `apps/web/test/page-errors.e2e.mjs` 14/14, which reads the API's metrics.
  - ✅ **When a page breaks, or the server's away** (2026-12-26): a page that fails says so in plain words, with a reference that matches the server's log, "Try again" (which asks for the data afresh) and a way home. The rest of the app stays up around it.
    - When it's the API that can't be reached, the page says that instead and comes back by itself: it looks every five seconds.
    - Someone over the limit of requests in a minute reads "Too much at once", not "our mistake", and the page comes back when the minute's gone.
    - Offline, a strip says so, and links pressed meanwhile go through once the connection is back.
    - **Where:** `apps/web/app/error.tsx`, `global-error.tsx` and one for each part of the app; `components/app/page-error.tsx`, `offline-banner.tsx`; `lib/server-api.ts` marks an unreachable API.
    - **Tests:** `apps/web/test/page-errors.e2e.mjs` 14/14, `lib/page-error.test.ts`, and the production build run with no API behind it.
  - ✅ **Safer restores, and backups that try again** (2026-12-26), in `infra/backup`, with the Helm chart's copy the same:
    - `restore --into-live` used to drop the live database and then restore. It now restores into a new database beside it and swaps the names in one transaction. A failure before that leaves the live one untouched and removes the unfinished copy. The replaced database is kept as `codechatter_before_<stamp>`.
    - A scheduled backup that fails is tried again an hour later, up to three more times that day (`/backups/retry` survives a restart). It used to wait for the next day.
    - On Kubernetes the CronJob starts the backup itself, so the retry is Compose's only.
    - Tests: `infra/backup/test-backup.sh`, all 14 checks. New: a damaged archive leaves the live data as it was, the replaced database is kept with its data, a restore where there's no database yet, and the schedule retrying and then giving up.
  - ✅ **Metrics and dashboards** (2026-11-06). `docs/metrics.md` covers them.
    - **What's measured:**
      - API: requests and latency by route pattern, Socket.IO connections, chat messages (`apps/api/src/metrics`);
      - collab: connections, documents, updates, bytes, store time (`extensions/metrics.ts`);
      - runner: Runs by language and outcome, run time, sandboxes, terminals (`metrics.ts`);
      - Node's own numbers for all three.
    - **Private:**
      - `/metrics` is on each service's own port, outside the auth guard, with its own check.
      - Anything that came through a proxy is refused (any `X-Forwarded-*` header).
      - The token is compared in constant time. Without one, development allows loopback only, and production refuses everything.
      - Labels hold route patterns and languages, never room codes, paths or emails.
    - **To see it:** `docker compose -f infra/compose.metrics.yaml up -d` starts Prometheus (:9090) and Grafana (:3300), both on this machine only, with the dashboard and 3 alert rules (5xx rate, collab store p95, Run failure rate).
    - **Checked here:**
      - typechecks and tests (API 554, runner 61);
      - `promtool` on the rules and their unit tests;
      - all 3 targets up in Prometheus, with real data;
      - every dashboard panel has data;
      - 401 without the token, and nothing through Caddy even with it;
      - no room codes or emails in labels.
    - **Fixed here:**
      - the two ratio panels' axes ran to 10000%, so they're now fixed at 0–100%;
      - production Compose didn't pass `METRICS_TOKEN` to the services.
    - **Installing `prom-client`** made pnpm keep two copies of drizzle (it brings in `@opentelemetry/api`, drizzle's optional peer), giving 315 + 65 type errors. `@opentelemetry/api` at the workspace root fixed it.
    - ⬜ **Next:**
      - `prom-client` was deprecated in August 2026 for `@prometheus-io/client`;
      - collab's store p95 reached 2.3 s during the end-to-end suites on this laptop, so it's worth watching on a real server.
  - ✅ **Nightly backups** with a restore drill.
  - ⬜ **OpenTelemetry traces.**
- ✅ **Load test:** 50 rooms × 10 people, with 95% of updates delivered in under 150 ms. It's `apps/collab/test/load.mjs`, a Node script with the real Hocuspocus client, because k6 can't speak Yjs.
  - **What it does:**
    - It makes its own rooms (never E2ETST or TEAM22).
    - It connects the people gradually, then each one writes about 2 edits a second.
    - It measures how long each edit takes to reach the others, and counts any lost updates.
    - It deletes its rooms afterwards, also on failure or Ctrl+C.
  - It also measures its own event-loop lag and warns when the client, not the server, is the limit. `docs/load-testing.md` covers running it, including from several machines.
  - **Results on the dev stack (2026-11-05):**
    - In one process it fails at p95 228 ms, but that process's own lag is 70 ms, so it's measuring the client.
    - The same 500 connections split over five processes **pass**: p95 132–134 ms, all 538,227 updates delivered, no connections failed. The doc now shows how to split it.
- ✅ **Accessibility:** an axe audit with zero violations (`apps/web/test/a11y.e2e.mjs`). Lighthouse score of 90+ on marketing pages.
- ✅ **GitHub Actions CI:** lint, types, tests, e2e, image build, vulnerability scan: `.github/workflows/ci.yml`, `sandbox-full.yml` (a manual build of the full sandbox image), `docs/ci.md` and `.trivyignore`. Checked here before the first push:
  - every action version it names exists;
  - `pnpm lint`, `pnpm typecheck` (15 tasks) and `pnpm test` (sandbox-agent 14, workspace-model 27, contracts 93, runner 57, auth 6, API 426) pass, as do the web's 200 and collab's 5 `node:test` tests;
  - all 7 migrations apply to an empty Postgres 18, and a second run changes nothing.

  - **Dependencies updated (2026-11-04)** so the security job passes: better-auth 1.7.16, Next 16.4.5 (two critical remote-code-execution fixes need 16.4.1 or later) and zod 4.6.7. `pnpm-workspace.yaml` overrides fix body-parser, multer, dompurify, undici, sharp and source-map-js within their majors. `pnpm audit --prod --audit-level=high` now finds no high or critical advisories (3 low and 10 moderate remain).
  - **Next.js 16.5.3 and React 19.3.1 (2026-12-26)**, from 16.4.5 and 19.3.0. 16.5.2 fixed five high-severity holes, among them credentials leaking through Server Action redirects, and one in `proxy.ts` (a query parameter given twice). Development also has Request Insights now: where a slow page's time went, in Next's dev tools. Next's own upgrade reminders are off, as CI's audit does that.
  - **Next 16.4** refuses the Monaco VS Code packages' `import * as css from "./x.css"`. A Turbopack rule (`next.config.ts`) sends their CSS through `scripts/monaco-css-loader.cjs`, which default-exports the text their `registerCss()` injects, with url()s (the icon font) kept as real assets. The editor test still passes 16/16.

  - **First run on GitHub (2026-11-04) failed.** It's fixed here, waiting for the next push:
    - **checks:** the committed `next.config.ts` had `turbopack:` twice, and TypeScript refuses a repeated key. The file now has one, the CSS-loader rule.
    - **security:** Trivy found old Next and DOMPurify only in `spikes/s1-editor` and `spikes/s1b-next`, the throwaway experiments with their own lockfiles. `spikes` is now skipped, as `client` and `server` are. Trivy 0.70.0 (the action's version) over the committed files then passes, with no secrets found.
    - **Node 20 warnings:** checkout, setup-node and pnpm/action-setup moved to `@v5`, which run on Node 24.
    - **images** hadn't run yet (it waits for checks). The web image builds here as CI builds it (`next build` compiles in 42 s), and that build stage also makes the api, collab and runner outputs.

  - **Green on GitHub** since `47b3e71` (2026-11-05).
  - **End-to-end tests in CI** (2026-11-06): `.github/workflows/e2e.yml`, apart from CI so a flaky run can't hold it up. `docs/ci.md` covers it.
    - It starts the dev infrastructure on one runner, builds the sandbox's base image (sharing a cache with the `images` job), migrates and seeds, starts the dev servers, compiles the pages the tests open, and runs `scripts/e2e-ci.mjs`.
    - **42 suites:** 20 for the runner, collab and the API, and 22 in the browser. They need neither the full image, nor a paid AI key, nor real GitHub. 39 of them passed together on GitHub on 2026-11-06, in 15 minutes, with `new-room` needing its one retry. The 3 for recording and the AI's review have only passed here so far.
    - **Failures** become annotations on the run, with a table on its page; logs and screenshots are kept as artifacts.
    - **Found on the way:**
      - suites run back to back trip the 10-a-minute sign-in limit, so the script clears only those counters in the dev Valkey before each suite (the limit itself stays, and `auth-flow.e2e.mjs` checks it);
      - the browser tests load Playwright from `spikes/s1-editor`, which the root install doesn't install, so the workflow installs it;
      - `isolation.e2e.mjs` flagged the read-only template cache (`cc-dev-warm`), and now allows it;
      - `apps/collab/test/collab.e2e.mjs` started in the first spike and expected files E2ETST no longer has. It now makes its own disposable rooms, and it's in the list: 15 checks, including the only ones for a foreign site's connection, a signed-out visitor, and edits surviving everyone leaving.
  - **Red again (2026-11-20), fixed here, waiting for the next push.** Read from the run's annotations on GitHub:
    - **security:** Trivy found `basic-ftp` 5.3.1 (HIGH) in the Evals tool's promptfoo (`sandbox/image/promptfoo/package-lock.json`), through proxy-agent's FTP support. Its lockfile is refreshed to proxy-agent 8.0.3, which brings basic-ftp 6.2.6; nothing else in `package.json` changed, and npm 11.19.1, the image's, left out 19 optional peers the old lockfile had. Checked as the Dockerfile installs it (`npm ci`, then promptfoo 0.125.1 starts), and Trivy over the folder is clean. The images take it at their next rebuild. The rest of the repo was clean, apart from `.trunk/tmp`, which git ignores.
    - **checks:** `sandbox/agent/src/git-log.test.ts` timed out now and then. The reflog watcher only looked at the file when it changed, so a commit made in the moment between starting and its first look was never seen. It now also takes one look an interval after starting (`git-log.ts`). 27/27, run repeatedly.
    - **e2e, `apps/api/test/prompts.e2e.mjs`:** the suites before it used up test1's AI limit in the dev Valkey, so its first column was refused. It clears that account's AI counters after signing in (29/29 with the counter filled first).
    - **e2e, `apps/web/test/analysis.e2e.mjs`:** the page could ask the AI before the stand-in model's routes were set. They're set right after signing in, then the page reloads (24/24).
    - **e2e, `apps/runner/test/automation-subflows.e2e.mjs`:** the deepest nesting ran out of memory on CI's 768 MB sandbox, which killed the whole run. A flow calling another now first checks the sandbox's memory (its cgroup's limit, less what's in use, not counting cache) and says plainly when there isn't room for one more engine (about 160 MB), instead of being killed (`host.mjs`). The test accepts either the depth limit or that message.
    - **e2e, `apps/web/test/editor.e2e.mjs`, a real bug:** the command palette kept its groups in a fixed order while you typed, so "Follow" ran Open Flow, a weak match from the Room group, ahead of Follow someone…. cmdk sorts the rows inside a group but never the groups themselves (it looks a group up by an id the group doesn't carry). Typing now lists every command in one list, best match first, and each search starts scrolled to the top, where that match is; the empty palette keeps its groups (`command-palette.tsx`). 17/17, and looked at in light and dark.

  Still to do:
  - the workflow's first run on GitHub.
- ✅ **Cutover from v1** (2026-12-27): v2 starts fresh.
  - **Its database:** the address in v1's settings no longer exists (no DNS record for the Atlas cluster), so there were no accounts, rooms or chats to move. Its folder of rooms held one empty file.
  - **Deleted:** `client/`, `server/`, and v1's `Dockerfile`, `docker-compose.yml`, `docker-compose.dev.yml` and `ruff.toml` at the root. The last commit with them is `448eeaf`.
  - **Its settings file,** which git never had, was kept on the owner's machine until they had changed the secrets in it, and then deleted (both 27 December).
  - **Sign-in:** the code that took v1's PBKDF2 passwords is gone (`packages/auth/src/password.ts`). No account used it.
  - **Tests:** auth 39 unit tests, `wrong-passwords` 21/21, `account-security` 32/32 and `auth-flow` 11/11.
- ✅ **Text that tells an AI what to do** (2026-12-28): written on the assumption that a model may obey it, and tested with one that does. What people need to know is in [ai-security.md](ai-security.md).
  - **A hole found first:** a file could hold `</active_file>`, and what came after it read as the person's own message. Only some kinds of section were guarded, by changing their text.
  - **Sections that can't be ended from inside** (`apps/api/src/ai/context.ts`): both tags carry a mark made from the text with a key of the process, so the text stays as it was written and a mark seen earlier is no use. The agent's results have the same, with a new mark each time (`agent-runner.ts`), and a long one is cut in its outputs, never in its tags.
  - **Finding it** (`packages/contracts/src/steering.ts`): orders to ignore one's instructions, to be something else, to keep it from the person, or to give the prompt away; the marks of models' own conversations; letters no font draws, long rows of characters without a width, and text turned backwards. Files for agents (`AGENTS.md`) may speak to them.
  - **Where it's looked for** (`apps/api/src/ai/steered.ts`): everything that goes with a question, but not what the person wrote. The stream says where it is before the answer starts (`steered`), and the panel shows it (`tools/ai/steered.tsx`) until the person says it's fine, which their browser remembers.
  - **The agent** (`agent-auto.ts`, `agent-risks.ts`): asks before every step but reading once such text has been read. Whatever it may do, it asks about an address nobody mentioned, packed code, a script straight from the internet, install scripts, orders to other agents, and a step inside a code block. The card says why.
  - **Answers' links** (`answer-links.ts`): the site is shown beside the text, and an address long enough to carry something from the room isn't a link.
  - **People's own agents** get a note beside what they read (`mcp.controller.ts`).
  - **Found on the way:** the secret shield's check of the chat had never posted its message, so it couldn't fail. It does now, and passes.
  - **False alarms:** none in 14,499 files (this project and the README and changelog of every package it installs), but for our own files about this.
  - **Tests:** `apps/api/test/ai-tricks.e2e.mjs` 22/22 and `apps/web/test/ai-tricks.e2e.mjs` 21/21. Unit tests: `steering.test.ts`, `steered.test.ts`, `context.test.ts`, `agent-risks.test.ts`, `agent-runner.test.ts`, `answer-links.test.ts` and `agent-auto.test.ts`.
- ✅ **No AI is shown a secret** (2026-12-27): keys and passwords are swapped for marks before anything goes to a model, and put back when the AI edits the file they came from. Before, some ways of asking took out what looked like a key, and others sent it: the open file was one.
  - **Everywhere:** the AI panel and its agent, suggestions, the Prompt Playground, interview reviews, "Ask the codebase", Werk, automations, the sandbox's AI gateway, and people's own agents over MCP. A provider only takes a request the shield has been over (`Shielded`, a type), so a feature that forgets doesn't compile.
  - **What it hides:** the values in the room's `.env` and key files and its automations' connections, wherever they turn up; what looks like a key; and a secret found once in a request, everywhere else in it. Ordinary settings (`PORT=3000`) stay.
  - **Marks** (`HIDDEN_SECRET_3F9A21BC`) are the same for the same secret in a room, and say nothing about it. One is put back only in a file that has that secret already, so the AI can't be talked into moving a key.
  - **When the room's files can't be read,** nothing is sent, and the person is told.
  - **On screen:** "2 secrets kept from the AI" under an answer, with their names.
  - **Where:** `packages/contracts/src/secrets.ts` (one set of rules, also used before a push to GitHub), `apps/api/src/ai/secret-shield.ts` and `secret-shield.service.ts`, `apps/api/src/ai/gateway.ts` (tool calls kept back until they're whole), `apps/web/components/room/tools/ai/hidden-secrets.tsx`. Why it's so, and what it can't do: `docs/adr/0012-secrets-and-ai.md`.
  - **Tests:** `apps/api/test/secret-shield.e2e.mjs` 29/29 (what a stand-in model really received, every way in), `apps/web/test/secret-shield.e2e.mjs` 17/17, unit tests for the rules, the marks and the gateway. Not tried with a real model: whether one always copies a mark exactly isn't known; one that's changed stays in the file as it is.
- ✅ **Code, chat and keys encrypted in the database** (2026-12-27): with `DATA_KEY`, which the database never has. A stolen backup or copy shows names and lists, not anyone's code. [ADR 0013](adr/0013-encryption-at-rest.md) has the reasons, what it costs and what isn't covered.
  - **What:** live documents (every edit and snapshot), checkpoints, imported files, chat, the words notifications quote, AI traces, GitHub tokens, organisations' AI keys, automations' connections, variables and webhook tokens, and webhook signing secrets. The variables weren't encrypted at all before.
  - **The vault (`packages/db/src/vault.ts`):** AES-256-GCM with a key for each room and kind of thing, and compressed first. The columns' types take only what it sealed (`sealed-columns.ts`), so code that forgets doesn't compile. Both services get it with their database (`handle.vault`).
  - **Keys kept for people** go through `SecretBox` (`apps/api/src/vault/secret-box.ts`), which also opens what `BETTER_AUTH_SECRET` sealed before.
  - **Changing the key,** and encrypting what was there before: `reseal.ts` lists every place, and `reseal.service.ts` goes over them 15 seconds after the API starts and then daily, one API at a time. A row someone changes meanwhile is left for the next pass.
  - **Starting:** `data_keys` (migration 0025) remembers the ids of the keys in use. The API and collab don't start without one of them, nor without any in production (`data-keys.ts`). The migration runs before the services, as always.
  - **Chat search** opens messages 500 at a time, up to 10,000, then the panel offers "Look further back".
  - **Admins** see it in Instance admin → Health, "Code and keys": which key is in use, and whether an older one is still needed.
  - **On the development database:** 1,237 things sealed in about half a second, and its checkpoints went from 30 MB to 18 MB.
  - **Settings:** `DATA_KEY` in `.env.example`, Compose (required), the Helm chart (generated, and kept after an uninstall) and CI.
  - **Tests:** `apps/api/test/vault.e2e.mjs` 16/16, on a database of its own: every table read as a thief would, before and after; servers that must refuse to start; a key changed with servers running; a row changed meanwhile. Unit tests in `apps/api/src/vault/`, one of which compares the list of places with the schema. The suites around chat, checkpoints, traces, exports, interviews, automations and GitHub pass with it on.
- ✅ **Files and recordings encrypted in the object store** (2026-12-27): images, PDFs, other binary files and interview recordings, each with a key of its own from `DATA_KEY` ([ADR 0013](adr/0013-encryption-at-rest.md)).
  - **One way in:** `RoomFiles` (`apps/api/src/blobs/room-files.ts`) seals and opens. The API's code can't get at the store without it.
  - **The runner has lost the store's keys.** It sits beside rooms' code, so it now asks the API (`runner-files.controller.ts`) with a token for one room's files, and asks again while the API is starting (`apps/runner/src/stored-files.ts`). Compose and the Helm chart no longer give it `S3_*`.
  - **What was there before,** and a changed key: `reseal-files.ts` goes over the store after the database, leaves other installations' files alone, and later only looks at newer ones (`data_keys.files_done_at`, migration 0026). On the development store, 31 files were sealed as the API started.
  - **Deleting a recording** now holds its row while the bytes go, so one being sealed again meanwhile isn't written back.
  - **Tests:** `vault` 18/18 (now with a bucket of its own), `blobs` 29/29 in `apps/api/test` and 8/8 in `apps/runner/test`, unit tests for both sides. The suites around exports, deletions, recordings, forks and "When did it break?" pass.
  - **Found on the way:** Docker Desktop's port forwarding can swallow an answer that comes before a big upload has finished, so refusing a file over 20 MB sometimes hung in the test. It isn't the app: from inside Docker's network it answered every time.
- ✅ **Interviews encrypted in the database** (2026-12-27), and webhooks' addresses, which was the last of what [ADR 0013](adr/0013-encryption-at-rest.md) set out to cover.
  - **What:** the bank's questions, right answers, hidden tests and criteria; each sitting's own copy of them and the AI's review; candidates' answers; what each test printed; interviewers' scores and notes. Titles, names, marks and recommendations stay readable, as lists sort by them.
  - **One place opens and seals them:** `apps/api/src/interviews/interview-vault.ts`. The columns are `sealedJson` and `sealedText` (`packages/db/src/sealed-columns.ts`), so a query that forgets doesn't compile. That's how the organisation export's use of webhooks' addresses was found.
  - **Asking a question** used to be added by the database itself. Now `changePaper` reads and writes the paper with its row held, so questions asked at the same moment are all kept, their criteria too (those could be lost before).
  - **One that can't be opened** is still listed, saying so, and never written over.
  - **What was there before** was sealed as the API started, like everything else: no migration.
  - **Webhooks' addresses:** with Slack and Discord the address is the key to post. Admins still see it.
  - **Tests:** `apps/api/test/vault.e2e.mjs` 18/18 now reads every interview table as a thief would and changes the key under them; `interview-papers` 113/113 asks three questions at one moment; unit tests in `interview-vault.test.ts`, `reseal.test.ts` and `vault.test.ts`. Every interview suite passes with it on, in `apps/collab/test` and in a browser, and so do the webhook, export and AI review ones.
- ✅ **Warnings as a key is about to get out** (2026-12-27): the person is told at the moment it matters, and decides.
  - **In code:** a key is underlined and listed in Problems, found by its shape or because the room's `.env` has that value. Pasting one says so at once. `Ctrl+.` offers **Move it to .env**, which adds the setting, makes the code read it in the file's own language (20 of them), and keeps `.env` in `.gitignore`; or **Not a secret**, which adds `gitleaks:allow`. In code that runs in a visitor's browser there's no move, only the reason a key can't be kept there. A `HIDDEN_SECRET_…` mark an AI left behind is marked too.
  - **In chat and comments:** asked before it's sent, with **Hide it and send** or **Send it as it is**.
  - **Making a room public:** the files with keys in them are listed first, each opening at the key.
  - **GitHub:** commits and new repositories now leave out new private files (`.env`, keys) and whatever `.gitignore` names, and say which. Before, `.gitignore` wasn't read, so `.env` was in the list.
  - **Programs get the room's `.env`:** Run, Tests and Debug set what's in the `.env` beside the file and in the folders above, so moved keys work without a library. What the sandbox sets already stays. The dev server and terminals leave it to the framework, as usual.
  - **A bug found on the way, fixed:** Stop didn't end a program that ignores `Ctrl+C`. The file with the process's number held a `$` instead (`plans.ts`).
  - **Where:** `packages/contracts/src/secrets.ts` (`secretsInCode`, `secretsToPeople`) and `env-file.ts`; `apps/web/components/room/secrets/`; `source-control/left-out.ts`; `giveEnv` in `apps/runner/src/plans.ts`.
  - **What it doesn't do:** look at files nobody has open (making a room public and committing do), hide `.env` from a public room's visitors, or go over chat that's already sent.
  - **Tests:** `apps/web/test/secret-warnings.e2e.mjs` 33/33; `runner` 28/28 (a program that ignores `Ctrl+C` is stopped, and gets `.env`), `debug` 51/51 and `judge` in `apps/runner/test`; unit tests for the rules, the 20 languages, `.env` and `.gitignore`. The suites around chat, comments, Problems, public rooms, members and GitHub pass.
- ✅ **Security review** (2026-12-27): every way in read as an attacker would, and tried on a running app where it was in doubt. The list of what was found, and what it didn't cover, is in `docs/security.md`.
  - WebSocket requests: `apps/api/src/realtime/upgrades.ts` (`guardUpgrades`, first in `main.ts`; `upgradeUrl`; `acceptSocket`), and the same in the runner's `server.ts`. Node hands such a connection over with nobody listening for its errors, and an error nobody listens for ends the process; so did `new URL("//")`. The broken address went through Caddy too, tried with a throwaway one. Socket.IO takes WebSockets only, as the browser asks for.
  - Previews: `apps/api/src/runner/preview-path.ts` judges a path by where the URL parser takes it, for previews and for API Studio's calls to the sandbox; `requestUrl` in `apps/runner/src/preview.ts` checks again.
  - Requests from other websites: `SessionGuard` checks the Origin of everything that isn't a read.
  - The AI's pictures are links (`ai-markdown.tsx`), the password reset's limit is on the address Better Auth really has (`packages/auth/src/index.ts`), and the Helm chart's edge keeps `/api/internal` in, as Compose's does.
  - Tests: `apps/api/test/upgrades.e2e.mjs` 34/34 (an API, a collab server and a runner of its own), `preview-paths.e2e.mjs` 17/17, `route-access.e2e.mjs` 17/17 (now with other websites' pages), `api-limits.e2e.mjs` 14/14, `apps/web/test/ai-summary-chat.e2e.mjs` 15/15, and unit tests for the paths.
  - The packages' published problems were looked up with osv-scanner; the updates wait for the owner (`docs/pending.md`).
- 🟡 **A check of the whole code** (from 2026-12-29): every file read, and each doubt made to happen on a running app before it's fixed. What could happen and who could do it is in `docs/security.md`; how each was fixed is here.
  - **What a preview reaches.** The runner now knows which ports a room's own programs opened (`apps/runner/src/preview-ports.ts`): what CodeChatter starts in a sandbox carries a mark, `CC_SERVICE`, and whatever carries it is out of reach for someone who may only look. The API says in its service token whether the person may run code. The automations' worker also asks for its run's token, so another program in the sandbox can't question it.
  - **Odd answers.** A status or header Node refuses to pass on, a notebook document that isn't one, a page packed to a thousandth of its size: each is caught where it's read. Leaving a preview half-way ends the request in the sandbox too.
  - **Slow patterns.** Six places read some texts again from every character, so one room's data could hold the whole process for seconds: a page's `<head>`, MySQL's XML, MongoDB's answers, hidden tests' output, table names in SQL, a review's signals. They go through once now.
  - **Rooms and the sandbox.** Output of kernels and language servers is kept up to a limit; edits made while a sandbox starts reach it; two people pressing Run at once no longer leave a run nobody can stop.
  - **Interviews.** Checkpoints are listed and opened from the time the interview started, for anyone but its interviewers (`checkpoints.service.ts`). An assessment's maker is asked for again as a member of its organisation. The candidate's role is written in one transaction with the interview's own row held, so ending and joining can't cross. Invitations are counted for each person (`mail/invitation-limit.ts`), organisations' too.
  - **After signing in** (`apps/web/lib/safe-return.ts`): a browser drops tabs and line breaks from an address, so `/\t/evil.example` was another site. The address is read as a browser reads it now.
  - **An AI's thinking** is taken out of an answer by hand, not by an expression that looked for its end again from each `<think>`.
  - **A room's edits** are found by an index made for it (migration 0037): the activity page, the AI's "what changed" and deleting an account read the whole edit log before.
  - **Previews of Flutter and Django** (found with Flutter): their servers compare a page's address with their own and refused the preview's. The preview gives its own page's address as the program's, `http://localhost:PORT`, for WebSockets, Flutter's reloads and Django's forms. Any other page's goes on as it came, and is refused as before.
  - **Messages from browsers** to the live-document server are read as unknown data (`browser-message.ts`). An id that can't be turned into text ended the whole process before.
  - **Rights that go while someone connects.** Collab and the API's sockets remember for a while whose rights or sign-in ended, and look there once a connection is open (`revocation.ts`, `live-sockets.ts`).
  - **Many files.** Where a file is in the tree comes from an index kept beside the document (`packages/workspace-model/src/places.ts`). Listing 20,000 files of one name took 50 seconds before, and 1,500 files made by a program held the runner for 77. A file rewritten under a name with other capitals no longer gets a second copy.
  - **Starting automations and pipelines.** What's learnt from a slow call is written as a patch in the database, and only while the entry is there and still says what it did (`patchSettingEntry` in `rooms.repository.ts`): turning a flow off while it starts, or changing a connection while it's tried, is no longer undone. Each room has a line of its own (`common/room-lines.ts`), 25 rooms at once.
  - **A waiting run's address** is `/api/hooks/automations/resume/ROOM.MARK/RUN/TOKEN` (`resume-address.ts`). The API checks the mark, so a made-up address doesn't start the sandbox. Addresses from before still work, but may wake a stopped sandbox only five times a day.
  - **What a look can open.** DuckDB takes a table it doesn't know for a file of that name, so a preview, which needs no right to run code, could read any JSON, CSV or Parquet file in the sandbox. DuckDB now opens only what's in `/workspace` for a look, and neither it nor SQLite follows a link that leads out of it (`duckdb.ts`, `sqlite.ts`). `look-only` 13/13, 9 of them before.
  - **An interview's room is never public:** a CHECK on the rooms table says so (migration 0040, which first takes back any that were), and the API and the room's menu say why. `interviews` in `apps/collab/test` has a check for it.
  - **The dev stack's ports** (`infra/compose.dev.yaml`): Postgres, Valkey, the object store, the mail's page, LiveKit's own port and Ollama listen on 127.0.0.1. Caddy and a call's media stay open, for a phone on the same Wi-Fi.
  - **Large bodies** (`apps/api/src/common/large-bodies.ts`). The few routes that take more than 1 MB ask first who's sending: three at once for a person, and one that stops arriving is given up after 30 seconds. A delivery from GitHub is parsed once its signature is right, not before.
  - **One person's share of collab** (`apps/collab/src/extensions/limits.ts`): 1 MB read before they've said who they are, 64 MB in one message, 128 MB waiting for them, and a third of the server's time in half a minute. Past that they're disconnected, and may come back. Between two costly messages others get their turn.
  - **The secret filter** (`packages/contracts/src/secrets.ts`) had patterns that tried every place to split a run of letters: 100 KB of the right text took 6 seconds. Each run is gone through once now, and the API gives a look two seconds in all (`secret-shield.ts`).
  - **The socket** (`realtime/flood.ts`, `typed-input.ts`): chat messages and runs count towards `API_RATE_LIMIT`, 5,000 messages in ten seconds end a connection, and what's typed into a program that doesn't read is dropped past 4 MB. `floods` in `apps/api/test` 26/26, 13 of them before.
  - **Counting guests** goes by network (`addressKey`, /64 for IPv6) for the demo, interviews and the sign-in page's lookups.
  - **Output nobody reads** (`apps/runner/src/slow-reader.ts`, `apps/api/src/realtime/pass-on.ts`). A terminal's program is held back once 1 MB is waiting for the browser, and so is whoever types once 1 MB is waiting for the program. What several people get at once (a debugger, a language server) can't wait for one of them: past 32 MB that one is disconnected. A preview's answers wait in the sandbox, whose agent has two new messages for it (`tcp_pause`, `tcp_resume`); with an agent from before, a connection ends at 64 MB. Uploads go at the pace the sandbox takes them. Two bugs went with it: a download read slowly arrived cut short once the sandbox's server had closed, and one large download made everything else in its room wait 2 to 9 seconds (5 to 32 ms now). `apps/runner/test/slow-reader.e2e.mjs` (12 checks).
  - **Our own servers, locked down** (2026-12-31). In the production Compose file the web app, the API, the live documents, the runner and the migrations run as in the Helm chart: a system they can't write to, no capabilities, and no way to gain more. Checked with the production images: someone signs up, makes a room and runs code in it. The chart's edge sends the headers Compose's does (no other site can show the app in a frame, HTTPS stays HTTPS), and `scripts/test-helm.mjs` checks it.
  - **One stray failure** no longer ends the API: it's logged, as the runner and the live documents already did.
  - **Scripts stay executable.** When GitHub couldn't say which files are executable, a commit from a room took that away without a word. Now nothing is committed, and it says so (`source-control.e2e.mjs`, 56 checks).
  - **Work for nobody.** A model's answer, a search in When did it break? and a request of API Studio end once the person has left, also if they left before the work began (`common/when-gone.ts`). The AI's agent says that tests failed when their connection is lost, rather than waiting for ever.
  - **Tests:** `preview-doors` (14) and `table-previews` (10) in `apps/runner/test`, `interview-access` in `apps/api/test` (14; 6 of them passed before), `interviews` in `apps/collab/test` (84), unit tests beside the code, and the suites of everything touched: automations (79), databases (58), judge, language servers (13), Werk (21). For messages and files: `odd-messages` in `apps/collab/test` (19; 17 before the fix) and `many-files` in `apps/runner/test` (8; 5 before). For starts: `automation-starts` in `apps/api/test` (18; 12 before), and all of the automations' and pipelines' suites.
  - **What a page in the room's browser says of itself** (`page-said.ts` in `apps/web/components/room/browser`) is checked before anything is drawn from it; one odd message had taken the whole room's screen down. In the bridge (`preview-bridge.ts`), a form with a field named "id" no longer empties Elements, nor a cookie with a stray % Application. `room-browser` 39/39 (14 of 18 before, where it stopped) and `preview` 22/22 in `apps/web/test`, and `page-said.test.ts`.
- ✅ **Testing and security tools** (2026-12-28), the owner's two lists. How to run each: [testing.md](testing.md).
  - **Made-up inputs:** fast-check in `packages/contracts`, `packages/workspace-model`, `apps/api` and `apps/runner` (`made-up.test.ts`); Hypothesis for the sandbox's Python (`sandbox/image/tests`), which also reads each made-up `.env` with Run's own reader and compares.
  - **Scanners** (`scripts/security/scan.mjs`): Gitleaks over every commit, OSV-Scanner on every lockfile, pip-audit on the sandbox's Python, Semgrep on the code. What's known and fine is in `accepted.mjs`, each with its reason.
  - **The running app** (`scripts/security/running-app.mjs`): Schemathesis on the REST API, OWASP ZAP looking at 44 pages and attacking 14 requests, and k6 with 40 people, after which the script counts what's really there.
  - **Rights:** `apps/api/test/room-rights.e2e.mjs` lists which right each of a room's 137 routes asks for. It starts the API with the rights check answering with its question instead of a verdict (`stop-at-rights.mjs`), so a route that asks nothing shows.
  - **Real dependencies:** Testcontainers gives `apps/api/src/containers/database.container.test.ts` a Postgres and a Valkey of its own.
  - **Checking the tests:** Stryker on what decides rights, limits and secrets (contracts 74% → 88%, API 75% → 87%), mutmut on `pipeline.py` (93%, with the 23 plain tests it didn't have before). Under 85% fails.
  - **Mistakes found and fixed:**
    - a glob such as `*a*a*a*b` for which files start a flow held the API for seconds: `globs.ts` follows a name through the pattern once;
    - two folders moved into each other at once vanished from the tree, and a node written by a program with no name or half a character broke it (`model.ts`);
    - bodies that are too big, broken or in an unknown encoding, and text with a NUL, were 500s (`problem.filter.ts`);
    - twelve requests at once turned one flow on twelve times, and could pass the limits on variables and connections: the limit is now checked in the UPDATE itself (`addSettingEntry`);
    - the REST API's description left out 409, 413 and 503, and allowed paths the API refuses;
    - the API relied on the web server in front for `X-Content-Type-Options`;
    - Edit fields took a field called `__proto__`; a pasted cURL command lost a backslash and new line inside quotes; a picture's address broke on half a character;
    - in `pipeline.py`: an id with a new line after it passed, a NUL in a command and `retry: 1.5` ended the run halfway, and `.env` values were trimmed by other rules than Run's.
  - **Also:** GitHub's actions pinned to commits, npm packages three days old at least, packages from odd places refused, and `AGENT_RATE_LIMIT` as a setting.
  - **Found while running the rest again:** deleting a file from the keyboard in Files lost the keyboard's place; it now goes to the row that takes its place (`files` 10/10).
  - **From GitHub's slower machines:** a published page's pictures stayed open for up to 10 seconds after the page was taken back or its organisation closed public pages; now they close with it. Three tests looked too early or wrote a page in halves, and CI waits for collab before it starts.
  - **Not used:** PIT and jqwik are for Java, which the project doesn't have.
  - **In CI:** scans in the `security` job; a fifth end-to-end machine for the running app; mutation tests on Sundays (`mutation.yml`).

## 11. Advanced features 🟡

### The lakehouse ✅

**What:** the open-source tools Databricks is built on, in the room: **Apache Spark** to process data, **Delta Lake** for tables with versions, and **MLflow** to track experiments. Databricks itself is a paid cloud service that can't run in a room. This is its way of working, not its product: there are no clusters, jobs or Unity Catalog, and Spark runs on one machine.

- **In notebooks and scripts:** `from lakehouse import session` (`sandbox/image/lakehouse.py`) gives a Spark session set up for a sandbox: its heap fits the room's memory, it listens only on this machine, and Delta Lake is on. A room under 650 MB is told what to change. Tables and MLflow runs stay in the room's home (`~/lakehouse`), so they outlive the sandbox, and big files don't sync into everyone's editor. Spark keeps its list of tables in memory, so each new session lists them again from disk.
- **The tool (`tools/lakehouse/lakehouse-tool.tsx`, `POST /api/rooms/:id/lakehouse`):**
  - **Tables:** rows, columns, size, and every version with what made it. Any version opens, which is Delta Lake's time travel, and a preview can go to Explain this data.
  - **Experiments:** MLflow's runs side by side, with whatever settings and results any of them logged.
  - **It doesn't start Spark,** which takes most of a minute on one CPU. `sandbox/image/lakehouse_info.py` reads tables with DuckDB's Delta extension, each history from the table's own commit log, and runs through MLflow's client, in about a second.
  - **"Open an example notebook"** goes from messy data to clean tables (bronze, silver, gold), changes one and reads the old version, and logs runs.
- **The image:** the full image only, as Spark needs Java: pinned by hash (`sandbox/image/lakehouse-requirements.txt`), in a folder Python looks in last so it can't change what the room's Python imports, with Delta Lake's jars checked by SHA-256 so nothing downloads at run time. It adds about 1.2 GB. A room on the base image is told to choose the full one.
- **Limits, measured:** at 768 MB and one CPU, Spark and Delta Lake peaked at 699 MB of 768 in a throwaway container, which is tight beside a notebook kernel. The default `SANDBOX_MEMORY_MB` is 768, and it's 2048 on this machine, where the example notebook takes about a minute. On one CPU Spark is slow, and it's for learning and small data, not big jobs.
- **Who may:** needs `code.run`, and isn't for interview rooms. A table's name has to be a folder directly in the warehouse.
- **Found by testing it twice in a row, and fixed:**
  - **Deleting a notebook left its kernel running,** and with Spark in it, that held 600 MB until the sandbox stopped. The next notebook's Spark was killed for lack of memory, which looked like a notebook that's stuck. Kernels now stop when their file is deleted, or a folder holding it is (`notebooks.ts`, tested in `notebooks.e2e.mjs`).
  - **A room short of memory now gets a reason:** `session()` checks what's free, says what to stop, and sizes its heap to fit.
  - **A write killed before its first commit** left a folder that stopped Spark starting in that room at all. It's now skipped, and the tool says what's wrong with it.
  - **The tool looks again each time it opens,** as a notebook changes things while it's closed.

**Not included:** a connection to a real Databricks workspace (in `docs/pending.md`), MLflow's own web page (`mlflow-skinny` doesn't have one), and tables going with a room when it's forked, as they're in its home and not its files.

**Tests:**
- `packages/contracts/src/lakehouse.test.ts`
- `apps/runner/test/lakehouse.e2e.mjs` (32 checks on the full image, inside the jail with no network: Spark, changes, an old version, a new session finding a table, MLflow; what the tool reads; names trying to leave the warehouse; nothing landing in the room's files)
- `apps/web/test/lakehouse.e2e.mjs` (24 checks in a browser, with the real example notebook and only one failure stood in for: the numbers at the old version are checked)
- `a11y.e2e.mjs` includes the tool with a table and runs

### The Flow: datasets and recipes on a chart ✅

**What:** a Flow tool that shows a room's data as Dataiku does: datasets as boxes and the recipes that make them as circles, joined by arrows, with what ran, warned and failed lit up on it. It's the owner's "Dataiku jaisa", without being a copy of Dataiku, a paid product: underneath it's a real **dbt project** in the room's files, which **dbt Core** reads and builds on **DuckDB** in the sandbox. So a project made here runs anywhere dbt does, and `dbt build` works in the room's terminal, and the tool sees what it did.

**What it does:**
- **The chart:** comes from dbt's own manifest, laid out by dagre, drawn by React Flow, in `components/flowchart/flowchart.tsx`, which Pipelines and Automations are to use too. Each thing on it is a real button, which says what it is, how it went and what it's made from to a screen reader.
- **Building:** everything, or one dataset with what it's made from, or with what's made from it. It carries on if the tool closes, shows each step as it happens to anyone who has the tool open, and can be stopped.
- **A dataset:** its rows (with Explain this data), a profile from DuckDB (empty values, distinct values, range, average, commonest values), and its checks.
- **Checks, for data quality:** dbt's own tests. Those in YAML are shown in plain words, and new ones are made from the screen, each as one SQL file in `tests/`. A file can't clash with what a project's YAML already says about a dataset, which dbt refuses, and removing it is deleting it. A check that fails holds back what's made after it, a warning doesn't, and the rows that broke it can be read.
- **Recipes:** filter, group and join, chosen from the data's real columns, or blank SQL or Python. Each is a file written as anyone would write it, and the tool opens the code of any recipe. A CSV of up to 2 MB can be added as data.
- **AutoML:** "predict a column" is a Python recipe using **FLAML**: choose the column, what to learn from and how long to try, and it tries LightGBM, XGBoost, random forests and extra trees and keeps the best. It holds back a quarter of the rows, says how it did on those in the build's log, and makes a dataset of every row with its prediction and whether it was held back. On the full image the run goes to MLflow, so it shows in the Lakehouse tool's Experiments.
- **What's out of date:** a dataset whose recipe has changed since it was built, and whatever's made from it.
- **Earlier builds:** the last 20, with what dbt said.
- **An example project** in `orders-flow/`, with one check that warns on purpose.

**Where:**
- **Sandbox:** `sandbox/image/flow.py` (read, build, stop, data), `sandbox/image/dbt` (dbt for the room: what it makes goes in `~/flow` rather than the room's files, and it has no telemetry or version check), `sandbox/image/flow-profiles.yml`, `sandbox/image/flow-requirements.txt` (pinned by hash), a `flow` stage in the Dockerfile, in both images. `sandbox/image/automl-requirements.txt` and an `automl` stage for FLAML and its neighbours, in a folder Python looks in last, so whatever a room installs comes first.
- **Runner and API:** `apps/runner/src/flow.ts`, `POST /rooms/:id/flow`, `POST /api/rooms/:id/flow`; `packages/contracts/src/flow.ts`.
- **Web:** `components/flowchart/flowchart.tsx`, `tools/flow/` (`flow-tool.tsx`, `dataset-panel.tsx`, `new-recipe.tsx`, `model.ts`, `example.ts`), and `tools/data-rows.tsx`, the rows the Lakehouse tool now shares.

**How a build runs:** `flow.py` starts a copy of itself in its own session and returns. That copy runs dbt with its log as JSON, and keeps `~/flow/live.json` up to date, which is what `status` reads, so it's cheap to ask and every viewer sees the same thing. It's asked to stop by a file, as the one asking runs in a jail of its own and can't signal it. A build whose sandbox went away is noticed by its heartbeat going quiet. The tool asks every second while something's building and every 8 seconds otherwise; asking doesn't wake a sleeping room or keep it awake, but a build going on does.

**What was checked, and decided:**
- **Licences:** dbt Core, dbt-duckdb and what they bring, 57 packages in all, are Apache-2.0, MIT, BSD or similar; React Flow and dagre are MIT. elkjs, the other layout library, is EPL or GPL, so it isn't used. FLAML, scikit-learn, LightGBM and XGBoost are MIT, BSD or Apache-2.0.
- **Size:** 180 MB on the images for dbt. `dbt-core-experimental-parser`, a 170 MB program for a parser that's off unless asked for, is left out of the list. 85 MB for AutoML, as it uses the numpy, scipy and pandas the images already have, and XGBoost's CPU build. The dev image is now 3.74 GB and the full one 10.8 GB.
- **Limits, measured:** dbt peaks at about 230 MB, inside a 768 MB sandbox and the jail with no network, and a small project builds in about 5 seconds and is read in about 4 on one CPU. AutoML peaked at about 200 MB training on 2,000 rows. The Flow and AutoML are on the default image, so rooms don't need the full one.
- **dbt v2** is what dbt now suggests for new installs. This stays on dbt Core 1.12: no DuckDB adapter for v2 could be confirmed, and Python recipes need dbt-duckdb (`docs/pending.md`).

**Who may:** needs `code.run` to look and build, as dbt runs the room's code, and `files.edit` to make recipes and checks. Not for interview rooms. A dataset's name, which goes to dbt, can't be a flag or a selector, and has to be one dbt knows before it's read, on a read-only connection.

**Found by using it, and fixed:**
- **All the boxes in one place:** dagre writes each position onto the object it's given, and they shared one.
- **Clicks that did nothing:** React Flow turns clicks off on a node that can't be selected or dragged, and each one's button is how it's selected.
- **"A build is already running" just after one finished:** a build says it's over a moment before it lets go. Building now waits for that moment.
- **A check's form with no column chosen,** when the columns came after it opened.

**Not included:** using a trained model on new rows (in `docs/pending.md`), `dbt deps`, as rooms have no internet for dbt's package hub, and more than one project on a chart: a room with several shows the one nearest the top, and says so. Not tried on the Kubernetes driver, though it uses the same sandbox calls as the rest.

**Tests:**
- `packages/contracts/src/flow.test.ts`, `apps/web/components/room/tools/flow/model.test.ts` (28)
- `apps/runner/test/flow.e2e.mjs` (84 checks on real dbt, DuckDB and FLAML, against numbers worked out in the test: the graph, a build, a Python recipe with pandas, a profile, kept rows, partial builds, what's out of date, recipes that fail, a check holding things back, a build from a terminal, stopping, a build that went away, a project dbt can't read, a recipe that learns a rule, and what a request can't do)
- `apps/web/test/flow.e2e.mjs` (81 checks in a browser with real dbt, two people watching a build, an AutoML recipe made from the form, trained, and checked on rows it never saw and in MLflow, and two failures stood in for)
- `a11y.e2e.mjs` includes the chart, a dataset's rows, profile and checks, a failed recipe, a new one and an AutoML one

### The Research layout: a paper, its PDF and its references ✅

**What:** the owner's "researchers ke liye alag layout". A **Research** layout and a **Research paper** template: the paper in the editor, its real PDF beside it, its references in the side panel, with the notebooks and data it uses a click away. It looks like Overleaf, and two people can write the same paper at once.

**What it does:**
- **The layout** is each person's own, switched in the status bar or the command palette, and remembered for the room. It shows the apps research uses (Docs, Databases, Flow, Lakehouse, Diagrams, Whiteboard) and puts debugging out of the way. Nothing is taken away: the palette still has every tool. A room from the research template starts in it. Arriving at it opens the files, the references and the paper with its PDF, once; after that the room is the person's to arrange.
- **LaTeX** is real TeX Live with `latexmk` and `biber`, in the sandbox's jail with no network, with TikZ, siunitx and journals' classes such as IEEE's and ACM's. Any `.tex` file offers its PDF, in any layout.
  - **Which file to build:** `% !TEX root = ../main.tex` says, as other editors read it; a file with a `\documentclass` is its own paper; otherwise the nearest one that has one (`paper/model.ts`).
  - **Mistakes** come back by file and line, with the line itself, the real error first and what follows from it left out. Pressing one goes there. The last good PDF stays while it's being fixed.
  - **Build as I type** builds after a pause in a person's own typing. Everyone in the room sees the same PDF, within 5 seconds of anyone building it.
  - What a build makes goes in `~/paper`, not the room's files.
- **In the editor:** colours for LaTeX and BibTeX, which Monaco doesn't have, word wrap for LaTeX, and `\cite{` completing from the room's `.bib` files, with who wrote it and when.
- **The References tool:** what's in the room's `.bib` files, as it would read in print, searchable. **Cite** puts `\cite{key}` where the cursor is, or copies it when no paper's open. **Add by DOI or arXiv id** fetches the real BibTeX, gives it a key nothing else has, and says if it's already there by its DOI, however the DOI is written. It shows in the Research layout, or in any room with a `.bib` file.
- **The template:** `paper/main.tex`, `paper/references.bib`, `analysis/analysis.ipynb` (reads the data, fits a line, saves the figure) and `data/measurements.csv`. The paper says to run the notebook until the figure exists, then uses it.

**Where:**
- **Sandbox:** `sandbox/image/latex_build.py`, TeX Live in the full image's Dockerfile, and `cc-jail.c` lets the jail read `/var/lib/texmf`, where Debian keeps TeX's prebuilt formats.
- **Runner and API:** `apps/runner/src/latex.ts`, `POST /api/rooms/:id/latex`; `apps/api/src/references/`, `POST /api/rooms/:id/references/lookup`; `packages/contracts/src/latex.ts`.
- **Web:** `components/room/room-layout.ts`, `components/room/paper/` (`paper-pane.tsx`, `model.ts`), `components/room/editor/latex-language.ts`, `components/room/tools/references/` (`references-tool.tsx`, `bibtex.ts`), and the template in `packages/workspace-model/src/templates.ts`.

**What was checked, and decided:**
- **Only in the full image:** TeX Live adds about a gigabyte, and the default image is under 4 GB. A room from the research template asks for the full image where a server offers both, and a `.tex` file in a room on the base image says where LaTeX is.
- **Limits, measured:** a paper with a bibliography builds in about 5 seconds the first time and under 1 after, peaking at 107 MB, in a 768 MB sandbox on one CPU. A build stops after 100 seconds.
- **The BibTeX reader is our own and small.** LaTeX and biber do the real work; this only shows entries, and can't throw or hang on a half-typed file. A library would have been a new package for little.
- **Who may:** building needs `code.run`, as it runs the room's files. Reading the result needs only `room.view`, and doesn't wake a sleeping room. A lookup needs `files.edit`, is limited to 30 a minute, and only a checked DOI or arXiv id reaches a request, sent only to known hosts, however it's redirected. Not for interview rooms. Shell escape stays off: `\write18` does nothing.
- **Tried for real:** Crossref through doi.org and arXiv, old and new ids, and ones that don't exist.

**Found by using it, and fixed:**
- **Chapters in folders failed:** `\include{chapters/one}` writes `chapters/one.aux` beside what's made, and TeX won't make that folder. Each build mirrors the paper's folders first.
- **A build could miss what was just typed,** as it only waited for the runner to have it, not the sandbox. It now waits for both.
- **A missing package's real error came last,** after "Emergency stop". It now comes first, with those left out.

**Not included:** going from a place in the PDF to its line, other engines such as XeLaTeX, and choosing a citation style from a list (it's a line in the paper): in `docs/pending.md`.

**Tests:**
- `packages/contracts/src/latex.test.ts`, `apps/api/src/references/references.service.test.ts` (7), `apps/web/components/room/paper/model.test.ts` and `tools/references/bibtex.test.ts` (24)
- `apps/runner/test/latex.e2e.mjs` (41 checks with `SLOW=1`, on real TeX Live: a paper with chapters, biber, TikZ and siunitx, a real PDF, nothing in the room's files, what's just been typed, a typo, a missing package, a broken `.bib`, two at once, a journal's class, shell escape, a build that never ends, and what a request can't do)
- `apps/web/test/research.e2e.mjs` (51 checks in a browser: the template, the layout, a real build, a mistake and going to it, as I type, citing, `\cite` completion, adding by DOI with the lookup stood in for, the notebook's figure in the paper, two people, and the code layout)
- `a11y.e2e.mjs` includes the layout with a paper's problems, what LaTeX said and the References tool

### Pipelines ✅ (2026-12-27)

The owner's idea of 2026-11-06: what Jenkins does, in a room. Our own rather than Jenkins itself, which is heavy, and hard to make safe for many rooms. Guide: `docs/pipelines.md`.

- **A file each,** `pipelines/*.yaml`: stages that run one after another, each a command or up to ten side by side; `ask` (someone in the room answers first), `when`, `retry`, `optional`, `timeout`, `keep`, `in` and `env`; and `finally`, which runs whatever happened. The sandbox reads it (`sandbox/image/pipeline.py`, with the PyYAML dbt brings), so there's one reader; `apps/web/public/schemas/pipeline.json` completes and checks it in the editor.
- **A run** goes on in the sandbox by itself, one at a time in a room, with up to ten waiting. Its record and each step's output are files in `~/pipelines`, so everyone's tool reads the same thing, live. The lock is the kernel's, so a run cut off (the sandbox stopped, out of memory) is seen as that and holds nothing up. A step gets the room's `.env` as Run does, the room's own tools, and what started the run.
- **Stop** ends what's running and leaves `finally` to run; again, and that ends too.
- **Files kept (`keep`):** zipped by the sandbox next to the run's record as each step ends, failed ones too, and streamed through the runner and API to whoever may run code. It looks for them without following links to folders, which could lead in circles or through the whole disk, and leaves out any `.env` and whatever a link brings from outside the room. 200 MB a step before zipping, 1 GB a room, the oldest first to go. A step never fails for it: the run says what couldn't be kept.
- **Conditions (`when`):** how the run started, and under `finally` how it went. Plain words rather than expressions, so the file can be checked as it's typed and read by anyone.
- **Several versions of a language (`matrix` and `tools`, 2026-12-31).** The stage's command runs once for each combination of a few values, which it has as variables, and which can name its folder, its tools and what it keeps.
  - `tools` are packages from conda-forge that only that command sees: `cc-tool with python=3.12 -- pytest` (`sandbox/image/cc-tool`), which keeps an environment for each set of them in `~/.cc-tools/with`. It uses `pixi exec`, as the way a room gets its own tools (`pixi global`) has one version of a program at a time. The first use of a Python took 7 to 15 seconds here, and later ones start in a twentieth of a second, with installs off too.
  - They run one after another, unlike `steps`: they share a folder, and a room usually has one processor. One that fails doesn't stop the others, so a run shows every version that's broken.
  - Values are read as text, so `3.10` isn't 3.1, as it is in most CI files without quotes.
- **From outside:** `/api/v1/rooms/{room}/pipelines`, and `cc pipelines` and `cc pipeline`, which follows a run and ends with 1 if it failed. They take a token that may edit and run, and are in the audit log. A token can't answer a stage's question.
- **By themselves:** `on` in the file says what starts one (a schedule, a commit in the sandbox, a commit to GitHub from the room, files, a chat message), and it counts once someone who can run code turns it on, as a file can come with a pull. It's kept in the room's settings, so it works while the sandbox sleeps, and follows the file from the next run. Each time on a schedule is claimed in Valkey, so several API servers start it once. Whoever turned it on is told when it starts failing, once. On and off are in the audit log.
- **The tool** makes the first pipeline from the room's files (JavaScript, Python, Go, Rust, Maven, Gradle), shows each stage and step as it goes, a step's output as it comes, and the runs before. **Ask the AI why** hands it a failed step's command and the end of its output.
- **With it:** a notification can open an app of its room (`?tool=pipelines`), and automations can start when a pipeline fails or finishes. A room with a pipeline that starts by itself is never deleted as unused, and the AI's agent asks before it changes one.
- **Where:** `packages/contracts/src/pipelines.ts`, `apps/runner/src/pipelines.ts`, `apps/api/src/pipelines/`, `apps/web/components/room/tools/pipelines/`.
- **Tests:** `apps/runner/test/pipelines.e2e.mjs` (44, real runs in a sandbox), `any-language.e2e.mjs` there (two versions of Lua, really downloaded) and `pipeline-starts.e2e.mjs` (20, with two API servers), `apps/web/test/pipelines.e2e.mjs` (39, two people), `apps/api/test/public-api.e2e.mjs` (from outside), three screens in `a11y`, and unit tests beside the code.
- **Limits:** the runs are on the sandbox's own disk, so they go if it's made again from nothing. A pipeline that commits, started by commits, would start itself again: the guide says so. A push to GitHub from outside doesn't start one, on purpose: the room still has its old files then.

### Automations, part one: Activepieces' engine in the sandbox, and the chart ✅ (2026-11-08)

**What:** the owner's "n8n jaisa" automations, with nothing paid. A flow is a file in the room (`automations/<name>.flow.json`, in Activepieces' own format), drawn as a chart of boxes and arrows. Running it runs Activepieces' real engine and pieces (MIT) inside the room's sandbox, and the chart lights up step by step: what ran, which branch was taken, what failed, and what each step took in and gave out.

**Why it's built this way.** Four ways were tried (2026-11-07), as the owner doesn't want anything paid:
- **n8n itself:** its licence only lets it be given to others free of charge for non-commercial purposes, and its `.ee` files need a paid one. Its features are the checklist. Nothing of it is copied, except that its permissively licensed packages may be used: `@n8n/tournament` (Apache-2.0), `@n8n/codemirror-lang`, `-html` and `-sql` (MIT), `@n8n/json-schema-to-zod` (ISC) and `@n8n/rules-engine` (MIT).
- **Activepieces' builder, embedded:** enterprise only, "From $36k a year".
- **Its free edition as one service for every room:** it works, at 1.4 GB, but refuses a second team project (402), so a flow in one room could reach another's credentials.
- **Its engine and pieces in each room's sandbox** (MIT): a webhook's payload, code steps, a router, a loop, the real HTTP piece and a failing step that carries on, in 1.3 seconds and 176 MB, inside the jail with no network and no Activepieces server. This is the one.

**How the engine is run:** a small host of ours stands in for Activepieces' server.
- It's a socket.io server on `/worker/ws` that checks `auth.connectionToken`, and forks the engine with `AP_SANDBOX_WS_PORT`, `AP_SANDBOX_WS_TOKEN`, `SANDBOX_ID`, `AP_EXECUTION_MODE=UNSANDBOXED` (the room's jail is the sandbox), `AP_BASE_CODE_DIRECTORY` and `AP_CUSTOM_PIECES_PATHS`.
- It emits `rpc` with `{method: "executeOperation", payload: {operationType: "EXECUTE_FLOW", operation}}`, and serves on loopback `PUT /v1/files/:id` (zstd, answered with `x-ap-file-read-url`), `POST /v1/engine/run-logs` and `run-progress`, `/v1/store-entries` and `/v1/worker/app-connections/:name`. What the steps gave comes back through the file.
- Pieces are in `pieces/<name>-<version>/node_modules/<name>`. A code step is `codes/<flowVersionId>/<step>/index.js`, a module exporting `code`. Expressions read `{{step_1.output.x}}` and `{{trigger.output.body.x}}` in schema version 27.

**What it does:**
- **The chart** is the shared flowchart (`components/flowchart`): triggers, code, pieces, routers with their branches and loops with what's inside, each box with its kind and, after a run, how it went and how many times. Selecting a box shows its fields, made from what its piece says it needs, with dropdowns for its choices, and what it took in and gave out on the run being looked at.
- **Editing:** renaming, changing code or fields, the router's tests, "if it fails" (try again, carry on), adding a step after any step, inside a loop or in a router's branch (code, a router, a loop, or any action of any piece), and removing one. It's the room's file, so everyone edits it together, live, and the History, git and search all see it.
- **Running:** "Run it" with JSON for the trigger to hand over. Each step lights up while the run goes on (the engine reports steps only in its test mode, which is otherwise the same run). A run can be stopped. Runs queue, up to 20, and a run stops after 5 minutes by default (15 at most).
- **Runs:** each flow's last runs, with when, how long and who, and any one can be looked at again. Runs belong to the flow's own `id`, so they follow it when the file moves, and a new flow with an old name starts with none.
- **Examples:** 179 for coding, written here (collections found online don't show terms that allow copying them), in 12 kinds: releases, pull requests, code quality, tests and CI, security, issues, deploys, docs and data, notifications, tickets, AI and digests. **80 run here**, with no account: code steps, and real pieces for CSV, JSON (JSONata), XML, crypto, dates, maths, text and the room's own store. The other 99 need a service's connection and the internet, which rooms don't have yet, and the gallery says so on each.

**Where:**
- **Sandbox:** `sandbox/image/automation/` (`package.json` and its lockfile pin 44 pieces; `prepare.mjs` writes the manifest of their actions and fields; `host.mjs` is the worker that runs the engine), `sandbox/image/automation.py` (queue, status, stop, runs), and the `apengine` and `automation` stages of the Dockerfile, which take the engine from Activepieces' image by digest.
- **Runner and API:** `apps/runner/src/automations.ts`, `POST /api/rooms/:id/automations` (needs `code.run`, not in interviews; looking at status or runs doesn't wake a sleeping room); `packages/contracts/src/automations.ts`.
- **Web:** `components/room/tools/automations/` (`automations-tool.tsx`, `step-panel.tsx`, `examples-view.tsx`, `examples.ts`, `model.ts`).

**Found by using it, and fixed:**
- **A run could miss what was just typed:** it waits for the sandbox to have it, as LaTeX builds do.
- **Runs belonged to a file's path,** so a flow deleted and made again with the same name showed the old one's runs, and a webhook would have broken on a rename. Each flow now has its own `id`, kept through every edit.
- **An example said it made a safe branch name, and didn't:** the Slugify piece keeps colons and capitals. Running every example and checking its answer caught it; that example is code now.
- **The help under a field was read out as part of its name;** it's now tied to the field with `aria-describedby`.
- **Two older bugs the audit found:** going through the open files with the arrow keys lost focus to the editor, and on a phone the side bar's buttons were squashed below a finger's size once it held every app. Focus now stays on the tabs, and the bar scrolls.

**Tests:**
- `apps/web/components/room/tools/automations/model.test.ts` (24)
- `apps/runner/test/automations.e2e.mjs` (57 checks on the real engine and pieces: code and TypeScript, pieces, routers, loops, a failure that stops a run and one that carries on, retries, the store, a queue, stopping, too long, a flow's runs following its id, a file that isn't a flow or isn't there, paths that try to leave, and another room's token)
- `apps/runner/test/automation-examples.e2e.ts` (every step of all 179 examples checked against what its piece has, and all 80 that run here run on the engine with their answer checked)
- `apps/web/test/automations.e2e.mjs` (48 checks in a browser: the gallery, using an example, two people, a real run lit up on the chart, the other branch, earlier runs, what went in and came out, renaming and changing code, adding code and a real piece and running them, removing, a failure, steps lighting up while running, stopping, bad JSON, a new flow, a broken file, and a phone)
- `a11y.e2e.mjs` includes the tool

### Automations: expressions offered as they're typed ✅ (2026-11-18)

**What:** as in n8n's editor, typing `{{` in any of a step's fields opens a list of what it can be: what each step before this one gives (inside a loop, its item and index too), and, when a run is shown, every field inside them, with a sample of each (`fetch.output.body.items[0].id  a1`). What's typed after the `{{` narrows it, what starts with it first; the arrows move, Enter or Tab puts it in (a `}}` already there is replaced, not doubled), Escape closes the list and nothing else.

**Where:** `components/room/tools/automations/expressions.ts` (`suggestionsAt`, pure) and `expression-input.tsx`, the field every piece and built-in step's text uses (`step-panel.tsx`). The field stays a textbox for screen readers, with the list as its `aria-controls` and the choice its active descendant.

**Tests:** `expressions.test.ts` (with `model.test.ts`, 38: what's offered from the steps before and a run's data, narrowing, names found inside a path coming after, nothing outside `{{ }}`, a closing `}}` replaced, and the steps alone without a run); `apps/web/test/automations.e2e.mjs` (110 checks), adding the list on `{{`, narrowed, chosen with the arrows and Enter, and Escape closing only the list.

### Automations, part two: n8n's editor, our own way ✅ (2026-11-08)

**What:** the owner's "n8n ke saare features", for the editor. n8n's source was read for what its canvas does (its node settings, its right-click menu and its keys); none of its code is used.

**What it does:**
- **Adding anywhere:** a + on every arrow (faint until pointed at or focused), and a + wherever nothing comes next yet: after the last step, at the end of a loop's steps, in an empty branch or loop. Each says where it puts a step ("Add a step at the start of the Big branch of Big?").
- **The step picker:** the basics (code, a router, a loop) and every action of the 44 pieces (1,305), searchable by name or what it does, or browsed by service. The same picker replaces a step (keeping its name, so what refers to it still works) and changes the trigger.
- **The right-click menu and keys** on a box: Open, Rename (F2), Replace, Turn off (D), Add a step after (N), Duplicate, Copy, Cut, Paste after (Ctrl+D, C, X, V), Remove (Delete); the arrows move between boxes, up and down between branches; Ctrl+Enter runs. The keyboard's menu key opens the menu too. A box focused or selected off the edge of the chart is brought into view.
- **Undo and redo** take back one's own changes, not another person's (Yjs' undo manager on the flow's text, tracking only this browser's edits).
- **Copy and paste** give the copy and everything inside it names of their own, and their expressions follow: a copied loop still reads its own item. A step copied goes to the system clipboard as JSON too, for another room.
- **A step turned off** is passed over when the flow runs (the engine's own `skip`), with a dashed border and "Off" on the chart.
- **A note on any step,** shown under its box, and what the flow is for, beside its runs.
- **Data, as n8n maps it:** what went in and came out as a table, as JSON or as its fields; the data of every step before, from the run being looked at, each field with Use, which puts its expression where the cursor was in the field being filled in; and under a field with an expression, what it comes to on that run. Only plain paths are shown; the engine works out the rest.
- **Routers:** every test the engine has (22, by its own names), and and or, more branches and removing them, capitals mattering or not, and running the first branch that matches or each that does. A branch's name is drawn on its arrow, and said with its first step for a screen reader.

**Where:** `components/room/tools/automations/` (`flow-view.tsx`, `step-picker.tsx`, `router-fields.tsx`, `data-view.tsx`, `expressions.ts`, `clipboard.ts`, `step-panel.tsx`, `model.ts`), and `components/flowchart/flowchart.tsx` (labels and + on arrows, + points, the menu, keys, dashed boxes, notes, following focus), whose new parts are all opt-in, so the Flow tool is as it was.

**Found by using it, and fixed:**
- **"Starts with" didn't exist:** the engine calls it `TEXT_START_WITH`, without an S, and an example had the other spelling. It passed because its sample did start that way. Every router example is now run both ways, and every test's name is checked against the engine's.
- **The chart shrank until it couldn't be read** once arrows had room for labels; it now stops at a readable size, and "Show everything" goes smaller.
- **Branch names overlapped** where branches fan out from one router; they now sit at each arrow's end.
- **A step added off the edge of the chart couldn't be seen,** and nothing could be added at the end of a branch when the router was last. Both fixed.

**Left** (in `docs/pending.md`): choosing several boxes at once, sticky notes and groups placed freely, expressions completing as they're typed, and the command bar.

**Tests:**
- `model.test.ts` and `expressions.test.ts` (34: the + points and where each puts a step, branch names, turning off and notes, copying and pasting with names and expressions following, replacing, branches added and removed, the engine's tests, fields and paths, previews, putting an expression where the cursor is)
- `apps/runner/test/automation-examples.e2e.ts`: also every router example both ways, and every test's name
- `apps/web/test/automations.e2e.mjs` (69 checks in a browser, adding to part one's: the picker and searching it, the + at the end of a branch, data put in a field and what it comes to, the engine reading it, the menu's Duplicate, undo and redo, the other person seeing it, Delete, copy and paste from the keyboard with a name of its own, the arrows, N, D and the engine passing over a step turned off, a note, a branch added and removed, the 22 tests, and changing the trigger)

### Automations, part three: trying things ✅ (2026-11-17)

**What:** n8n's ways of trying a flow without running all of it again, on Activepieces' real engine.

- **One step on its own:** "Run this step" on a code step or a piece's action runs only that step, with every other step standing in with what it gave on the run shown (and the trigger with what's to be sent, if it hasn't run). It's the engine's own single-step mode (`stepNameToTest` and `sampleData`). The run is listed as "one step", and the chart lights up only that step.
- **Pinning:** "Pin this output" keeps what a step gave, in the flow's file (`pinned`). When the flow runs, a pinned step doesn't: it gives back what was pinned, so what comes after gets the same data every time and no service is called, which is how a step that needs an account can be tried around before there's a connection. The host does it by standing a code step in for each pinned one. The pin can be edited as JSON, and unpinned; the chart says "Pinned", and each run lists what was pinned. A pinned step tried on its own runs for real.
- **Carrying on from where a run stopped:** a failed, stopped or timed-out run has "Carry on from where it stopped". It runs the flow as it is now with what the first run was sent, keeping what succeeded and not running it again, and starting at the step that didn't: fix the step, then carry on. It's the engine's own resume (`executionType: RESUME`), reading the earlier run's steps from the host. Only a run of the same flow can be carried on.
- **What a run was sent** can be put back in "What to send", to try the same thing again.

**Where:** `sandbox/image/automation/host.mjs` (`withPins`, the step and resume modes), `sandbox/image/automation.py` (checking what can be tried, and from which run), `packages/contracts/src/automations.ts`, `apps/runner/src/automations.ts`, and in `components/room/tools/automations/`: `model.ts` (`pinStep`, `unpinStep`; pins follow a step when it's copied and go when it's removed), `step-panel.tsx` and `flow-view.tsx`.

**Read from Activepieces' source** (MIT, version 0.92.3-hotfix.2): how its single-step mode fills in the other steps (`test-execution-context.ts`), how a resume keeps what succeeded and skips it (`flow.operation.ts`, and the code and piece executors' `isCompleted`), and where it reads an earlier run from (`engine-file-api.ts`).

**Left** (in `docs/pending.md`): running from a chosen step onward, and pinning the trigger's data.

**Tests:**
- `model.test.ts` (35 with `expressions.test.ts`: pinning, the chart, pins going with a removed step and following a copy)
- `apps/runner/test/automations.e2e.mjs` (71 checks on the real engine, adding: one step with the data given and the steps before it not run; the trigger and a missing step refused; a pinned step that would fail not run, its data reaching the next step, and the run saying so; a pinned step tried on its own running for real; a run failing, then carried on once fixed, with the first step not run again and what it was first sent kept; a run that didn't fail, and another flow's run, refused)
- `apps/web/test/automations.e2e.mjs` (78 checks in a browser, adding: one step and only it lit up, pinning, a pinned step not run and the branch following the pinned data, unpinning, using what a run was sent, and carrying a failed run on with the step fixed)

### Automations, part four: built-in steps for data ✅ (2026-11-17)

**What:** n8n's core steps for working on lists of items, written here: **Edit Fields** (set fields, keep only some, take some away; `$item.path` reads from each item), **Filter** (19 tests, keeping what passes or what doesn't), **Sort** (as text, numbers or dates, either way, with empty values last), **Limit**, **Aggregate**, **Summarize** (how many, sum, average, smallest, largest, how many different, joined, overall or by group), **Remove Duplicates**, **Split Out**, **Rename Keys**, **Merge** (one after the other, matched by a field with what to keep, side by side, every pairing), **Compare Datasets** (only in the first, only in the second, the same, and different with which fields), and **Stop and Error**. They're in the step picker under Data, each with its own form, and nine examples use them.

**How:** a built-in step is a code step marked `builtin` in the flow's file. The host writes it as a module that calls ours in the image (`sandbox/image/automation/builtins.mjs`), whatever its code says, so Activepieces' engine works out its inputs' expressions as for any code step, a pinned one gives back what was pinned, and an improvement to a built-in step reaches every flow. A name that isn't a built-in step, or that tries to be a path, fails the run saying so.

**Why not a piece of our own:** Activepieces' pieces from npm come with their framework bundled inside, so a piece of ours would have needed `@activepieces/pieces-framework` as a new package. A marked code step needs nothing new.

**Where:** `sandbox/image/automation/builtins.mjs` (and the Dockerfile's copy of it), `host.mjs` (`writeCodeSteps`), and in `components/room/tools/automations/`: `builtins.ts` (the forms), `model.ts` (`newBuiltinStep`, the chart's Data glyph), `step-picker.tsx`, `step-panel.tsx` and `examples.ts`.

**Tests:**
- `sandbox/image/automation/builtins.test.mjs` (13, with `node --test`: every step, with paths, lists from JSON text, empty values, groups, and each way to merge)
- `model.test.ts` (36 with `expressions.test.ts`)
- `apps/runner/test/automations.e2e.mjs` (79 checks on the real engine, adding: Filter, Sort and Summarize chained, Stop and Error stopping the run with its message worked out, a pinned built-in step, and a name that isn't one or tries to be a path)
- `apps/runner/test/automation-examples.e2e.ts` (188 examples, 89 run on the engine: every built-in step's fields checked against its form, and every form against the image's code)
- `apps/web/test/automations.e2e.mjs` (80 checks), adding Filter from the picker, its form rather than code, and its run on the engine

### Automations, part thirty-six: your own favourites ✅ (2026-12-29)

A star beside the list puts an automation among your favourites, which come first in it, under a heading of their own. Only you see them, on all your computers: they're in the document of the room that only you can open (`room:ID:mine:<you>`, where private notes are), by the file's id, so a renamed flow stays one (`favourites.ts`). `automations.e2e.mjs` 166/166.

### Automations, part thirty-five: importing n8n's workflows ✅ (2026-11-20)

**What:** **Import from n8n** (the file icon in the tool's header, or the command palette) takes a workflow's JSON, pasted or chosen as a file: n8n's Download, its API's export, or nodes copied from its editor. Before anything is made it says what the workflow becomes: how many nodes became steps, what's left to do by hand, and what changed on the way. **Add the automation** makes it a flow file like any other, and each of those notes is also on its step.
- **The graph becomes a tree:**
  - IF and Switch become routers, with their outputs as branches (Switch's extra output is the fallback, and "all matching outputs" runs every match).
  - Loop Over Items becomes a loop, with the nodes on its loop output inside it and the way back left out.
  - Several nodes on one output come one after another.
  - A Merge, or any node that branches meet at, comes after the router or the steps that lead to it, with its first and second inputs from the right steps.
  - Text Classifier and Sentiment Analysis, whose outputs are categories, get a router on the category after them.
- **Nodes:**
  - Edit Fields, Filter, Sort, Limit, Aggregate, Summarize, Remove Duplicates, Split Out, Rename Keys, Merge, Compare Datasets and Stop and Error become the built-in steps.
  - Execute Command becomes Run a command, Execute Workflow becomes Call a flow, Wait becomes the delay piece (or waiting for a call), and HTTP Request becomes the HTTP piece (method, address, headers, query and body).
  - Respond to Webhook becomes the webhook's answer, and iCalendar the iCalendar step.
  - The AI nodes become the AI steps (Information Extractor, Text Classifier, Sentiment, Summarize, and the LLM chain, agent and OpenAI nodes as Ask the room's AI).
  - The schedule (every few minutes, hours, days, weeks or months, or a cron expression, in the workflow's timezone) and webhook triggers become ours. Manual, sub-workflow, error, form and chat triggers start when called, and say how.
- **Expressions:**
  - A field that only reads a value (`{{ $json.body.email }}`, `$('Node').item.json.x`, `$node["Node"].json.x`, `$vars.NAME`) becomes a path to the step it came from. The webhook's `query` is our `queryParams`.
  - Edit Fields, IF and Filter that work something out become code steps. These run n8n's expressions as the JavaScript they are, with `$json`, `$input`, `$('Node')`, `$node`, `$vars`, `$if`, `$ifEmpty` and n8n's tests for conditions supplied.
  - The Code node (each item or all of them) and the older Function nodes run their own code with the same helpers.
- **Kept:**
  - the workflow's name and tags;
  - its timezone, timeout and which runs are saved;
  - sticky notes, where they were;
  - each node's notes, on its step;
  - turned-off nodes, as turned-off steps that hand on what they're given;
  - "continue on fail" and "retry";
  - pinned data, including the webhook's.
- **What isn't here** (Slack and other services, Python code, form waits): a turned-off code step stands in its place. It keeps n8n's settings in a comment, says so if it's turned on, and names our piece when there is one. n8n runs most nodes once for each item, while a service step here runs once, so that's said wherever it matters, with the Loop on items to use instead. Credentials are never in n8n's exports, so sign-ins are noted.

**How:** written here from n8n's JSON format (nodes, connections by name, parameters by node version); none of n8n's code is used. It's one module, `import-n8n.ts`. It works without a server, so the dialog says what a workflow becomes as soon as it's pasted. Piece steps get the room's piece versions.

**Where:** in `components/room/tools/automations/`: `import-n8n.ts` (new), `import-n8n-dialog.tsx` (new), and `automations-tool.tsx` (the button, the command and the dialog).

**Tests:**
- `import-n8n.test.ts` (16/16, with tsx). The code steps it writes are run as the engine runs them. It covers:
  - paths for plain fields;
  - Edit Fields worked out, for each item;
  - IF as a router, with a Merge after its branches;
  - IF and Filter with expressions, as code;
  - Switch and its fallback;
  - Loop Over Items and its way back;
  - the Code node, all items or each, the Function node, and Python left out;
  - each kind of schedule;
  - a service node stood in for, and a turned-off node;
  - the Text Classifier's router, with its model said;
  - fan-out with a Merge;
  - name, tags, settings, stickies, notes and pinned data;
  - a Merge with one input;
  - copied nodes with no trigger;
  - what isn't a workflow.
- `apps/runner/test/automation-n8n-import.e2e.ts` (20/20 on the real engine). Three workflows written as n8n exports them:
  - each converted wholly, every step checked against what its piece or built-in step has, and what's not here said;
  - Orders run both ways of its IF: Split Out, Filter and Sort; Edit Fields worked out; the Code node with `$input` and `$('Webhook')`; and the Merge after the IF having the branch that ran;
  - Triage: an IF worked out by code, Switch's first rule, Loop Over Items with the Code node for each item, the fallback's Stop and Error with n8n's message, and the IF's other way.
- `apps/web/test/automation-n8n-import.e2e.mjs` (16/16 in a browser): what isn't JSON is said; a workflow's report (2 of 3 nodes, the Slack piece to put in, the webhook's new address) is shown; it's added, with its steps on the chart and the note on the turned-off step; axe passes in light and dark. Also looked at in a browser, light and dark.

### Automations, part thirty-four: AI steps ✅ (2026-11-20)

**What:** four of n8n's AI chains, as built-in steps that run on the room's own AI through the AI gateway, so no key is needed.
- **Information Extractor:** pulls named attributes out of text, each as its type (text, a number, true or false, a date) and with what it means. A required attribute the model leaves out is asked for once more.
- **Text Classifier:** puts text in one of the categories given, or several when that's allowed. Text that fits none gets the fallback category, when one is given.
- **Sentiment Analysis:** Positive, Neutral or Negative, or your own categories, with how strongly and how sure when asked.
- **Summarize:** short text in one go; long text in parts of about 12,000 characters, then the parts' summaries together (n8n's map-reduce).
- **The model:** the server's task model (`AI_TASK_MODEL`, "A model for each job") unless the step's Model field names another.

**How:** the model is asked for JSON, with temperature 0. Its answer is read from a fenced block, the whole answer, or the first object in it. When the answer is wrong (bad JSON, a category not offered, a required attribute missing), the model is asked once more with what was wrong; if that fails too, the step fails and says why. With no AI set up, the first AI step says so plainly. The logic is one module, `ai-steps.mjs`, with the model passed in, so the unit tests need no AI.

**Where:** `sandbox/image/automation/ai-steps.mjs` (new), `builtins.mjs` (`ai_extract`, `ai_classify`, `ai_sentiment`, `ai_summarize`), the Dockerfile's copy, and `apps/runner/src/dev-scripts.ts` (mounted in development); `components/room/tools/automations/builtins.ts` (the four forms).

**Tests:**
- `sandbox/image/automation/ai-steps.test.mjs` (6/6, with `node --test` and a stand-in model: JSON however it's wrapped, asking again and failing on the second wrong answer, each attribute's type, one or several categories and the fallback, sentiment's strength and confidence, long text in parts)
- `apps/runner/test/automation-ai-steps.e2e.mjs` (8/8 on the real engine and `gemma4:12b`: one run reading a support email, with the customer as text, the amount as a number, the categories only from those given, Negative for a frustrated email, and a summary shorter than the email; with no AI set up, the refusal). It isn't in CI, which has no AI.
- `apps/web/test/automations.e2e.mjs` and `automation-examples.e2e.ts` (each built-in step's form against the image's code).

### Automations, part thirty-three: data tables ✅ (2026-11-20)

**What:** n8n's Data Tables: small tables a room's flows keep rows in between runs.
- **In the tool:** **Data tables** in the header lists the room's tables with how many rows each has. Make one by its name, give it typed columns (text, a number, true or false, a date), and see its rows 100 at a time, add one, change any cell in place (saved when you leave it; a value that isn't its column's is refused and put back), remove a row or a column (with what rows had in it), rename the table, or remove it after saying what goes with it.
- **In a flow:** the built-in **Data table** step adds rows (an item's fields named as its columns; other fields left out), gets them, changes them (only the columns given), adds or changes them matched on a column (n8n's upsert), or removes them. Get, Change and Remove work on the rows whose column passes one of Filter's tests, or every row when no column is named; removing every row has to be asked for. A table that isn't there, a value that isn't its column's, or a column it hasn't is said.
- **Limits:** 50 tables, 50 columns, 10,000 rows each, 10,000 characters in a cell; at most 1,000 rows read at once.

**How:** the tables are kept in the sandbox's own SQLite file (`~/automations/tables.db`, Node's and Python's own SQLite, nothing added to the image), not in the room's files, so writing rows doesn't churn the live document. All of it is one module, `tables.mjs`: the step uses it in the run, and the tool's `tables` op (automation.py) runs it with each request, so the rules are in one place. Several writes go together or not at all. Like the rest of the tool, it needs Run rights.

**Where:** `sandbox/image/automation/tables.mjs` (new), `builtins.mjs` (`data_table`), `automation.py` (`tables`), the Dockerfile's copy, `apps/runner/src/dev-scripts.ts` (mounted in development); `packages/contracts/src/automations.ts` (the op, `DATA_TABLE_TYPES`, `AutomationDataTable`, `AutomationDataTableRow`); in `components/room/tools/automations/`: `data-tables.tsx` (new), `builtins.ts`, `automations-tool.tsx` (the button, the view, and Show the data tables in the command palette).

**Tests:**
- `sandbox/image/automation/tables.test.mjs` (5/5, with `node --test`: cells as their columns keep them; tables made, found whatever the case, renamed, names checked; rows added, read, changed, upserted and removed; columns added and taken away; the tool's requests by row ids, and a table's most rows)
- `apps/runner/test/automation-tables.e2e.mjs` (22/22 on the real engine: a table made from the tool, its name its own; one run adding, getting, changing, adding or changing, and removing rows; a value that isn't its column's, a table that isn't there, and removing without saying which, each said; the tool reading, changing, refusing, adding and taking off columns, removing a row, renaming, and removing the table)
- `apps/web/test/automation-tables.e2e.mjs` (13/13 in a browser: a table made with typed columns, a row added and its cells changed, a wrong number refused, kept when the view is opened again, a column and a row removed, renamed, removed after saying so; axe in light and dark)
- `apps/web/test/automations.e2e.mjs` (162/162, with the new button) and `automation-examples.e2e.ts` (11/11: 195 examples, each built-in step's form against the image's code, Data table's too). Looked at in a browser, light and dark.

### Automations, part thirty-two: iCalendar ✅ (2026-11-20)

**What:** n8n's iCalendar step (Create Event File), built in: a title, when it starts and ends (an hour when there's no end), or whole days, what it's about, where, an address, the organiser and who's asked. It gives an `.ics` file that the next step can email, attach or save in the room, and its text. Times are written in UTC, so every calendar shows them in its own zone; text is escaped and long lines folded as iCalendar asks; a missing title, a time that isn't one, an end before the start, or an address that isn't an email is said. A new example, **Make a calendar invite for a release review**, makes one and saves it in the room, and runs here.

Also: the step panel's "it works on a list of items" now shows only for the steps that do, and the tool's header keeps to one line, with Its file and Versions as icons (named, with a tooltip).

**Where:** `sandbox/image/automation/builtins.mjs` (`icsOf`, `ical`); in `components/room/tools/automations/`: `builtins.ts`, `examples.ts`, `step-panel.tsx`, `automations-tool.tsx`.

**Tests:**
- `sandbox/image/automation/builtins.test.mjs` (22 run, 1 skipped on Windows; adding 3: the text in UTC, escaped and folded with the people asked; a whole day, an hour by default and long lines; what's wrong said)
- `apps/runner/test/automation-files.e2e.mjs` (21/21 on the real engine, adding: the event's file, read by File Helper, and downloaded with its name)
- `apps/runner/test/automation-examples.e2e.ts` (11/11: 195 examples, 93 that run here, the new invite among them, and every built-in step's form against the image's code)
- `apps/web/test/automations.e2e.mjs` (162/162, with the icons and the note). Looked at in a browser, light and dark.

### Development: the sandbox's scripts from the repo ✅ (2026-11-20)

**What:** in development, the runner mounts the automation scripts that run fresh for each run or call (`automation.py`, and `host.mjs`, `engine-call.mjs`, `builtins.mjs`, `files.mjs`, `runs.mjs`) from the repo over the image's copies, read-only. A change to one works at once in every dev room: no image build (which was two, base and full) and no room restart. The image is still rebuilt for its Dockerfile, packages, the engine, other scripts, and once before a release.

**How:** `devScriptMounts` (`apps/runner/src/dev-scripts.ts`) gives bind mounts for each script the repo has, from `SANDBOX_DEV_SCRIPTS` (the repo's `sandbox/image`, relative to the runner; `off` turns it off; never in production). A container with them has its own shape label (`3-dev`), so turning them on or off makes rooms' containers again. Docker Desktop shares the files, so an edit reaches a running sandbox straight away (checked by editing one and reading it inside).

**Where:** `apps/runner/src/dev-scripts.ts` (new), `sandbox.ts`, `env.ts`.

**Tests:** `apps/runner/src/dev-scripts.test.ts` (3/3: each script mounted read-only over the image's, one the repo hasn't left out, none in production or turned off); `automation-files.e2e.mjs` above ran on the mounted scripts, and a script edited in the repo read back the same inside the sandbox at once.

### Automations, part thirty-one: how many runs each flow keeps ✅ (2026-11-20)

**What:** each flow keeps its own last runs, rather than the room keeping its last 50 between all its flows, where one busy flow pushed out everyone else's. A flow's settings have **Keep its last … runs** (1 to 500; 50 when empty). A run that's waiting is never dropped, so it can carry on, and the room keeps 1,000 runs at most whatever its flows say. Every run shows the newest 500.

**How:** the sandbox keeps an index of the runs kept: a folder for each flow (its id, which stays with it when its file moves, or its path, hashed), with a marker for each run holding how it ended (`runs.mjs`). When a run ends, its flow's oldest beyond its number go, with their files; then, past the room's 1,000, the oldest of any flow that isn't waiting. A flow's runs are read from its folder, not by reading every run. Runs kept before this were put in the index the first time the worker started (once; until then, a flow's runs are found as before).

**Where:** `sandbox/image/automation/runs.mjs` (new: `flowKeyOf`, `keepRunsOf`, `runsToDrop`), `host.mjs` (`markRun`, `pruneRuns`, `indexOldRuns`), `automation.py` (`runs`, `flow_key`, `mark_run`), the Dockerfile's copy; in `components/room/tools/automations/`: `flow-settings.tsx` (`keepRuns`), `model.ts`, `all-runs.tsx`.

**Tests:**
- `sandbox/image/automation/runs.test.mjs` (3/3, with `node --test`: a flow's folder from its id or its path, how many it keeps, and the oldest beyond that going but never one waiting)
- `apps/runner/test/automation-kept.e2e.mjs` (16/16 on the real engine, adding: a flow keeping 2 keeps its newest 2, the oldest gone, while another flow keeps its own); `automation-run-from.e2e.mjs` (18/18, adding: a run from a step listed in its flow's runs, newest first, from the index); `automations.e2e.mjs` (79/79) and `automation-wait.e2e.mjs` (21/21) unchanged
- `flow-settings.test.ts` (6/6, with tsx: from 1 to 500, empty for 50)
- `apps/web/test/automations.e2e.mjs` (162/162: none refused, and 20 kept). Looked at in a browser, light and dark.

### Automations, part thirty: flows' tags in Every run and Insights ✅ (2026-11-19)

**What:** the tags flows have (part twenty-eight) narrow the rest of the tool too. **Every run** gets **Its flow's tag**, showing only the runs of the flows with it; **Insights** gets **Flows tagged**, counting only those flows: the four figures, each flow, and each day. Both appear once any flow has a tag.

**How:** the tool reads each flow's tags with what its runs and the tally know it by (its id, or its path without one: `FlowTagged`). Every run matches a run's flow by its id, so a flow that has moved since keeps its runs. Insights asks the sandbox for only those flows (the `insights` op's new `flows`), so each day's runs are theirs too, not the room's.

**Where:** `sandbox/image/automation.py` (`insights`, `flows`), `packages/contracts/src/automations.ts`; in `components/room/tools/automations/`: `model.ts` (`FlowTagged`, `keysTagged`, `flowTagged`), `all-runs.tsx`, `insights.tsx`, `automations-tool.tsx`.

**Tests:**
- `apps/runner/test/automation-insights.e2e.mjs` (10/10 on the real engine, adding: only the flows asked for, in the figures and by day, and none asked for counting nothing)
- `model.test.ts` (38/38, with tsx, adding: the flows with a tag, and a run's flow found by its id, or its path without one)
- `apps/web/test/automations.e2e.mjs` (160/160: Insights counting only the flow with a tag, and Every run showing only its runs). Looked at in a browser, light and dark.

### Automations, part twenty-nine: a flow's versions ✅ (2026-11-19)

**What:** n8n's workflow history, compared and restored. **Versions** in the tool's header lists the room's checkpoints (History's), newest first. For the one chosen it says what's changed since ("Since then: 1 step changed, 1 step removed."), step by step (added, changed with what: its settings, its kind, the name shown, turned off or on, where it is; and gone), and in the flow's own fields (its name, what it's for, settings, error flow, tags, pinned data, notes). Below is its chart as it was, with each step changed since drawn as a warning and each one gone since dashed, with a note under the box. **Restore this version** puts it back, after saving a checkpoint of the room as it is ("Before restoring …"), so History can undo it; a version that's the same as now has nothing to restore. A flow that has moved since is still found, by its id.

**How:** a checkpoint's files are read as History reads them (`useCheckpointFiles`). The comparison is a pure function (`flowChanges` in `flow-diff.ts`): steps are matched by name, which a step keeps; their settings are compared with keys in order, so the same settings written in another order aren't a change; where a step is means what it comes after, or the step and branch it's first in. Restoring writes the version's text to the flow's file, as an edit, so everyone sees it at once.

**Where:** in `components/room/tools/automations/`: `versions.tsx` (new), `flow-diff.ts` (new: `flowChanges`, `flowIn`, `changesInWords`, `stable`), `glyphs.ts` (new: the chart's icons, shared with `flow-view.tsx`), `automations-tool.tsx` (the button and view).

**Tests:**
- `flow-diff.test.ts` (6/6, with tsx: keys in another order, steps added, removed, changed and moved, a step's name, kind and turning off, a step moved to another branch, the flow's own fields, and finding the flow in a checkpoint, moved or not)
- `apps/web/test/automation-versions.e2e.mjs` (15/15 in a browser: a named checkpoint, a step turned off and one removed, Versions saying so in words and on the chart as it was, axe in light and dark, Restore putting both back after a "Before restoring" checkpoint, then the same as now with nothing to restore; it removes the flow and its checkpoint)
- `apps/web/test/automations.e2e.mjs` (158/158, unchanged with the new button). Looked at in a browser, light and dark.

### Automations, part twenty-eight: a flow's tags ✅ (2026-11-19)

**What:** n8n's workflow tags. Each flow's details have **Tags**, under what it's for: words to find it by, added with Enter or Add and taken off with their ×, under the same rules as a run's tags (up to 10, each up to 30 letters, numbers and spaces with `- . : /`, once whatever their case; a mistake is shown until you type again). When any flow has tags, the tool's header gets **Show the automations tagged**, and the list of automations then shows only the flows with that tag, and the one shown.

**How:** kept in the flow's file as `tags`, so they go with it, with git and History; the engine never sees them (the worker hands it only the flow's steps). The header reads every flow's tags as it draws, and the shown flow's file at once, so a tag added there appears straight away.

**Where:** in `components/room/tools/automations/`: `flow-tags.tsx` (new), `model.ts` (`tags`, `withTags`, `tagsOfFlows`), `automations-tool.tsx` (the filter), `flow-view.tsx`.

**Tests:**
- `model.test.ts` (37/37, with tsx, adding: none leaves none in the file, and every flow's tags once, in order)
- `apps/web/test/automations.e2e.mjs` (158/158: a tag added, the filter offering it and narrowing the list to that flow, and the tag taken off). Looked at in a browser, light and dark.

**Left:** favourites (each person's own, which needs somewhere to keep them for each person), and tags in Every run and Insights.

### Automations, part twenty-seven: which flows may call a flow ✅ (2026-11-19)

**What:** n8n's caller policy. A flow that starts on "Called by another flow" has **Which flows may call it** in its settings: any of the room's (as before), or only these, with the room's other flows to tick. With none ticked, no flow may. A flow that may not gets its Call a flow step failed, saying so ("Picky can't be called by Not allowed: its settings let only some flows call it."), waiting or not, and the flow isn't run. A flow ticked and since gone from the room is still listed, so it can be unticked. Running it by hand, to try it, is as before.

**How:** kept in the flow's file as `settings.callers`, the flows' ids (absent for any). The sandbox's worker checks it before it runs or queues the call (`mayCall` in `host.mjs`).

**Where:** `sandbox/image/automation/host.mjs` (`callFlow`, `mayCall`); in `components/room/tools/automations/`: `callers-setting.tsx` (new), `flow-settings.tsx` (its children), `model.ts` (`callers`), `flow-view.tsx`.

**Tests:**
- `apps/runner/test/automation-subflows.e2e.mjs` (17/17 on the real engine, adding: a flow the settings name may call, another may not even without waiting, none may with an empty list, and neither refused flow ran)
- `flow-settings.test.ts` (5/5, with tsx: an empty list kept, and taken out for any)
- `apps/web/test/automations.e2e.mjs` (154/154: shown for a called flow, any by default, Only these starting with none, and one ticked kept). Looked at in a browser, light and dark.

### Automations, part twenty-six: a run's notes ✅ (2026-11-19)

**What:** n8n's annotations on a run, and a note too. Once a run has ended, the run shown in its flow has **Notes**: Good run or Bad run (pressed again, neither), tags to find it by (up to 10, each up to 30 letters, numbers and spaces with `- . : /`, kept once whatever their case), and a note of up to 500 characters, saved when you leave it. Its flow's runs show them, and **Every run** shows them on each row, narrows by them (with notes, good runs, bad runs, or tagged with one of the tags its runs have), and finds words in tags and notes. Anyone who can run the room's flows can change them.

**How:** a new `annotate` op, which replaces a run's notes all at once. The sandbox (`annotate` in `automation.py`) checks them again, refuses a run still going or waiting ("A run can have notes once it has ended") and one that isn't kept, and writes them into the run's own file, so they go when the run does; nothing left takes them off. The runs list and a run's details carry them.

**Where:** `packages/contracts/src/automations.ts` (the op, `RUN_TAG`, `MOST_RUN_TAGS`, `MOST_RUN_NOTE_CHARACTERS`, `AutomationRunAnnotation`); `sandbox/image/automation.py` (`annotate`); in `components/room/tools/automations/`: `run-notes.tsx` (new), `flow-view.tsx`, `all-runs.tsx` (`notesMatch`).

**Tests:**
- `apps/runner/test/automation-notes.e2e.mjs` (15/15 on the real engine: notes kept with tags once whatever their case and trimmed, in a run's details, its flow's runs and every run; 11 tags, markup in a tag, a long note, a vote that isn't one, and a run that isn't there refused, changing nothing; a run still going refused until it ends; taking everything off; and what it made removed)
- `model.test.ts` (36/36, with tsx, adding a tag as typed: words in any script with their marks, - . : /, once whatever its case, at most 10)
- `apps/web/test/automations.e2e.mjs` (154/154: Good run, a tag and a note kept and shown in the flow's runs, a tag that isn't one, and Every run narrowed to the runs with that tag). Looked at in a browser, light and dark.

### Automations, part twenty-five: a flow's timezone, and which runs are kept ✅ (2026-11-19)

**What:** two more of n8n's workflow settings, in the flow's "Its settings".

- **Its timezone:** the time its steps see, in code and in dates (`new Date().getHours()`, a date piece's "now"). Typed with every timezone the browser knows offered; empty is UTC, and a name that isn't a timezone says so and isn't saved. A schedule keeps its own timezone, as before.
- **Which runs are kept** (n8n's "Save successful / failed production executions"): keep the runs its trigger started that succeeded, and that failed (were stopped, or took too long), both on by default. Runs by hand, and single steps, are always kept, and so is a run that's waiting, so it can carry on.

**How:** the sandbox's worker starts the engine with `TZ` set to the flow's timezone, as ICU names it, so it's one the engine is sure to know; anything else leaves the run in UTC. A run not kept is written as any other, marked `kept: false` with a marker file beside it: it isn't listed (for its flow, or among every run), but it's still read by its id for a minute after it ends, which a webhook answering when the flow finishes and a flow that called it need, and it still counts in Insights. After that minute the next run to finish takes it, with its files. Runs not kept don't count towards the 50 the room keeps.

**Where:** `sandbox/image/automation/host.mjs` (`keeps`, `forgetRuns`, `timezoneOf`), `sandbox/image/automation.py` (`runs` leaves them out); in `components/room/tools/automations/`: `flow-settings.tsx` (`TimezoneSetting`, `KeptRuns`, `timezoneOf`), `model.ts` (`FlowSettingValues`).

**Tests:**
- `apps/runner/test/automation-kept.e2e.mjs` (13/13 on the real engine: a step seeing Asia/Kolkata's offset, UTC without a timezone or with one that isn't; a run its trigger started not kept, read by its id but not listed, nor among every run; a failed one too; runs by hand kept; a flow calling one not kept still getting its answer; Insights counting them; a minute later, gone; and what it made removed; about two minutes)
- `flow-settings.test.ts` (4/4, with tsx: a timezone as typed, and only what isn't the default written)
- `apps/web/test/automations.e2e.mjs` (148/148: a timezone that isn't one, one typed in lower case kept as it's written, and Succeeded turned off). Looked at in a browser, light and dark.

### Automations, part twenty-four: a flow's settings and Insights ✅ (2026-11-19)

**What:** two of n8n's workflow settings, and its Insights page.

- **Settings:** each flow's Details has "Its settings": **Stop a run after** (5 to 900 seconds, 300 when empty), and **Each run saves** (0 to 1,440 minutes, the time someone would have spent doing it by hand). Mistakes are shown under the field and not saved; an empty field takes the setting out of the file, so a flow that changes none has none.
- **Insights:** a new Insights button in the tool's bar, over the last 7, 30 or 90 days: four figures (runs with how many were by hand, failed with the failure rate, time saved, the average run), then each flow (runs, failed, failure rate, average run, time saved), then each day with runs. Time saved counts runs that succeeded and were started by their trigger, not runs by hand or single steps.

**How:** the timeout is the flow file's `settings.timeoutSeconds`, read by the sandbox for a run and for a run carried on after a wait (`timeout_of` in `automation.py`). The counting is a daily tally the host keeps as runs finish (`countRun` in `host.mjs`, to `insights.json`: day → flow → runs, failed, total time, minutes saved, by hand; 90 days kept), so it outlasts the runs that are kept. Testing one step, and a run that's waiting, aren't counted. The `insights` op adds it up for the days asked for, with the rates and averages worked out once.

**Where:** `sandbox/image/automation/host.mjs` (`countRun`), `sandbox/image/automation.py` (`timeout_of`, `insights`); `packages/contracts/src/automations.ts` (the `insights` op, `AutomationInsights`); in `components/room/tools/automations/`: `flow-settings.tsx` (new), `insights.tsx` (new), `model.ts` (`Flow.settings`), `flow-view.tsx`, `automations-tool.tsx`.

**Tests:**
- `apps/runner/test/automation-insights.e2e.mjs` (8/8 on the real engine: a run stopped by its flow's own time limit, runs and failures by flow, runs by hand, time saved only for runs their trigger started that succeeded, the average run, today among the days, and only 7, 30 or 90 days)
- `flow-settings.test.ts` (2/2, with tsx: limits, whole numbers, an empty field taking the setting out)
- `apps/web/test/automations.e2e.mjs` (146/146: the settings typed and saved, a mistake shown, and the Insights page with its periods). Looked at in a browser, light and dark.

### Automations, part twenty-three: the command bar ✅ (2026-11-19)

**What:** n8n's command bar, as the room's own: the command palette (Ctrl+Shift+P, F1, or ">" in Quick Open) has the Automations tool's commands while it's open, in a group of their own at the top, rather than a second bar.

- **The tool's:** New automation, Show every run, Show the examples, Connections…, The internet for automations…, Variables…, and Open automation: each of the room's flows by its file.
- **The open flow's:** Run this automation, Add a step (after the step selected, or at the end), Choose every step, and Go to step: each step by its name, which selects it and brings it into view.
- **How:** any tool can add its own: commands registered with `useKeyCommands` under a source starting with `tool:` are listed by their group (`toolCommands` in `editor/shortcuts.ts`), and can have keys like any other. The open flow registers its through a small component, so a flow file that doesn't parse adds none.

**Where:** `components/room/editor/shortcuts.ts` (`toolCommands`), `command-palette.tsx` (the tools' groups first); `tools/automations/automations-tool.tsx`, `flow-view.tsx` (`PaletteCommands`).

**Tests:** `apps/web/test/automations.e2e.mjs` (141/141: the tool's commands in the palette, going to a step opening it, and Every run from there). Looked at in a browser, light and dark.

### Automations, part twenty-two: several steps at once ✅ (2026-11-19)

**What:** n8n's selection: several steps chosen together and changed at once.

- **Choosing:** Shift-click (or Ctrl- or Cmd-click) a box to add it to the choice or leave it out; Shift+Space on a focused box does the same; Ctrl+A chooses every step; Esc clears it, and a plain click goes back to one. The right-click menu has "Choose with others". The trigger is never chosen, and a step inside a chosen router or loop goes with it.
- **What's done to them:** the details say how many are chosen and which, with Turn them off (or on: off if any is on), Copy, Cut and Remove them. A chosen box's menu and keys act on all of them (D, Ctrl+C, Ctrl+X, Delete). Each is one change, so one undo takes it back.
- **Copying several:** they go on the clipboard in the flow's order (the system clipboard too, as a list); pasting puts them in one after another where it's pasted, each with names no step has and its expressions following them, and chooses what was pasted.

**Where:** `tools/automations/model.ts` (`chosenSteps`, `removeSteps`, `toggleSteps`, `copyOfSteps`, `pasteSteps`), `clipboard.ts` (one step or a list, `stepsFromClipboard`), `flow-view.tsx` (the choice, its panel, menu and keys); `components/flowchart/flowchart.tsx` (a click says whether Shift, Ctrl or Cmd was held; chosen boxes drawn as selected).

**Tests:** `model.test.ts` (35/35: the flow's order, the trigger and steps inside a chosen one left out, all off or on, copied without what comes after, pasted one after another with new names, the clipboard's one step or list), and `apps/web/test/automations.e2e.mjs` (138/138: Shift-click choosing two, turned off and on together, copied and pasted one after another, one undo taking the paste back). Looked at in a browser, light and dark: the panel and a chosen box's menu.

### Automations, part twenty-one: notes on the chart ✅ (2026-11-19)

**What:** n8n's sticky notes: notes placed freely on a flow's chart, beside the boxes laid out by themselves, for whoever reads the flow next.

- **Add a note** (the chart's top right) puts one under the boxes, clear of them, and the chart fits to show it. Its text is typed in place; it's moved by its top bar and sized from its corners once chosen (140 by 72 at least), and Remove takes it away. Up to 50 a flow.
- **Kept in the flow's file** (`stickies`: each note's text, place and size, in the chart's own coordinates), so it goes with the file, its history and git, and others see it as it's typed. The engine never sees them. Notes stay where they're put when the boxes move; a broken one in a hand-edited file is passed over.
- **In the shared chart** (`components/flowchart`): a node of their own, behind the boxes; the Flow tool can use them the same way. Someone who can't edit sees them and can't change them.
- **Found on the way:** handing React Flow a new list of nodes on every render, with a change handler, made the chart lose clicks while a run was going (a box's menu, choosing a box). The list is now kept while nothing changes, and the change handler is given only when notes can be edited.

**Where:** `apps/web/components/flowchart/flowchart.tsx` (`FlowchartSticky`, `StickyNode`, `AddSticky`, moving and sizing through `onNodesChange`); `tools/automations/model.ts` (`addSticky`, `changeSticky`, `removeSticky`, `stickiesOf`), `flow-view.tsx`.

**Tests:** `model.test.ts` (33/33: added, moved, sized, typed in, the smallest size, the longest text, removed, a broken one passed over, 50 at most), and `apps/web/test/automations.e2e.mjs` (134/134: a note added, typed in, moved by its top, kept in the flow's file, removed). Looked at in a browser, light and dark; fixed on the way: a new note went in the middle of the chart, behind the boxes.

### Automations, part twenty: every run, and what a run keeps ✅ (2026-11-19)

**What:** the start of n8n's runs and settings: every flow's runs in one list with filters (its executions list), and its Execution Data step, which keeps a few things with a run to find it by later.

- **Every run** (the tool's header): the room's last 50 runs, of every flow, newest first. Each shows how it ended, its flow, what started it (by hand, a call, its schedule, the room, new items, another flow, a failed flow), when, how long, who, and what it kept. Narrowed by how it ended, which flow, what started it, and words found in what it kept or its flow's name (`order:A-17` finds a run that kept that order). Choosing one opens its flow with that run shown. A flow's own list of runs shows what each kept too.
- **Save run data** (a built-in step, n8n's Execution Data): names and values from the run, such as `{"order": "{{trigger.output.body.id}}"}`, kept with the run and listed with it. Up to 10 a run, each name up to 50 characters and value up to 512; a later step adds to them or changes one. They stay with a run that waits and carries on, is tried again or is run from a step.

**Where:** `sandbox/image/automation/builtins.mjs` (`run_data`), `host.mjs` (`/v1/codechatter/run-data`, a run's `data` kept and carried on), `automation.py` (listed with each run; carried into a resume, a retry and a run from a step); `packages/contracts/src/automations.ts` (`data` on a run); web `tools/automations/all-runs.tsx` (new: `AllRuns`, `runMatches`), `automations-tool.tsx` (Every run, opening a run's flow), `flow-view.tsx` (a run to show first; what each run kept), `builtins.ts`.

**Tests:** `sandbox/image/automation/builtins.test.mjs` (Save run data through a stand-in worker: values kept as text, added to, the limits), `apps/runner/test/automation-run-data.e2e.mjs` (5/5 on the real engine: kept from what it was sent, a later step adding to it, listed among every flow's runs, the limits failing the step), and `apps/web/test/automations.e2e.mjs` (134/134: Every run listing every flow's runs, narrowed to the failed ones, and one opened in its flow).

### Automations, part nineteen: the room's variables ✅ (2026-11-19)

**What:** n8n's variables ($vars) for a room's flows: names and text a flow reads, such as a base address, an environment's name or a channel, kept with the room so each flow doesn't hard-code them.

- **In a flow:** `{{variables.NAME}}` or `{{variables['NAME']}}`, Activepieces' own expressions, anywhere a field takes one, inside text too. They're offered as `{{` is typed, with the steps' data. A name the room hasn't fails its step, saying "variable (NAME) not found".
- **The Variables dialog** (the tool's header): each one with its value, who set it and when, Copy (its expression), and, for owners, its value changed or removed. Names are letters, numbers and `_`, not starting with a number; values up to 4,000 characters; up to 100 a room.
- **Who:** they aren't secrets (those are connections), so anyone who can run the room's code sees them, values too. Only its owners (`room.manage`) add, change and remove them, one at a time, so two owners editing different ones don't undo each other. Each change is in the audit log by name, without its value.
- **Given to each run by the API**, as connections are (`ConnectionsVault`): runs by hand, by a webhook, a schedule, a room event, a service's new items, carried on after a wait, and a look for new items. A browser can't hand a run variables of its own. Kept plain in the room's settings (`automationVariables`).
- **Flows started by a flow:** a flow called (waiting or not) and an error flow get the room's connections and variables. Found on the way: before this, an error flow and a flow called without waiting got none of the room's connections, as the worker queued them without.

**Where:** `packages/contracts/src/variables.ts` (`VariableName`, `AutomationVariableInput`, `RunVariables`), `automations.ts` (on run, resume and poll); `apps/api/src/automations/automation-variables.service.ts` and `.controller.ts`, `connections-vault.ts` (`variablesOf`, `forRun`), `runner/runner.client.ts`, `sandbox/sandbox.controller.ts`; `apps/runner/src/automations.ts`; `sandbox/image/automation.py` (`variables_of`), `automation/host.mjs` and `engine-call.mjs` (`/v1/worker/variables/:name`); web `tools/automations/variables-settings.tsx`, `automations-tool.tsx`, `step-panel.tsx`.

**Tests:** `packages/contracts/src/variables.test.ts` (4: names, values, a run's, the expression), and `apps/runner/test/automation-variables.e2e.mjs` (14/14 on the real engine: an owner sets them and an editor can't, both ways of reading them and inside text, a changed value reaching the next run, a browser's own refused, one the room hasn't failing its step, an error flow getting them, removing one). Looked at in a browser, light and dark: the Variables dialog with two variables and a name typed wrong, and {{var in a step's field offering them; the accessibility test checks the dialog too.

### Automations, part eighteen: running from a step, and pins by hand ✅ (2026-11-19)

**What:** the rest of n8n's ways of trying a flow: running from a chosen step on (its partial runs), and pinning the trigger's data. On the way, pins now work as n8n's do: only on a run by hand.

- **Run from here:** a step's panel has it beside "Run this step", once a run of the whole flow is shown. That step and every step after it run with the flow as it is now. The steps before it aren't run again: they give what they gave on the run shown, which was sent the same data. It's the engine's own resume, given that run's steps up to the chosen one, so it works from a step inside a router's branch or from the router itself (which chooses again). A step inside a loop starts from its loop, as a loop keeps each time round apart. The run says "from <step>", and which run it started from.
  - **Refused, saying why:** the trigger, a step the flow hasn't, a run of one step tried on its own, a run still waiting, and a run of another flow.
  - Found by trying the engine first, in the sandbox, with steps that stamp the time they ran: kept up to a branch's step, only what's after it ran again; kept up to the router, the router chose again and its branch ran.
- **Pins, by hand only:** part three's pins stood in for their steps on every run. A pin left in a flow that's on would have quietly skipped real work on each webhook, schedule or room event. Now, as in n8n, only a run by hand (and one step tried, and a run from a step) uses them. Started by its trigger, every step runs for real, and the run lists no pins. The panel says so.
- **The trigger's pin:** "Pin this output" on the trigger keeps what it gave. A run by hand then starts with that rather than what's sent, and What to send says so.
- **A step replaced loses its pin:** what was pinned was the old step's output; changing the trigger drops the trigger's.
- **Looked at in a browser**, light and dark: a branch's step with Run this step and Run from here, the trigger pinned (its panel and its box), and What to send's note. Fixed on the way: the webhook trigger showed Activepieces' own notes with their server's blanks unfilled ("Live URL: {{webhookUrl}}"); a piece's note with such blanks is now left out, as the trigger's panel shows the room's own addresses.

**Where:** `sandbox/image/automation.py` (`steps_in_order`, the `from` mode); `sandbox/image/automation/host.mjs` (`byHand`, the trigger's pin, `from` resumed like `retry`); `packages/contracts/src/automations.ts` (the `from` mode); web `tools/automations/step-panel.tsx` (Run from here, what a pin does), `flow-view.tsx` (the run it starts from, the runs' words, What to send's note), `model.ts` (`canPin` takes the trigger, `replaceStep` drops the pin).

**Tests:** `apps/runner/test/automation-run-from.e2e.mjs` (17/17 on the real engine: from the last step, a branch's step, the router, a run itself run from a step, and inside a loop, each telling a step run again from one kept by the time it ran; the four refusals; pins by hand, the trigger's pin choosing the other branch, and every step running for real when started by its trigger), `model.test.ts` (32/32, with the trigger's pin and a replaced step's), and `apps/web/test/automations.e2e.mjs` (127/127: Run from here on a branch's step, the run saying so).

### Automations, part seventeen: files ✅ (2026-11-19)

**What:** files in automations, as n8n's binary data: what a step makes reaches the steps after it, a flow reads and writes the room's own files, and a run's files can be downloaded. Found on the way: a step's output over 32 KB never reached the next step.

- **Outputs over 32 KB:** Activepieces' engine keeps any step's output over 32 KB apart (a "slice") and reads it back when a later step uses it. The worker took every such upload for the run's details and couldn't give it back, so the next step got nothing, silently: a real run sent 50,000 characters and the next step got 0. Now each is kept with its run and given back, and the run's details have it whole (up to 8 MB in all).
- **A step's files** (File Helper's Create File, Zip and Unzip, the CSV piece's files, an Excel file) are kept with their run in the sandbox. They're read from the worker at an address ending in the file's name, as Activepieces' pieces take a file's name from it.
  - Each worker has a port of its own, so a run carried on after a wait, tried again, given pinned data or a called flow's output reads the same files from the worker running now (`filesHere`).
  - Up to 10 MB each, Activepieces' own limit. They go with their run (the 50 latest are kept).
- **Read files** (n8n's Read Files from Disk): the room's files a path or pattern names (`reports/*.csv`, `docs/**/*.md`), one item each, with its file and, when asked, its text. Never `.git` or `node_modules` unless named; up to 100 files, 50 MB together. A path that isn't there fails the step; a pattern can find none.
- **Write a file** (n8n's Write File to Disk): text, JSON or a step's file (its address, or the item Read files, Unzip or Create File gives) into the room's files: replacing, adding to the end, or new only. Folders are made as needed, and the room's live document then has it.
- **Convert to File, Extract from File and Compression** are Activepieces' own pieces, already in the image, now that files reach the next step: File Helper (create, read, zip, unzip, encoding, type), CSV (CSV and JSON both ways, CSV and Excel files) and XML.
- **Download:** a step's data lists its files above it, each with Download, through the API (`run-file`, Run rights), while the run is kept.
- **An example:** "Save a call's rows as a CSV file in the room" (the CSV piece's file, written into the room).
- **What a flow writes can be deleted:** the worker runs as the sandbox's other user (`ccuser`), so a folder Write a file made was `drwxr-sr-x`. The agent (`ccagent`, same group) couldn't remove a file someone then deleted in the editor. It stayed in the sandbox, came back into the room, and stopped the sandbox resetting (EACCES). The worker now keeps the agent's `umask 002`, which its engine, code steps and commands inherit.
- **Looked at in a browser**, light and dark: Read files' form, and a run's output with its files and Download. Fixed on the way: the files sat above "What came out"'s heading, so they looked like "What went in"'s.

**Where:** `sandbox/image/automation/files.mjs` (new: names, addresses, `filesHere`, `wholeSteps`, paths and patterns in the room), `host.mjs` (files and slices kept with the run, `/v1/step-files`, `/v1/codechatter/files`), `builtins.mjs` (`read_files`, `write_file`), `automation.py` (`run-file`), `Dockerfile`; `packages/contracts/src/automations.ts` (`run-file`); web `tools/automations/data-view.tsx` (`filesIn`, Download), `builtins.ts`, `examples.ts`.

**Tests:** `sandbox/image/automation/files.test.mjs` (5: names and addresses, files moved to this worker, slices put back in loops and within the budget, paths and patterns, never `.git` unless named), `builtins.test.mjs` (Read files and Write a file through a stand-in worker), `apps/runner/test/automation-files.e2e.mjs` (18/18 on the real engine: a big output reaching the next step and the details whole, File Helper's file read by the CSV piece, Download and its refusals, the room's files read, zipped, unzipped and written back to the live document, a run tried again reading a file made before it failed), `apps/web/test/automations.e2e.mjs` (125/125: Read files from the picker, run, and its file downloaded with its name), and `apps/runner/test/automation-examples.e2e.ts` (11/11: all 92 of the 194 examples that run here, the new one too, its file removed after).

### Automations, part sixteen: the internet, for the services the owner turns on ✅ (2026-11-19)

**What:** a room reaches nothing outside itself (ADR 0007). Now its owner can turn on the services its automations call, so a flow's GitHub, Slack or HTTP step reaches them, through the room's own proxy, and nothing else.

- **The Internet dialog** (the tool's header, or "Internet…" on a step that needs a connection): services to tick, each with its hosts (`PIECE_HOSTS`: GitHub's api.github.com and the rest, Slack's, OpenAI's, Notion's, and so on), and other hosts by name, for the HTTP, RSS and GraphQL steps and services with a host of their own (your-team.atlassian.net). Names only: an address, a port, a path, a wildcard or a private name (`.local`, `.internal`) is refused, saying why. Turning it on and off is the owner's, as package installs are (`sandbox.network`); anyone who can run the room's code sees what's on, and who turned it on. Each change is in the audit log with the hosts it came to.
- **One proxy for both:** the room's package-installs proxy (`egress`) now also takes the automations' hosts (`EGRESS_ALWAYS`, beside the registries' `EGRESS_ALLOW`). Installs still end on time by the proxy itself; when they do, it carries on for the hosts rather than exiting. It opens HTTPS (CONNECT, port 443) tunnels to those exact names only, and refuses a name that resolves to a private address. The hosts last a day after they were last needed: each run, look for new items or connection check renews them, and the sweep removes a proxy no one has needed. On Docker and on Kubernetes alike (`ProxyBase`, shared by `Egress` and `KubeEgress`).
- **Every program in the room** can reach those hosts while they're on, not only flows: the dialog says so, as it's the room's way out.
- **Pieces go through it:** Activepieces' pieces use Node's own fetch, which follows `HTTPS_PROXY` only when told (`NODE_USE_ENV_PROXY=1`), and the engine's calls to its own worker, the AI gateway and the room's services stay off the proxy (`NO_PROXY`). Found by running a real flow in a throwaway sandbox against a stand-in proxy: without it, a piece looked hosts up itself and failed; with it alone, the engine's own calls went to the proxy and broke the run.
- **Refused, with a reason:** a host that isn't on gets "isn't one of the hosts this room may reach: its owner chooses them under Automations, Internet", which a step shows as its error.
- **Looked at in a browser**, light and dark, for parts fourteen to sixteen: the Connections dialog with Postgres's form, the Internet dialog, and a polling trigger's panel. Fixed on the way:
  - the dialog's Name field had bigger type than the rest (`md:text-xs`);
  - a piece's note among its fields showed its Markdown as written ("\*\*NOTE:\*\*"), and is now rendered, small (`PieceNote` in `step-panel.tsx`);
  - "Try it" now sits beside "Turn on";
  - the title bar's More tooltip stayed open over the tool's header after choosing a theme, because the menu gives focus back to its button. It now waits for the pointer (`title-bar.tsx`).

**Where:** `packages/contracts/src/automations.ts` (`PIECE_HOSTS`, `hostProblem`, `internetHostsOf`, `AutomationInternetInput`); `apps/api/src/automations/automation-internet.service.ts` and `.controller.ts`, `connections-vault.ts` (the hosts with each run), `runner/runner.client.ts`, `sandbox/sandbox.controller.ts`; `apps/runner/src/egress.ts` (`ProxyBase`, `planOf`, `proxyEnv`), `kube-egress.ts`, `server.ts` (`sandbox/services`, and the hosts before a run); `sandbox/agent/src/egress.ts` and `egress-policy.ts`; `sandbox/image/automation/host.mjs` and `engine-call.mjs` (the proxy settings for pieces); web `tools/automations/internet-settings.tsx`, `automations-tool.tsx`, `connections.tsx`.

**Tests:** `packages/contracts/src/internet.test.ts` (4: names only, every host of a service once, what's refused, the API's alone), `apps/runner/src/egress.test.ts` (5: the proxy's settings and reading them back, installs and hosts together, no restart for the same hosts, going when there's nothing), `sandbox/agent/src/egress-policy.test.ts` (10, adding the refusal naming the room's hosts), and `apps/runner/test/automation-internet.e2e.mjs` (11/11, on the real internet: addresses and private names refused, an editor unable to turn it on, nothing reached while it's off, GitHub turned on and a flow's HTTP step reaching api.github.com while example.com is refused, and off again).

### Automations, part fifteen: a service's new items ✅ (2026-11-18)

**What:** pieces' polling triggers, as Activepieces' server runs them: a flow that starts on a service's new items (Postgres's New Row, a new Jira issue, a new RSS item, a new Notion database item: 37 of them, across 12 pieces), with nobody in the room.

- **The trigger's panel** ("Starting by itself") says how often it looks (every 5 minutes unless changed, every minute at most, once a day at least), turns it on and off, says when it next looks and last started a run, and why it stopped if it did. **Try it** asks the service now for an example of what the flow would be given, with "Use it as what to send".
- **Turned on, what's there already doesn't count:** the piece's own ON_ENABLE remembers it, in a store of the trigger's own (a file in the sandbox, apart from flows' store), and each look (RUN) gives only what's new since, each item a run of its own, with that item as the trigger's output. Turned off, the piece forgets (ON_DISABLE); turned on again, it starts from what's there then.
- **The timer** is the schedules' (every 20 seconds): a trigger whose time has come is claimed in Valkey first, so with several API servers one looks. A look that finds more than the room's queue holds says how many were passed over. A flow whose file no longer starts on new items turns itself off and says why, as schedules and room events do.
- **Connections** (part fourteen) are given to each look, so a piece signs in as a run's steps do. Services on the internet wait for the room to reach it (the internet switch and allowlist, next); the room's own databases work now.
- **A look that fails says why** on the panel, and tries again next time. Found so: Postgres's New Row reads its order column as a date wherever it can, so an integer id is taken for a time in 1970 and the look fails ("invalid input syntax for type integer"); order by a timestamp, such as `created_at`, as its own note suggests.
- **How:** `automation.py`'s `poll` op calls the engine's EXECUTE_TRIGGER_HOOK through `engine-call.mjs`, at once rather than behind the room's runs; the schedule piece's own triggers, polling ones to Activepieces, stay with the schedules' timer.

**Where:** `packages/contracts/src/automations.ts` (`PollInput`, the `poll` kind and op); `sandbox/image/automation.py` (`poll`, `polling_piece`), `automation/engine-call.mjs`, `automation/host.mjs` (a polled item as the trigger's output); `apps/api/src/automations/automation-triggers.service.ts` (`pollDue`, `pollHook`, `pollTest`) and `.controller.ts` (`poll-test`), `runner/runner.client.ts`; web `tools/automations/poll-settings.tsx`, `step-panel.tsx`.

**Tests:** `apps/runner/test/automation-polling.e2e.mjs` (16/16, about three minutes: the room's Postgres with a row already, a connection to it, less than a minute refused, turned on with when it next looks, two rows added each a run with its row and the old one not, when it last looked, turned off and a row then not running, the file no longer on new rows turning it off by itself).

### Automations, part fourteen: the room's connections ✅ (2026-11-18)

**What:** n8n's credentials, for Activepieces' pieces: a room keeps the sign-ins its flows use (a Slack token, a database's password), and a step chooses one by name (`{{connections['room-db']}}`, Activepieces' own expression). Until now no piece could sign in at all.

- **The Connections dialog** (the tool's header, or "Connections…" on a step that needs one): each connection with its piece, the fields that aren't secret (a host, a user), and whether it worked when last tried. Owners add one with the fields its piece describes for its own sign-in (a secret, a user and password, or its own fields, such as Postgres's host, port, user, password and database), and **Save and test** tries it at once; they give one new details, or remove it. Anyone who can run the room's code sees them, tries them, and uses them in a flow. OAuth2 (10 of the pieces) comes later, and says so.
- **A step** that needs one has a **Connection** list of the room's connections for its piece; one named that the room doesn't have says so.
- **Kept safe:** each is sealed with AES-256-GCM in the room's settings (`automationConnections`), under a key of its own (HKDF from the server's secret, apart from GitHub tokens'). Its secret never comes back: not when saved, listed or tried; what's shown is worked out on the server, which leaves out passwords, keys and tokens whatever the browser says. Changes go in the audit log by name and piece only.
- **Given to a run** by the API (`ConnectionsVault`, in `RunnerClient`), opened for that run only, for runs started by hand, a webhook, a schedule, a room event or carrying on; a browser can't hand a run connections of its own (the API takes them out). In the sandbox they go to the worker on stdin and are never written down; Activepieces' engine already keeps them out of a run's details, and the host also takes every connection's secret out of what a run keeps, as a second guard.
- **Tried by the piece's own check** (Activepieces' validate), in the room's sandbox, at once rather than behind the room's runs: `engine-call.mjs` asks the engine one thing and answers. What a database refuses with is said in words ("The user name or password is wrong. (28P01)"), not as its driver's error.
- **Who can use what:** anyone who can run the room's code could send a connection's secret somewhere with a flow, as in n8n, so only owners add them; the dialog says to give a room only what its members may use.

**Where:** `packages/contracts/src/automations.ts` (`ConnectionValue`, `AutomationConnectionInput`, `AutomationConnection`, `shownOf`, `connectionNameOf`, `AutomationRunnerInput`); `apps/api/src/automations/connections.ts`, `connections-vault.ts`, `automation-connections.service.ts` and `.controller.ts`, `github/token-box.ts` (a key for each purpose), `runner/runner.client.ts`, `sandbox/sandbox.controller.ts`; `apps/runner/src/automations.ts` and `server.ts`; `sandbox/image/automation/engine-call.mjs`, `automation.py` (`test-connection`) and `automation/host.mjs` (connections in the engine's shape, and secrets taken out); web `tools/automations/connections.tsx`, `automations-tool.tsx`, `step-panel.tsx`.

**Tests:**
- `packages/contracts/src/connections.test.ts` (4: each kind of sign-in, what's shown, the expression, who may give a run them), `apps/api/src/automations/connections.test.ts` (5: sealed, a key of its own, replaced, opened for a run, a refusal in words)
- `apps/runner/test/automation-connections.e2e.mjs` (20/20: the room's own Postgres, a connection saved and tried by the owner, what's shown, wrong details saying why, a flow's Postgres step querying with it, the secret in neither the list nor the run's details, an editor using and trying but not adding or removing, a browser's own connections ignored, a removed one saying so)
- `apps/web/test/automations.e2e.mjs` (123/123), adding the dialog, a piece's own fields, wrong details saved and saying so, the secret nowhere on the page, a step choosing it and saying when it's gone; `a11y.e2e.mjs` (163/164; the one miss was the settings page not loading within 30 seconds on a phone while other work was compiling, not this), adding the dialog with its form open

### Automations, part thirteen: CodeChatter's own steps ✅ (2026-11-18)

**What:** three built-in steps that only CodeChatter can have, under **This room** in the step picker: **Run a command** (n8n's Execute Command), **Ask the room's AI** and **Post to the room's chat**. With part twelve's events they close the loop: "someone types /deploy staging, run the deploy script, and say in the chat how it went".

- **Run a command:** bash, in the room's files (a folder of the room, or its top; a folder outside it is refused), inside the sandbox's jail like the flow, with the room's services and no other network. It gives `exitCode`, `stdout`, `stderr` (a megabyte each at most), `timedOut` and `durationMs`. It's stopped after the seconds asked (60 if none, 600 at most), with whatever it started. A command that fails fails the step, with its code and the last lines it printed; told not to, it gives the code for a router. The engine's own worker port and token aren't in its environment.
- **Ask the room's AI:** the model the room uses, through its AI gateway, so there's no key in the room and the room's rules apply (the interview switch, the rate limit, traces). Instructions, a model if not the room's, and "Answer as JSON", which reads the answer (in a fence or not) as `json` for the next steps.
- **Post to the room's chat:** a message everyone in the room sees, from **Automations** (no author, drawn as GitHub's are, links clickable), kept with the chat and found by its search. It reaches the API the way the AI does, through the agent's gateway door and the runner, which names the room (`/codechatter/chat` on the door, `/api/internal/automations/chat` on the API, never reachable from a browser). 20 a minute a room; none in an interview's chat. It doesn't count as unread, as GitHub's don't, and doesn't set off a chat event, so a flow can't answer itself forever.
- **In the gallery:** "Answer /status in the chat with what's changed" and "Tell the chat when a Run fails" (both run here), and "Explain failing tests with the room's AI" (which needs the room's AI, so the examples test checks its steps but doesn't run it).

**Where:** `sandbox/image/automation/builtins.mjs` (`run_command`, `ask_ai`, `post_to_chat`, `doorOf`, `folderOf`, `commandEnv`); `apps/runner/src/gateway.ts` (the chat's address on the door); `apps/api/src/automations/room-events.controller.ts` (`chat`); the message kind `automation` (`packages/contracts/src/chat.ts`, `packages/db/src/schema/app.ts`: a type only, no migration, and `MessagesService.post`); web `tools/automations/builtins.ts`, `step-picker.tsx`, `examples.ts`, and `components/room/chat-panel.tsx`.

**Tests:**
- `sandbox/image/automation/builtins.test.mjs` (18: the door, folders, the command's environment, the AI and the chat through a stand-in door with their refusals; running commands, which needs bash and a Unix folder, is skipped on Windows and runs for real below)
- `apps/runner/test/automation-codechatter.e2e.mjs` (18 checks: a chat command running a command in the room's files and answering in the chat as the automations, kept in its history; a failing command, one told not to fail, one out of time, a folder outside the room; the room's files as its folder and no engine token; the room's AI asked; the chat's address refusing strangers, an empty message and browsers): 18/18 with the local model (`gemma4:e4b`), which answered "Ready". With no model running, the AI step fails with a plain "The AI request failed", which the test also accepts.
- `apps/runner/test/automation-examples.e2e.ts` 11/11 (193 examples, 91 run here, the two new ones posting to the chat for real), and `apps/web/test/automations.e2e.mjs` 114/114.

### Automations, part twelve: what people do in the room ✅ (2026-11-18)

**What:** six more room events, from what people do rather than the audit log: **a Run fails** and **a Run finishes**, **tests fail** and **tests are run** (the Tests tab), **a commit is made in the sandbox**, and **a chat message**. "When a Run of a Python file fails, ask the AI why and post it", "when someone types /deploy staging in chat, deploy to staging", "on every commit in the terminal, run the linter".

- **A Run:** the API sees each Run end (`realtime/events.gateway.ts`) and queues one event, with the file, the command, how it ended (`code`, `reason`), how long it took, and the last 4,000 characters it printed, without the terminal's colours; who pressed Run is `by`. It failed when it ended with an error, ran out of time, printed too much or the sandbox failed it; **stopping it doesn't count**, nor a restart. A flow listening for failures also hears it as finished, from the one event (`eventNamesOf`).
- **Tests:** the API reads the Tests tab's stream as it passes to the browser (`TestsWatcher`, decoding the runner's bytes as text) and queues what it came to: passed of total, each case's verdict, time and output, a compile error. Failed means a case failed, errored or ran out of time, or it didn't compile; tests the person left before they finished say nothing.
- **Runs and tests of which files:** the same patterns as files changing (`src/**/*.py`), chosen on the trigger's panel ("Runs of which files", "Tests of which files"); the patterns carry over when the event changes between files, Runs and tests.
- **Commits in the sandbox:** the agent watches the repository's reflog (`/workspace/.git/logs/HEAD`, a stat every second and a half) and reads only what's added after it starts: commits however they're made (a terminal, Git in the sandbox, a script), including amends, merges, cherry-picks and reverts, not checkouts, resets, rebases or fast-forwards. Nothing is run and no hook is installed, so a repository's own config can't make the agent run anything. The runner sends them to the API's internal address (`/api/internal/automations/events`, its service token naming the room; Caddy never lets browsers reach `/api/internal`). The flow gets the branch and each commit's id, parent, kind, message, author and time; `by` is who git says, a name and not an account.
- **Chat:** a message queues an event once, though a retried send returns the same message (claimed in Valkey by the message's id). The trigger can listen only for messages that start with something, such as `/deploy`: case doesn't matter, and a start ending in a letter must end a word (`/deploy` isn't `/deployment`). What follows is `data.args` (`/deploy staging` gives `staging`).
- **Running them:** on the same queue as the other room events, with the same limit (30 runs a minute a flow) and the same rule that the file wins. Interview rooms have none.
- **Fixed on the way:** git didn't work in a terminal at all: `/workspace` belongs to the file-sync agent, and terminals and Run work as another user, so every git command there said "dubious ownership". Both images now have `/etc/gitconfig` trusting the sandbox's repositories (each sandbox is one room's).

**Where:** `packages/contracts/src/room-events.ts` (the events, `eventNamesOf`, `chatCommandOf`, `keptRoomEvent`, what each gives) and `automations.ts` (`startsWith`); `sandbox/agent/src/git-log.ts` (`commitsOf`, `branchOf`, `ReflogWatcher`); `apps/runner/src/room-events.ts`; `apps/api/src/automations/room-activity.ts` (`queueRoomEvent`, `runEventOf`, `TestsWatcher`), `room-events.controller.ts`, `automation-triggers.service.ts` (`onEvent`), `realtime/events.gateway.ts`, `judge/judge.controller.ts`; `sandbox/image/gitconfig`; web `tools/automations/room-event-settings.tsx`.

**Tests:**
- `packages/contracts/src/room-events.test.ts` (11, adding the settings each event keeps, failed heard as finished, chat starts, and the API refusing a start of two lines), `sandbox/agent/src/git-log.test.ts` (6: each kind of commit, what isn't one, merges, the last twenty, the branch, and the watcher saying only what's new, a line half written, and a repository made again), `apps/api/src/automations/room-activity.test.ts` (6: what fails a Run, its output as plain text, the Tests tab's stream cut anywhere in its bytes)
- `apps/runner/test/automation-activity.e2e.mjs` (27 checks: a Run pressed over Socket.IO failing, with the file, how it ended, its output and who; a passing Run and another file not running it; failing tests with each result, passing ones not; a chat command with what follows it, other messages and a retried send not; two commits made with git in the sandbox, with their branch, kinds, messages, author and parent; the repository it made removed)
- `apps/web/test/automations.e2e.mjs` (114 checks), adding: a Run failing keeping the files asked for, the chat asking what a message starts with, and its example being a command
- Run again after it: `automation-events.e2e.mjs` 17/17

### Automations, part eleven: waiting, and approvals ✅ (2026-11-18)

**What:** n8n's Wait node, on Activepieces' own pieces: **Delay For** and **Delay Until** pause a run for a time or until a date, and the webhook piece's **Respond and Wait for Next Webhook** answers its caller and pauses until its own address is called. That address is how an approval works: send it (by Slack, email, a chat message) with `&action=approve` or `&action=reject`, and the run carries on with what was in the call, for a router to decide on.

- **Approval links**, a built-in step, make a link for each choice ("approve, reject", or your own) before the run waits, so they can be sent first (the wait's own address only exists once it has paused): the "Respond and Wait for Next Webhook" step after them waits at the same address, and gives the choice clicked as `queryParams.action` for a router. Someone clicking one in a browser gets a plain page saying their answer was passed on, or that nothing is waiting any more. The gallery has "Ask for approval before deploying" (Slack, then Netlify or a reason) and "Follow up on a new issue a day later".
- **A waiting run** is shown as "Waiting until 14:00" or "Waiting for a call to its address", not as a failure; it carries on **as the same run**, from where it stopped ("waited"), with what had run kept. One waiting for a time can be carried on now, by someone with Run rights.
- **Waiting for a time** survives the room going quiet: a sandbox stops after 15 idle minutes, so the API keeps the waits. Its 20-second timer asks rooms that ran automations in the last half hour which runs are waiting (looking doesn't wake a room), keeps those waiting for a time with the room's settings, and when one's time comes wakes the sandbox and carries it on, claimed first so two API servers don't both.
- **Waiting for a call:** the address is the API's (`/api/hooks/automations/resume/:room.:mark/:run/:token`; the mark is the server's own), with a token of the run's own, checked in the sandbox and never shown in the run's details. `/sync` keeps the caller waiting for the run's answer (its last step's output, or what a step that waits again says to answer), as a webhook told to answer when the flow finishes does. Two calls at once carry it on once; a second call, or a wrong token, finds nothing (404). A webhook flow that answers when it finishes and pauses answers with what the waiting step said.
- **How:** the engine asks its server for a waitpoint; `automation/host.mjs` answers it (the address, or the time), the run ends as PAUSED, and `automation.py`'s `resume` queues it to carry on with the engine's waitpoint resume.

**Where:** `sandbox/image/automation/host.mjs` (`/v1/waitpoints`, the resume mode, approval links' address) and `builtins.mjs` (`approval_links`), `automation.py` (`waits`, `resume`, the token kept back), `apps/runner/src/server.ts` (`waits` looks without waking), `apps/api/src/runner/runner.client.ts` (the resume address, and rooms that ran automations lately), `apps/api/src/automations/automation-triggers.service.ts` (`carryOnWaits`, `resumeHook`) and `automation-hooks.controller.ts`, web `flow-view.tsx` (waiting runs, Carry on now).

**Tests:** `sandbox/image/automation/builtins.test.mjs` (15, adding Approval links against a stand-in worker); `apps/runner/test/automation-wait.e2e.mjs` (21 checks: a Delay pausing a run and saying until when; its token never shown; the room saying what's waiting; the API's timer carrying it on by itself, as the same run from where it stopped, in time; a person carrying an hour's wait on now, once; waiting for a call, a wrong token finding nothing, the call carrying it on with what was sent and the caller at /sync getting its answer; a second call finding nothing; approval links made before the wait, clicking one in a browser saying thanks and carrying the run on with the choice, and the other link then saying nothing's waiting).

### Automations, part ten: who may call a webhook ✅ (2026-11-18)

**What:** as n8n's Webhook node, a webhook can ask more of a call than knowing its secret address: **a header** with a secret value (an API key), **basic auth**, or **a signature of the body** made with a shared secret, as GitHub sends in `X-Hub-Signature-256` (`sha256=` and the HMAC-SHA256 in hex) and Shopify in base64, with the header and what comes before the signature set to suit the service.

- **On the webhook's panel,** "Who may call it" chooses, saves, and says what it asks now; a secret is typed in, kept sealed (AES-GCM, as GitHub tokens are) and never shown again ("Set: type a new one to change it").
- **The live address** refuses a call that doesn't show it (401, saying what was missing or didn't match, never the secret). **The test address** still takes it, and says whether the live one would have, so a service can be set up and its signature checked before turning it on.
- **Checked the same way every time:** comparisons take the same time whatever matches; a signature is checked against the body exactly as it came (kept for JSON, forms and text), so a body changed on the way fails.
- Headers that are the browser's or the server's (`Cookie`, `Host`, `Authorization` for a header secret) can't be chosen; a secret is at least 8 characters.

**Where:** `apps/api/src/automations/hook-auth.ts` (new), `automation-triggers.service.ts` and `automation-hooks.controller.ts`, `main.ts` (the raw body), contracts' `AutomationHookAuthInput`, web `components/room/tools/automations/hook-auth-settings.tsx` on `trigger-settings.tsx`.

**Tests:** `apps/api/src/automations/hook-auth.test.ts` (7: each kind, a header's name in any case, a signature on a changed body, GitHub's and Shopify's forms, a secret that can't be read, nothing shown back, settings refused); `apps/runner/test/automation-hooks.e2e.mjs` (37 checks), adding a signature asked for and never shown, an unsigned call and a forged one refused, a signed one run, the test address saying it would be refused, a header and basic auth, a short secret refused, and back to the address alone; `apps/web/test/automations.e2e.mjs` (106 checks), adding the panel.

### Automations, part nine: sub-flows ✅ (2026-11-18)

**What:** n8n's Execute Workflow. A built-in step, **Call a flow** (with the data steps), runs another flow in the room with what it sends, and gives what that flow's last step gave, so a long flow can be split into pieces, and one piece used by several.

- **Who may be called:** only a flow whose trigger is This room: **Called by another flow** (n8n's Execute Workflow Trigger), so a flow isn't run from elsewhere by surprise. The step offers just those; one named in the file that can't be called is still shown, to be put right. There's nothing to turn on (the API refuses it, and its panel says why).
- **Waiting** (the default), the called flow runs there and then, inside the caller's run and the time it has left, as its own run of its own flow ("Called by Caller"); its last step's output is this step's. **Not waiting,** it's queued for after, and the step gives its run's id.
- **What's stopped, and why:** a flow that can't be called; one that fails, took too long or was stopped ("Fails when called failed: No stock left"); and flows calling each other more than 5 deep, such as one calling itself. Stop stops the caller and the flow it called.
- **How:** the step asks the worker running its flow (`automation/host.mjs`), on the engine's own loopback port, which runs the called flow with a second engine and answers when it's done; the live view stays the caller's. `node:http`, not `fetch`, as `fetch` gives up on an answer after 300 seconds.

**Where:** `sandbox/image/automation/builtins.mjs` (`call_flow`), `automation/host.mjs` (`callFlow`, nested runs), `automation.py` (`find`), contracts' `room-events.ts` (`flow.called`), web `components/room/tools/automations/builtins.ts` and `error-flow-field.tsx` (`CallFlowField`, and `useOtherFlows` shared with the error flow).

**Tests:**
- `sandbox/image/automation/builtins.test.mjs` (14, adding Call a flow against a stand-in worker: waiting, not waiting, JSON typed as text, a failure's reason, and outside a run)
- `apps/runner/test/automation-subflows.e2e.mjs` (13 checks: calling and getting the last step's output, used by the next step; the called run its own, saying who called it, with the live view left alone; not waiting, queued and run after; a flow that can't be called refused and not run; a called flow's failure failing the step with its reason; a flow calling itself stopped 5 deep, with a run for each level; and a called flow refused as a room event to turn on)

### Automations, part eight: an error flow ✅ (2026-11-17)

**What:** n8n's error workflow. A flow names another under **If it fails, run** (its details, beside "What it's for"); when one of its runs fails or takes too long, that flow runs, with what went wrong.

- **The error flow** starts on This room: **Another flow fails**, so it says what it is on the chart; only such flows are offered, and one named in the file that isn't is still shown, to be put right. It has nothing to turn on (the API refuses it, and its panel says why): the failing flow names it.
- **What it gets** is what n8n's Error Trigger gives: `execution` (the run's `id`, `retryOf`, `error` with its `message` and the `step` it failed at, `lastNodeExecuted`, `mode`, what started it, and when), and `workflow` (`id`, `name`, `path`). The run says "Sync the orders failed" where others say Webhook or Schedule.
- **The failed run says so:** "its error flow ran", or why it didn't (the flow isn't in the room any more).
- **No loops, no surprises:** a step tried on its own doesn't start it, nor does a run that was stopped; an error flow that fails doesn't start another.
- **Where it happens:** in the sandbox, as n8n does it in-process: when a run ends failed, `automation/host.mjs` asks `automation.py` to queue the error flow, found by its id wherever its file is, and the worker already running goes on to it (`noWorker`, so there's never a second worker on the same queue).

**Where:** `sandbox/image/automation/host.mjs` (`queueErrorFlow`), `sandbox/image/automation.py`, contracts' `room-events.ts` (`flow.failed`, `ERROR_FLOW_EVENT`) and `automations.ts` (`errorRun`, `errorProblem`), web `components/room/tools/automations/error-flow-field.tsx`, and the error flow's note in `room-event-settings.tsx`.

**Tests:**
- `apps/runner/test/automation-error-flow.e2e.mjs` (12 checks: a failing run starting its error flow, which gets the run, the error, the step and the flow as n8n's does; the failed run saying so; a step tried alone not starting it; an error flow that fails not starting another; one that isn't there saying so; and an error flow refused as a room event to turn on)
- `apps/web/test/automations.e2e.mjs` (103 checks), adding: an error flow's trigger having nothing to turn on, and "If it fails, run"

### Automations, part seven: room events ✅ (2026-11-17)

**What:** a flow that runs when something happens in its room: files changing, a commit pushed or a pull request opened from Source control, the room published to GitHub, someone let in or leaving, the room's settings or its sandbox's image changing. n8n has nothing like it, as it isn't an IDE: "when someone changes a Python file, run the linter and post what it found", "when a commit is pushed, write release notes".

- **Choosing it:** "Change the trigger" lists **This room** first, with each event and what it means. The trigger's panel chooses the event and, for files, which ones: globs, one a line or comma-separated (`src/**/*.py`), every file when empty; a pattern outside the room says so. It shows an example of what the flow is given, with "Use it as what to send" to try it, and turns it on, as a schedule's does.
- **What the flow gets:** `event`, `at`, `by` (who, by id and name), and for files `files` (each `path`, `kind`, `change`: added, changed, renamed, moved, deleted or restored, and `from` when it moved), or the event's `data` (a commit's branch, a pull request's number and address).
- **Files changing** is seen by collab, which has each room's files open (`apps/collab/src/extensions/automation-events.ts`): what people change through their own connection, collected per file (added then edited is added; added then deleted is nothing; renamed back is nothing; many keystrokes are one change), sent 3 seconds after they stop, or at most 15 seconds after the first change. **What the sandbox writes doesn't count**, so a flow that writes files can't set itself off; nor does the server's own seeding, or another collab server's share (it counts its own).
- **The rest** come from the audit log: `AuditService.record` queues the room actions that are events.
- **Running them:** both go on one Valkey list, taken from atomically by the API every second (`AutomationTriggersService.drain`), so with several API servers each event runs once; the flows listening for it, and for files only those whose files match, run in the room's sandbox. A flow is run at most 30 times a minute by events, and says so when some were passed over. The queue is kept to 1,000, so it can't grow without end while the API is away.
- **The file wins,** as with schedules: a run sends back what the flow's file listens for now, and the trigger follows it; a flow whose trigger is no longer a room event, or listens for another one now, turns itself off and says why, rather than run for the wrong thing.
- **In the flow file** the trigger is Activepieces' webhook trigger with a `room` setting: the engine needs a piece trigger to start a run, and taken to Activepieces the flow still works, as a webhook.

**Where:** `packages/contracts/src/room-events.ts` (the events, what they give, globs); `apps/collab/src/extensions/automation-events.ts`; `apps/api/src/audit/audit.service.ts`, `apps/api/src/automations/automation-triggers.service.ts` (`drain`, `onEvent`, `runTriggered`, shared with schedules) and `RoomsRepository.userNames`; `sandbox/image/automation.py` and `automation/host.mjs`; web `components/room/tools/automations/room-event-settings.tsx`, "This room" in `step-picker.tsx`, `newRoomEventTrigger` in `model.ts`.

**Tests:**
- `packages/contracts/src/room-events.test.ts` (7: globs, several at once, folders, settings that can't be used, reading a flow's event) and `apps/collab/src/extensions/automation-events.test.ts` (8: only a person's own connection, every kind of change with who, the sandbox's and the server's not counting, changes that cancel out, deleted paths, many keystrokes as one, the event queued once the edits stop, and a long stream still sent)
- `apps/runner/test/automation-events.e2e.mjs` (17 checks: a person's edits through collab, as a browser makes them, running a flow with the files it listens for and who; other files and the sandbox's changes not running it; many edits as one run; the room's settings changing, from the audit log; a flow listening for another event now turning itself off and not running; what can't be used refused)
- `apps/web/test/automations.e2e.mjs` (101 checks), adding: the room's events among the triggers, its panel in place of the webhook's, a pattern outside the room, the example used as what to send, turning on and what it listens for, and forgetting it

### Automations, part six: schedules ✅ (2026-11-17)

**What:** a flow that runs by itself at set times, as n8n's Schedule Trigger, with nobody in the room. The trigger is Activepieces' own schedule piece, already in the image: every few minutes, every hour, day, week or month, or a cron expression, each with its timezone.

- **The panel** (the trigger's, under "Starting by itself") shows the cron the settings come to and the next three times, on the schedule's own clock, says plainly what's wrong with a cron that can't work (a minute of 61, 30 February, a timezone that isn't one), and turns it on. On, it says when it next runs and last ran. Changing the settings while it's on changes when it runs, once the typing stops.
- **What the flow gets** is what the schedule piece gives: `cron_expression`, `timezone`, and `scheduled_at`, the time it was for.
- **The timer** is in the API, every 20 seconds (`AUTOMATION_SCHEDULE_TICK_MS`): each flow whose time has come runs once. Each time is claimed in Valkey first (`SET NX`), so with several API servers only one runs it, and when it ran is kept with the room, so a restart doesn't run it again. A time missed by more than 10 minutes, with the server down, isn't made up, as n8n doesn't; nothing from before it was turned on runs. The room's sandbox is started for it.
- **The file wins:** the flow is a file anyone can change, by hand or with git. A run sends back the schedule the file has now, and the next time goes by that. A flow whose trigger is no longer a schedule, or that's gone, turns itself off and says why; turning it on again forgets that.
- **Cron** is our own, small and tested (`packages/contracts/src/schedule.ts`), as nothing in the API read cron and no package was added: five fields, lists, ranges, steps, names, `@daily` and the like, either day field matching as in Vixie cron, on a timezone's clock. On the night clocks go forward, a time that doesn't exist is passed over; when they go back, one that happens twice runs twice. The API and the panel use the same code, so the times shown are the times it runs.

**Where:** `packages/contracts/src/schedule.ts` (and `automations.ts`: the `schedule` kind); `apps/api/src/automations/automation-triggers.service.ts` (`tick`, `runScheduled`) and `RoomsRepository.withSetting`; `sandbox/image/automation.py` (only while it still starts on a schedule, and sending its schedule back) and `automation/host.mjs` (the schedule piece's output); web `components/room/tools/automations/schedule-settings.tsx`.

**Tests:**
- `packages/contracts/src/schedule.test.ts` (16: reading cron and its mistakes, timezones, weekdays and either day field, 29 February and a cron that never comes, the clocks changing both ways, the piece's six triggers, and what's due: once, the latest of several missed, none from long ago or from before it was on)
- `apps/runner/test/automation-schedules.e2e.mjs` (22 checks, about three minutes, as cron counts in whole minutes: a second API of its own runs its timer every second beside the dev API's, so each time is wanted by two servers; it runs by itself, once each time, with what the schedule piece gives; the file's schedule changed by hand is followed; a flow no longer on a schedule turns itself off and doesn't run; schedules that can't be used are refused)
- `apps/web/test/automations.e2e.mjs` (93 checks), adding: the next times shown, a wrong cron saying why and not turning on, turning on and when it next runs, changing its times while on, and forgetting it

### Automations, part five: turning a flow on, with webhooks ✅ (2026-11-17)

**What:** a flow that starts by itself when something calls it, as n8n's Webhook node: GitHub, a CI job or a form sends to its address, and the flow runs in the room's sandbox, with nobody in the room.

- **Turning it on** is on the trigger's panel: it gets a **live address**, which runs the flow, and a **test address**, which runs nothing and shows what was sent, with "Use it as what to send", to set the flow up with real data. It can be turned off and on, given a **new address** (the old one stops at once), or forgotten.
- **What the flow gets** is what Activepieces' webhook trigger gives: the body (JSON, a form, or plain text), the headers without cookies or what the proxies add, and the query, with any method.
- **Answering:** at once, with the run's id (202), or when the flow finishes, with what its last step gave (or 500 and why it failed), waiting up to 30 seconds.
- **The run** says a webhook started it. A flow whose file has moved is still found, by its own id; one that's gone says so.

**Kept safe:**
- The address's token is the secret, as with Slack's and GitHub's incoming webhooks: only its hash is matched against, in constant time, and the token itself is sealed (AES-GCM, as GitHub tokens are), so people who can run the room's code can see the address again. A wrong address, another room's, or one for an interview room finds nothing (404), and says nothing about the room.
- Each address takes 60 calls a minute; a room can have 10 flows turned on; bodies are up to 1 MB.
- Turning on, changing and forgetting need Run rights, and each goes in the audit log.

**Where:**
- **API:** `apps/api/src/automations/` (`automation-triggers.service.ts`; `automation-triggers.controller.ts` for `/api/rooms/:id/automations/triggers`; `automation-hooks.controller.ts` for the public `/api/hooks/automations/:room/:token` and its `/test`), the bodies webhooks send in `main.ts`, and `RoomsRepository.setSettingEntry`. Triggers are kept in the room's settings, one entry each, changed in one statement so two people changing different ones don't undo each other: no migration.
- **Sandbox:** `automation.py` finds a flow by its id when its file has moved, and passes the headers and query on; `host.mjs` gives them to the engine.
- **Web:** `components/room/tools/automations/trigger-settings.tsx`, on the webhook trigger's panel.

**Left** (in `docs/pending.md`): an error flow, sub-flows, waiting and approvals, forms and chat, and a webhook checking a signature besides its address.

**Tests:**
- `apps/runner/test/automation-hooks.e2e.mjs` (28 checks, the whole way: turned on through the API and called from outside, with Activepieces' engine running it; the test address showing what it was sent, without cookies, and running nothing; answering when finished with the last step's output, the query and a header; the run saying a webhook started it; answering at once; a form, plain text and GET; turned off; a new address and the old one stopping; a moved file still found; wrong addresses and another room's; someone signed out; too many calls; and forgetting it)
- `apps/web/test/automations.e2e.mjs` (87 checks), adding: turning on, the address, a test call shown and used as what to send, a call from outside running it and showing as "Webhook", and forgetting it

### Deleted files, and edits saved once ✅ (2026-12-31)

Deleting a file only ever hid it, and nothing showed where it had gone. The automated tests' room had 6,777 deleted files behind the 241 anyone could see: 5.5 MB for everyone to load, and over a minute to open on a busy computer. Without them it's 1.4 MB and opens in under a second.

- **Undo** for a few seconds after a file or folder is deleted, and **Deleted files…** in the ⋯ menu of Files: what was deleted, by anyone, the latest first. A file goes back where it was with everything in it, and a folder with its files. Those who may edit the room see it.
- **For good:** one, or all of them, after a question; and by themselves 30 days after they were deleted, as the room opens. A notebook's cells and a file's breakpoints go along. Checkpoints in History keep theirs.
- **Edits are saved once.** Each save of a document also wrote its recent edits a second time, with everything ever deleted in it, in case another server's edits had been lost. That was half of the edits table here (10 of 19 MB for that room). Now it's written only when another server sent something, or something is missing ([ADR 0005](adr/0005-collab-hocuspocus.md)).
- **Where:** `packages/workspace-model/src/bin.ts`, `apps/collab/src/extensions/{deleted-files,persistence}.ts`, `apps/web/components/room/deleted-files-dialog.tsx`.
- **Tests:** `apps/web/test/deleted-files.e2e.mjs` (18 checks, two people), `apps/collab/test/collab.e2e.mjs` (28, a file deleted a month ago among them), `apps/collab/test/replicas.e2e.mjs` (7: two live-document servers on one database, one of them killed), `bin.test.ts` and `persistence.test.ts`.

### Code tours ✅ (checked 2026-11-18)

**What:** a guided walk through the room's code, as CodeTour does in VS Code: a tour is stops, each at lines of a file with a title and a note in Markdown. **Tours** is beside the code (Apps, "Beside the code").

- **Making one:** "Add this line to a tour" (or the selected lines) from the editor's right-click menu and the palette asks which tour, or a new one, and the stop's title and note. Stops are edited, reordered (dragging, or the keyboard as on the task board) and removed in the tool.
- **Playing one:** each stop opens its file at its lines, marked in the editor with the note beside them; Next and Back (the keyboard too), and "Stop 3 of 8". Playing is each person's own: one person's place moves nobody else.
- **Stops follow the code:** a stop keeps its file by id (so renames and moves keep it) and its lines as Yjs positions, so text added above moves it with them. A deleted file, or lines wholly removed, says so and can be skipped, rather than landing on other code.
- **Together:** one `room:ID:tours` document. Each tour and stop is its own map, ordered by rank with the id to break ties, so two people adding stops at once both keep theirs. Collab lets only those who can edit files change it: a viewer plays tours, sees no controls to change them, and a forged change is refused and not kept.
- **Where:** `packages/workspace-model/src/tours.ts`; web `components/room/tools/tours/` and `editor/tour-marks.ts` (the action and the marked lines), wired in `wire-editor.ts` and `overlays.tsx`.
- **Tests:** `packages/workspace-model/src/tours.test.ts` (with the package's 68), browser `apps/web/test/code-tours.e2e.mjs` 20/20 (two people, a stop following its lines, a deleted file, removed lines, a viewer refused by collab, cleaned up even on failure). Run here: 68/68, then 20/20. One run failed to give test2 back their editor role while the dev API was restarting (another change was being written); it was put back by hand, and the next run passed.
- **Looked at in a browser** (2026-11-19, light and dark: the add-stop dialog, the panel, a tour playing). **Fixed then:** the stop's lines were painted solid orange, with orange code on them hard to read, as Monaco takes a decoration's class apart at "/" and `bg-brand/15` became `bg-brand`; they're now classes of their own (`cc-tour-line`, `cc-tour-gutter` in `app/globals.css`), a light tint with a line beside it. `code-tours.e2e.mjs` 20/20 after.
- **Finished** (2026-12-29):
  - **Undo** for a removed stop and a deleted tour, for eight seconds, also with the tool closed. It puts back the same stop, in its place and on its lines, and never over one that's there. It first asks the server whether the person may still edit.
  - **Other lines:** a stop whose lines were deleted says "These lines are gone"; select others, in any file, and press **Put it on these lines**. Nothing guesses where lost lines went.
  - **Download and Import** as `.tour` files, the format of VS Code's CodeTour extension (at most 5 MB and 500 steps). A step this room has no file or lines for comes in with its words, marked "No lines yet".
  - **Where:** `packages/workspace-model/src/tour-file.ts`, and `undo.ts`, `place-stop.tsx` and `tour-files.tsx` in `tools/tours`. **Tests:** `tours.test.ts` and `tour-file.test.ts` (26), `apps/web/test/code-tours.e2e.mjs` (31).

### The task board ✅ (checked 2026-11-08)

**What:** one board per room, with **To do**, **Doing** and **Done**. Some cards are written by hand; the rest are the `TODO`, `FIXME`, `HACK` and `XXX` comments in the room's code, which turn up by themselves and open their line when clicked.

- **The document:** `room:ID:tasks`, a single kind. Each card's column and order are one value, and its title, description and assignee each have their own key, so two people moving different cards, or one moving and one editing, both keep what they did. Collab's existing rule covers it: writing needs `files.edit`, so viewers read.
- **Cards from the code** aren't written to the document: each browser works them out and merges them into what it shows, so several people with the board open don't each add the same card. Only a code card that someone moves or assigns is kept, under a key made of the file's id, the marker and the text, so it survives lines moving. When its comment goes, a card in Done disappears quietly, and one in Doing stays, marked "No longer in the code", until someone removes it.
- **The scanner** (`scanCodeTasks`) is a small lexer that knows each language's comments (`//`, `#`, `--`, `/* */`, `<!-- -->`, `%`, `;`) and skips strings, Rust lifetimes and C++ digit separators. It yields every 4096 characters, and the board scans in 5 ms slices, so typing never waits. Files too big for search are skipped and counted, and at most 500 code cards show.
- **Moving:** dragging, the Move menu, or Left and Right on a focused card, with the change read out.

**Where:** `packages/workspace-model/src/tasks.ts`, `apps/web/components/room/tools/tasks/` (`tasks-tool.tsx`, `use-code-tasks.ts`, `connection.ts`, `task-editor.tsx`).

**Checked:** the code and the tests were read against the brief; typecheck and lint are clean.

**Left for later:** all three are done (below).

**Tests:**
- `packages/workspace-model/src/tasks.test.ts` (17: comment styles, words in strings and names, keys when lines move, two people moving cards at once)
- `apps/web/test/task-board.e2e.mjs` (21 checks, two people: adding, dragging, the keyboard and the Move menu, an edit and an assignment at once, filters, a typed TODO becoming a card and opening its line, Doing and Done when the comment goes, a viewer, and collab refusing a viewer's write)
- `a11y.e2e.mjs` includes the board

### The task board, next ✅ (checked 2026-11-19)

**What:** the board's three loose ends.

- **Only what changed is scanned again.** Each file's code cards are kept (`CodeTaskIndex`, `packages/workspace-model/src/task-scan.ts`); a change to the files marks only the files it touched. A deep event under the files' contents names its file as the first part of its path; a text replaced whole shows up as a changed key of the contents map itself. Files added, removed, renamed or moved are found by comparing ids and paths. The whole room is scanned once, when the board opens. A scan cut short leaves its unfinished files to do, and a file that changes while it's being read is read again.
- **Identical TODOs are separate cards.** Two `// TODO: check this` in one file are counted from the top: the first keeps the id cards always had (file, marker, text), so boards made before keep their Doing column and assignees, and the second and later ones add which one they are (2, 3…). Lines added above, or other text edited, change nothing. When one of two identical ones is deleted, the one left is the first, so it takes the first's id (and its column and assignee): which one that was can't be told from the text.
- **Undo for a deleted card.** Deleting a hand-written card shows "Task deleted." with **Undo** for eight seconds; Undo writes the card back as it was (title, description, column, order, assignee) for everyone (`restoreTask`), and never over a card that's already back. The board's connection is kept open for the Undo even if the board is closed, and the room's access is asked again before writing. A code card is deleted as before.

**Where:** `packages/workspace-model/src/task-scan.ts` (new), `tasks.ts` (`occurrence`, `codeTaskKey`, `restoreTask`); `apps/web/components/room/tools/tasks/use-code-tasks.ts`, `connection.ts` (`retain`), `tasks-tool.tsx` (`remove`).

**Checked:** the diff read against the brief; the model built and its tests, lint, the web typecheck, the board's browser test and a11y run; the board and its Undo looked at in light and dark.

**Tests:**
- `packages/workspace-model/src/tasks.test.ts` (78/78 in the package: identical TODOs as two cards and their ids through lines added and one deleted, an old board's ids, Undo writing the same card back and not twice, two people undoing at once, and the scan's bookkeeping: typing in one file scanning only it, renames and moves, binary and big files, a scan cut short)
- `apps/web/test/task-board.e2e.mjs` (31/31, two people: two identical TODOs as two cards, one in Doing staying so with its assignee after a line above, deleting the later one, an old board's id, Undo seen by the other person, and Undo after the board was closed)
- `a11y.e2e.mjs` (166/166), and the task board test checks the Undo toast with axe in both themes

### The room summary, posted to the chat ✅ (2026-12-26)

**What:** a finished Room summary has **Post to chat**: a preview to edit, then it's sent as your own message, so someone who missed a meeting can be handed it.

- **The message:** "Room summary, last hour, asked by Ana", then the summary. The chat draws code and nothing else, so headings, bold, links and quotes become plain lines; lists stay, and code is kept exactly.
- **Its length:** cut at a line's end to the chat's 4,000 characters, with "(Cut to fit the chat.)", closing any code block it cut through.
- **Once:** the button then says it was posted. Trying again after a lost answer keeps the same id, so there's never a second message.
- **Who:** anyone who may chat, through the chat's own `chat:send`, so its checks, mentions and unread counts apply. Every room role may chat, viewers too.
- **Where:** `tools/ai/summary-to-chat.ts` (the message) and `post-summary.tsx`.
- **Tests:** `summary-to-chat.test.ts` (5/5), `apps/web/test/ai-summary-chat.e2e.mjs` (14/14, two people, the model stood in for).

### Screens tidied ✅ (2026-12-26)

- **The dashboard on a phone:** the table was wider than the screen, which hid who can see a room, when it was last used and its menu. They're now under the room's name.
- **When a tool can't load:** Automations, Flow, Databases, Kubernetes, the Lakehouse, Traces and Activity showed a line of red text and nothing to do about it. They now share `components/room/load-error.tsx`, with **Try again**.
- **Settings:** every section looks the same: what it's for, the way in on the right, a line between.
- **Code text** (room codes, `inline code`, placeholders) sat about a pixel above the middle of its line, from the font's own metrics. `app/fonts.ts` centres it, with lines as tall as before.
- **A missing sandbox image** names the right command: `pnpm sandbox:build:full` for the full one.

### Explain this data ✅

**What:** a button on a query's results and on a notebook's table. A model shown rows guesses at sums and averages and only sees a few of them, so DuckDB works out the numbers and the model explains them.

- **The numbers (`sandbox/image/summarize_data.py`, in the sandbox, inside the jail):** DuckDB works out each column's type from the text, and `SUMMARIZE` gives its range, mean, spread, quartiles, distinct values and empties. Plain SQL adds exact duplicates, outliers beyond 1.5 times the interquartile range, common values and strong correlations. Column names are quoted, so one can't become SQL.
- **Where from:** the rows a query returned, or a pandas table read from the notebook's HTML output, which drops the "..." row pandas leaves in the middle of a long one. Up to 5,000 rows.
- **The answer (mode `data`):** the prompt says the numbers are correct and not to work out its own, to say when they don't cover every row, that a correlation isn't a cause, and to give next steps in SQL or pandas. A few rows go with them, to show what the data looks like: the button says so. Secrets are taken out on the server, and the data can't close its section.
- **Checking it:** "The numbers it was given" sits under the answer, with DuckDB's version and each column's numbers. Questions after it keep the same numbers. The mode only appears once started from a table, and has no "Apply to file".
- **Who may:** `POST /api/rooms/:id/data/summary` needs `code.run`, the button also needs `room.chat`, and neither is for interview rooms.

**Rebuilding:** both sandbox images need it.

**Not included:** summarizing a whole table beyond the rows returned, which would need its own query for each kind of database.

**Tests:**
- `packages/contracts/src/data-summary.test.ts`, `apps/runner/src/data-summary.test.ts`, `apps/api/src/ai/prompts.test.ts`
- `apps/runner/test/data-summary.e2e.mjs` (21 checks with real DuckDB, the mean worked out in the test to compare: types from text, an outlier, duplicates, empties, a strong correlation, awkward names, a name trying to be SQL)
- `apps/web/test/explain-data.e2e.mjs` (19 checks, a real SQL result and a real pandas table from a real kernel, the model stood in for)
- Tried against the real `gemma4:e4b`: 62 rows, and the empties, outliers, duplicates and city counts it gave were DuckDB's
- `a11y.e2e.mjs` includes the numbers

### Traces ✅

**What:** "AI calls" in the Prompts tool. Every call to the AI from a room, from the AI panel, the Playground or code in the sandbox: who made it, its model, tokens in and out, time to the first word and in all, whether it worked, and what was said.

- **Kept:** in the `ai_traces` table (migration 0015, a new table only), for `AI_TRACES_DAYS` (14, and 0 keeps none). Text has secrets taken out and is cut to 16,000 characters. An image isn't kept, only that there was one, and what's embedded is only counted, as it can be a whole project. Inline completions aren't traced: they come many to the minute and there's nothing to read.
- **Who can read what:**
  - **Someone's conversation is theirs,** as it is in the panel. Anyone in the room sees that it happened and what it cost, but only they can read it, and for anyone else a failure's message is only "It failed", as it can quote what was sent.
  - **Code in the sandbox** isn't anyone's, so whoever can run code there can read its calls.
  - **This goes by where a call came from, not by having no person:** deleting an account empties the column, and that mustn't hand someone's conversation to the room. A test holds this, including against the room's owner.
- **Not in interview rooms:** an interview keeps its own record, and this shouldn't be another about a candidate.
- **Real tools:** with `AI_TRACES_OTLP_URL`, each call also goes out over OTLP/HTTP with OpenTelemetry's names for AI calls (`gen_ai.request.model`, `gen_ai.usage.input_tokens` and so on), which Jaeger, Langfuse and Phoenix read. Only models, tokens and times go, unless `AI_TRACES_OTLP_CONTENT=true`, as prompts then leave this server. It never holds up a call: failures are only logged.

**Tests:**
- `apps/api/src/ai/traces.test.ts`
- `apps/api/test/traces.e2e.mjs` (25 checks, its own API with a stand-in model and tracing tool: each kind of call, times and tokens, secrets, who can read what, someone who has left, spans without what was said)
- `apps/web/test/traces.e2e.mjs` (18 checks, the list stood in for)
- Tried against real Jaeger: a call's span arrived with its model and tokens, and without its prompt
- `a11y.e2e.mjs` includes the view with a call open

### The MCP tool ✅

**What:** a tool for people building or using MCP servers: add one, see the tools, resources and prompts it offers, and try them, without connecting it to an AI first.

- **The real tool:** the official MCP Inspector's command line (`sandbox/image/mcp-inspector/`, from a lockfile with no install scripts, 111 MB, in both images). `apps/runner/src/mcp.ts` runs it inside the jail like a Run, from `/workspace`.
- **Servers** are in `.mcp.json` at the room's root, the file other MCP tools read, so it's edited together, kept in git and usable elsewhere. A command is started for each call and keeps nothing between them. An address is a server that's already up, in a terminal say.
- **The tool (`tools/mcp/mcp-tool.tsx`):** a form from each tool's input schema (text, number, switch, choice, and JSON for the rest), its answer in words with all of it as JSON beneath, and resources and prompts likewise. "Try an example" adds a small server with no dependencies, written here, to try it on and start from.
- **Getting it right:**
  - **Values** go as JSON, so the text `123` stays text.
  - **Names** go as `--tool-name=x`, so one starting with a dash can't be taken for an option. A server's name can't start with one at all, and only six methods are allowed.
  - **A tool's failure is an answer:** the Inspector exits with a failure but still prints it, so what it printed is read first.
  - **Its complaint about a keychain**, which a sandbox doesn't have, is never given as the reason.
- **Who may:** `POST /api/rooms/:id/mcp` needs `code.run`, as it starts programs in the sandbox, and isn't for interview rooms. It waits for the edits the browser has seen, so a server added a moment ago is there.

**Rebuilding:** both sandbox images need it.

**Not included:** connecting a room's servers to the AI panel, and HTTP servers needing sign-in.

**Tests:**
- `packages/contracts/src/mcp.test.ts`, `apps/runner/src/mcp.test.ts`, `apps/web/components/room/tools/mcp/config.test.ts`
- `apps/runner/test/mcp.e2e.mjs` (21 checks, the real Inspector and a real server: types kept, awkward text whole, a tool's failure, a server that won't start or crashes, names that look like options, the room's folder and user with no server secrets)
- `apps/web/test/mcp.e2e.mjs` (25 checks in a browser, all the way to the sandbox, with nothing stood in for)
- `a11y.e2e.mjs` includes the tool

### Werk, n8n's open-source agent ✅

**What:** a panel beside the code where you give a task to [Werk](https://github.com/n8n-io/werk), the agent n8n released as open source (Apache-2.0) in December 2026. It works in the room's sandbox by itself: reads files, searches, edits, runs commands, checks its work, and answers. Everyone sees its edits in their editors as they happen.

- **The real thing:** its command line, 0.1.104, from its GitHub release, as it isn't on npm (`sandbox/image/werk/`: a lockfile checks it and its packages against their hashes, no install scripts, its licence beside it; in both images). The Postgres it keeps threads in is left out, as every run here is one that keeps nothing (`--ephemeral`): 56 MB instead of 100.
- **The room's AI:** it asks the AI gateway inside the sandbox, so there's no key in the room, and the organisation's AI policy, its budget, the room's limit and traces hold for it as for any code. Its telemetry is off, and it has no more network than the room.
- **Two ways to work** (`packages/contracts/src/werk.ts`):
  - **Look only**, the default, is Werk's `read-only` policy: it reads and searches, and an edit is refused, as is any command that does more than read.
  - **Make changes** is its `yolo` policy: no asking before each command, as the sandbox is what holds them in, like a terminal. The browser takes a History checkpoint first.
- **While it works** (`apps/runner/src/werk.ts`): its own events are read line by line into steps, what each did, commands' output and the files changed. One run at a time in a room, 40 steps and 20 minutes at most. Stop, or closing the panel, ends it and what it was running.
- **Follow-ups:** a run starts fresh, so it's told the last six tasks and answers. The conversation is kept while the page is open, for that person.
- **Who may:** `POST /api/rooms/:id/werk` needs `code.run` and `room.chat`; making changes also needs `files.edit` and `terminal.open`. Not in interview rooms.
- **Claude too:** agents send `tools`, which the gateway refused when the server's AI is Claude. Such requests (and ones with a JSON schema) now go to Claude's OpenAI-format address (`chatAddress` in `apps/api/src/ai/gateway.ts`). Checked with a stand-in, not yet with a real key.

**Found on the way, and fixed for every program in a sandbox:**
- **A folder a program made for itself alone** (`mkdir -m 755`) stopped the room's sync, and then its runs, once someone deleted a file in it. The room's own user now opens such folders up, and the agent tries again (`DocSync.ask`).
- **A folder removed in the sandbox** stayed in the room, empty. It goes now; one that was only emptied stays.

**Rebuilding:** both sandbox images need it.

**Not included:** Werk's bots, its browser and its connections to other services, and the room's `.mcp.json` servers (it asks for a grant for each of their tools).

**Tests:**
- `packages/contracts/src/werk.test.ts` (8), `apps/runner/src/werk.test.ts` (2), `apps/web/components/room/tools/werk/turns.test.ts` (7), `gateway.test.ts`, `sandbox/agent/src/workspace.test.ts`
- `apps/runner/test/werk.e2e.mjs` (21: the real Werk in the sandbox through the real gateway, with a stand-in model on Ollama's port, `werk-model.mjs`)
- `apps/web/test/werk.e2e.mjs` (18: two people, a change seen live in the other's editor)
- `apps/api/test/gateway.e2e.mjs` (33: a request with tools reaching Claude's address)
- `apps/runner/test/runner.e2e.mjs` (25: the two folder fixes)
- Not tried with a real model: none was running on this machine

### Your own agent in your rooms: n8n's Nod ✅

**What:** each person connects their own [Nod](https://github.com/n8n-io/nod), n8n's open-source personal agent (Apache-2.0), or another MCP client, to the rooms they're in. The guide is [nod.md](nod.md).

**Why this way round:** Nod is made for one person. Its server has no accounts, and its computer, memory and connections are its owner's, so one shared Nod inside CodeChatter would give everybody one person's. Nod connects to other services as an MCP client, so CodeChatter is an MCP server.

- **Tokens** (`apps/api/src/agents/agents.service.ts`, the `agent_tokens` table, **Settings → Agents**): one of three levels (look, edit, run), every room or chosen ones, 7 days to a year, up to 20 a person. Shown once, and only the SHA-256 is kept. Demo guests can't make any.
- **The address** (`mcp.controller.ts`, `mcp.ts`): `POST /api/mcp`. The protocol is written by hand, as the part needed is small and it saves a package: no session and no stream, so any API instance can answer.
- **Checked on every call:** the token and its date, a ban, the token's rooms, the person's role now, the organisation's rules, that it isn't an interview, and 120 requests a minute. Other websites' pages are refused by their `Origin`.
- **Files** (`apps/runner/src/room-files.ts`): read and changed in the live document, so nobody's typing is lost, people see it at once, and the sandbox needn't be running. Commands run in the jail, as Runs do, with the edits already there. A checkpoint is kept before the first change in ten minutes; if History can't keep one, nothing is changed.
- **Records:** connecting, removing and each change are in the audit log, with the file's path. A command's text isn't, as it can have a secret in it. Tokens are listed in the person's data export.

**Not included:** signing in through the browser (OAuth), which claude.ai's connectors need. No agents in interview rooms, on purpose.

**Tests:**
- `packages/contracts/src/agent-access.test.ts` (4), `apps/api/src/agents/mcp.test.ts` (6), `apps/runner/src/room-files.test.ts` (8)
- `apps/api/test/agents.e2e.mjs` (51: tokens, the protocol, files, a command, the chat, and everything refused) and `route-access.e2e.mjs`
- `apps/web/test/agents.e2e.mjs` (9), and `a11y.e2e.mjs` includes the page
- By hand, with a stand-in model: the real Nod 0.11.4 server connected with a token, was refused with a wrong one, and listed the rooms, wrote a file and ran a command. The official MCP Inspector listed the tools and called one. Nod's desktop app, and Nod with a real model, weren't tried.

### The REST API and `cc` ✅

**What:** a room from a person's own terminal, a script or CI (2026-12-26). The guide is [api.md](api.md).
- `cc` (`apps/web/public/cc.mjs`, one file with no packages, downloaded from the server itself) copies a room to a folder and keeps the two the same: `status`, `pull`, `push`, `watch`. It also runs commands and pipelines in the sandbox and posts in the chat.
- `/api/v1` (`apps/api/src/agents/public-api.controller.ts`) is what it uses, described at `/api/v1/openapi.json` from the schemas that check its requests.

**How:** the tokens, rights and limits are the agents' own. What both ways in share is `agent-door.ts`. The runner lists, reads and changes several files at once in the live document (`room-files.ts`), all of a change or none of it.
- Each side's files have a version, the SHA-256 of the text. `cc` keeps the version both last agreed on, so it can tell whose change is whose, and a change says what the file was. If somebody has typed in it since, the server refuses.
- People in a room choose its file names, so `cc` checks each before writing: nothing outside the folder, through a link, or in `.git`, where a hook would run. It sends a token only to the server it's for, whatever a folder's own settings say.

**Found on the way:** the production web image had no `public` folder, so the editor's Kubernetes schemas weren't there once deployed. Fixed in `infra/docker/app.Dockerfile`.

**A command's output as it prints** (2027-01-01): `cc run`, and `"live": true` for a script.
- **How:** the runner sends a line of JSON for each piece (`liveCommand` in `room-files.ts`), and the API passes them on. A program that prints faster than it's read waits, as in a terminal. Past 5,000,000 characters the rest isn't sent, but it still ends with its own exit code.
- **Stopping:** when whoever asked has gone, the command is told to end, and what it started with it. What ignores that is ended after five seconds. Commands without `live` run on, as before.
- **Found on the way:** now and then an answer came back empty. Node cancels the body of an answer that nothing refers to any more if nobody has begun to read it, and the API was writing its audit log first. `apps/api/src/common/held-body.ts` takes hold of it at once. The test cases' results and "When did it break?" use it as well.

**Files that aren't text** (2027-01-01): pictures, PDFs, fonts and the rest go both ways, over the API and with `cc`.
- **How:** `GET …/file` gives a binary file's bytes, and `PUT …/file` puts any file in the room from its bytes. The API keeps them in the object store, sealed as an upload is, and tells the runner which ones go where (`stored` in `RoomFilesInput`, which nobody outside can send). Whether a file is text is decided as for an upload (`asRoomText`), and `cc` has the same list of kinds that never are, which a test compares.
- **Safe to open:** they come back as a download with the same headers as in the app, so a page put in a room can't run on CodeChatter's address. What's at an address can change, so nothing may keep it.
- **`cc`** reads a file again only when its size or time has changed, as `watch` looks every three seconds. Outside a git repository it now leaves key stores out too (`.jks`, `.keystore`, `.p12`, `.pfx`).
- **Found on the way:** the sandbox drops the mark (BOM) some Windows programs put at a text file's start, so such a file seemed changed in the room for nothing. It's no longer part of a version, and `cc` keeps it in the person's own file.

**Tests:** `apps/api/test/public-api.e2e.mjs` 49/49 (the API, and the real `cc` against a real room), `public-api-files.e2e.mjs` 25/25 (files that aren't text, and a server that keeps none), `apps/web/test/cc.test.ts`, `held-body.test.ts` and `room-files.test.ts`. `agents.e2e.mjs` is still 51/51.

### Ask the codebase (RAG) ✅

**What:** a mode in the AI panel. A question is searched for in the room's files first, and the model answers from what's found, citing each place. A model can't hold a whole project, and answers from what it can't see are guesses.

- **Search (`sandbox/image/codebase_search.py`, in the sandbox, inside the jail):**
  - **Passages:** lizard finds whole functions where it knows the language, with overlapping windows of lines for the rest, and documents too.
  - **Index:** a DuckDB file in the room's home, so it outlives the sandbox. Only files whose hash changed are read again, and a removed file goes.
  - **By meaning:** an embedding for each passage, compared by cosine similarity. It's the room's model through the AI gateway, so the sandbox still has no network and no key.
  - **By words:** DuckDB's BM25 (`fts`, baked into the image, as sandboxes can't download it), with the words inside identifiers, so `parseConfig` is found by "parse config".
  - **Together:** reciprocal rank fusion, as the two kinds of score can't be compared.
- **Secrets:** `.env` and key files are never read, and neither are installed packages. gitleaks runs over changed files first, and lines it finds are replaced before anything is stored or sent. If it can't run, nothing is read. Secret-shaped text is taken out again in the sandbox, and once more on the server.
- **Embedding model:** `AI_EMBEDDING_MODEL`, or with Ollama, a pulled model with "embed" in its name (`nomic-embed-text` here). Those are left out of the Playground, as they can't answer a prompt. Without one, or if it fails, it searches by words and says so. Changing the model embeds everything again.
- **The answer:** the prompt says to answer only from the passages, to say when they don't answer it, and to cite `path:line`.
  - Citations open the file.
  - A file that isn't there, or a place it wasn't shown (`citationsNotShown`), is flagged under the answer.
  - "What it read" shows each passage, how it was found, and opens it.
- **Who may:** `POST /api/rooms/:id/ai/retrieve` needs both `code.run` and `room.chat`, and isn't for interview rooms. The mode isn't offered otherwise.
- **Also fixed:** the AI panel could drop a question when what it waited for finished before its "preparing" state had caught up.

**Rebuilding:** both sandbox images need it.

**Not included:** code-aware parsing beyond functions (classes as units, say), and re-ranking with a second model.

**Tests:**
- `packages/contracts/src/rag.test.ts`, `apps/runner/src/rag.test.ts`, `apps/api/src/ai/prompts.test.ts`, `gateway.test.ts`, `ai.config.test.ts`
- `apps/runner/test/rag.e2e.mjs` (23 checks with real embeddings: an identifier found first, a meaning found with no word in common, fresh secrets and `.env` appearing nowhere, only changed files read again, a removed file gone, no model, a wrong model and recovering, two searches in turn)
- `apps/web/test/ask-codebase.e2e.mjs` (27 checks, search and model stood in for)
- Tried from a browser through to `gemma4:e4b` and `nomic-embed-text`: the search took 2 seconds, the answer about a minute, and the planted key wasn't in what was sent
- `a11y.e2e.mjs` includes what it read

### Evals ✅

**What:** "Test it" in the Prompts tool. Say what a good answer looks like, and check it every time the prompt changes. The checking is done by **promptfoo**, the standard open-source tool for this, in the room's sandbox, through the AI gateway.

- **Test cases** (up to 30, in the `prompts` document, edited together): each fills in the prompt's variables, using the prompt's own value when a case hasn't one, and has up to 10 checks: contains, contains in any case, doesn't contain, is exactly, matches a pattern, is JSON, contains JSON, JavaScript, the AI agrees that (`llm-rubric`), answers within a time.
- **Results:** a score for each column (passed, average time, tokens), a pass or fail in words for each case on each column, and when one's opened, which check failed, why, and the answer that failed it.
- **What changed:** each run says how many are newly failing or fixed since the one before, marks those cells, and says whether the prompt was different. The last 6 runs are kept with the prompt they used.
- **The real tool:** "Copy the promptfoo config" gives the same config to save and run with `promptfoo eval` in a terminal, as `promptfoo` is on the PATH in every sandbox.
- **Runner (`apps/runner/src/evals.ts`, `POST /rooms/:id/evals`):** the config and results live in a folder of `/tmp` for the length of the run, so nothing lands in the room's files, and telemetry and update checks are off. One run at a time in a room, up to 30 minutes. It streams how many calls have gone through, counted at the gateway. Stop ends promptfoo and removes the folder. The parser keeps named fields only, as promptfoo repeats the whole prompt in every result.
- **API (`POST /api/rooms/:id/evals`):** needs both `code.run` and `room.chat`, and isn't for interview rooms.
- **The image:** promptfoo comes from a lockfile (`sandbox/image/promptfoo/`), so all its packages are checked against their hashes, with no install scripts. Leaving out its optional extras takes it from 734 MB and 617 packages to under 270 MB, and it peaks at about 200 MB of memory, within a room's limit. It went in both images.
- **Limits to know:** models here use temperature 0 and at most 1,024 tokens unless a column says otherwise (promptfoo's defaults). A large set of evals can use up the room's gateway limit (120 requests per 10 minutes), which the tool shows by counting calls first.

**Tests:**
- `packages/contracts/src/evals.test.ts`, `apps/runner/src/evals.test.ts` (parsing a report shaped from real output), `apps/web/components/room/tools/prompts/evals-model.test.ts`
- `apps/runner/test/evals.e2e.mjs` (19 checks, the real promptfoo and the real model: checks passing and failing, a value with quotes and newlines arriving whole, JavaScript, the AI judging, a second run refused, Stop leaving no folder and no process)
- `apps/web/test/evals.e2e.mjs` (35 checks, two people, promptfoo stood in for)
- Tried from a browser through to `gemma4:e4b`: 4 cases on 2 columns, 10 calls, 21 seconds
- `a11y.e2e.mjs` includes the view with its results

### AI gateway ✅

**What:** code in a room's sandbox calls the room's model as if it were OpenAI, so real SDKs and tools work (`pip install openai`, `OpenAI()`, nothing else). It's the way in for Evals and RAG too. The sandbox still has no network and holds no key.

- **The way out:** the sandbox's agent listens on `127.0.0.1:3129` (`sandbox/agent/src/gateway.ts`) and carries each connection over its stdio to the runner (`gw_open`, `gw_data`, `gw_closed`). The runner serves them with an HTTP server that never listens (`apps/runner/src/gateway.ts`), and passes `GET /v1/models`, `POST /v1/chat/completions` and `POST /v1/embeddings` to the API with a service token for that room. **The room comes from which sandbox's channel a call arrived on**, so nothing the code sends can change it.
- **In the sandbox:** `OPENAI_BASE_URL`, `OPENAI_API_BASE` and a placeholder `OPENAI_API_KEY` (SDKs won't start without one) are in every terminal and Run. The door isn't shown in the Ports panel and can't be reached through a preview, for the package relay too.
- **API (`apps/api/src/ai/gateway.controller.ts`, `gateway.ts`):**
  - Only a service token for the API gets in, and Caddy answers 404 for `/api/internal/*`.
  - **Models:** only those on offer (the Playground's list); `default` means the server's own.
  - **What goes on:** a fixed list of fields, so `store`, `service_tier` and the like don't. One answer per request, and limits on `max_tokens`.
  - **What comes back:** a provider's answer as it came. Its failures are cleaned so they can't carry the key, and a refused key is reported as the server's problem.
  - **Streams** pass through as they come. Usage is read from them for the room's count, and a usage-only chunk goes only to code that asked for it: plenty of code reads `chunk.choices[0]` without checking.
  - **Claude** doesn't speak this format, so it goes through a plain text adapter that refuses `tools` and images, rather than quietly dropping them. It hasn't been tried against the real service.
- **Who may:**
  - **The limit is the room's** (`AI_GATEWAY_RATE_LIMIT`, 120 requests per window; 0 turns the gateway off), as anyone's code in a room comes through here, and a loop should stop quickly. Tokens count towards the room's creator.
  - **Interview rooms:** refused unless the interviewer has allowed the AI, when each call is noted in the sitting's record. Without this, code could get round "AI off".
  - **Demo rooms and archived rooms:** refused.
  - A throwaway judge container has no agent, so hidden tests can't reach it.
- **In the Prompts tool:** "Use it from code" shows the current prompt as Python, JavaScript or curl, with its variables filled in and no key.

**Rebuilding:** both sandbox images need it (`pnpm sandbox:build`, `pnpm sandbox:build:full`). The container config went up, so rooms get the new agent on next use, and their files and home survive.

**Tests:**
- `sandbox/agent`, `apps/runner` and `packages/auth` unit tests, `apps/api/src/ai/gateway.test.ts` (20)
- `apps/api/test/gateway.e2e.mjs` (31 checks, its own API and a stand-in provider: who gets in, exactly what the provider is sent, the key never coming back, the rooms refused, a loop stopped)
- `apps/runner/test/gateway.e2e.mjs` (14 checks from inside a real sandbox with the real model). With `REAL_SDK=1`, 5 more: OpenAI's own Python library installed with pip, then listing models, answering, streaming and showing a refusal, with no settings of its own
- `runner.e2e`, `network.e2e` and `dev.e2e` pass with the new agent

**Not done:** it hasn't been run on the Kubernetes driver, as the cluster here doesn't have the images loaded (in `docs/pending.md`).

### Prompt Playground ✅

**What:** the Prompts tool. People write a prompt together, try it on several models and settings side by side, and see each answer's tokens and speed. It's what LangSmith's or OpenAI's playground does, kept in the room.

- **The prompt:** a system prompt, a conversation of user and assistant messages, and `{{variables}}` that get a field as soon as they're typed (the same way promptfoo writes them, ready for Evals). Everything's in the room's `prompts` document, so two people can type in the same field.
- **Columns (up to 4):** each with its own model, temperature, token limit and JSON switch. Each shows its answer with the time to the first word, the time in all, tokens in and out, and tokens a second, which leaves out the wait for the first word. JSON answers are checked.
- **Runs:** the last 12 of each prompt are kept with the prompt they used. One can be opened, and its prompt brought back with "Use this prompt". The table says which runs differ from the prompt as it is now. Someone who can't edit can still try it, but their run isn't kept.
- **Server (`POST /api/rooms/:id/ai/prompt`, `GET .../ai/models`):**
  - The prompt goes exactly as written, with nothing of ours. It needs `room.chat`, follows the interview rule for candidates, and each column counts against the person's AI limit.
  - **Only models on offer run**, as a paid provider's others would be on the owner's bill: `AI_MODEL`, those in `AI_PLAYGROUND_MODELS`, and with Ollama whatever's been pulled.
  - The model and settings reach the provider through `ModelRequest.tuning`. Every AI answer now reports its timing, and Ollama's report real token counts instead of an estimate.
- **Comparing fairly:** with Ollama, columns run one after another, as sharing one machine would make each look slow. A warning shows when a prompt is longer than the server's context setting, since a local model loses its start silently.
- **Not in interview rooms.** Closing the tool stops a run.

**Tests:**
- `packages/contracts/src/prompts.test.ts`, `apps/web/components/room/tools/prompts/model.test.ts`, `apps/api/src/ai/ai.config.test.ts`
- `apps/api/test/prompts.e2e.mjs` (29 checks, its own API and a stand-in model: exactly what the model is sent, models not on offer, the limit)
- `apps/web/test/prompts.e2e.mjs` (34 checks, two people)
- Tried against the real `gemma4:e4b`: two columns in 43 s, Ollama's own token counts, about 10 tokens a second
- `a11y.e2e.mjs` includes the tool with a prompt and its answers

### A model for each job ✅ (2026-11-20)

**What:** the server's AI can use a different model for each kind of work, instead of `AI_MODEL` for everything (the owner asked for "a good model for every job").
- **`AI_COMPLETE_MODEL`:** inline completions (ghost text). They want a small, quick model that fills in the middle, as someone is waiting at the keyboard.
- **`AI_TASK_MODEL`:** work nobody waits on. The AI gateway gives it to a request for the model `"task"`. Automations' AI steps (Information Extractor, Text Classifier, Sentiment, Summarize, and Ask the room's AI) ask for `"task"` unless their Model field names another, so they get the larger, better, slower model.
- **When unset:** each falls back to `AI_MODEL`, so nothing changes for a server that doesn't set them. Chat, the AI's review and the Playground keep `AI_MODEL`.
- **Here (Ollama in Docker, a 4 GB GPU, about 15 GB for Docker):**
  - `AI_MODEL=gemma4:e4b` for chat, about 7 tokens a second;
  - `AI_COMPLETE_MODEL=qwen2.5-coder:1.5b`, which fills in the middle;
  - `AI_TASK_MODEL=gemma4:12b`, about 2.5 tokens a second, and about 2 minutes to load the first time.
  - Larger mixture-of-experts models (gpt-oss:20b, qwen3-coder:30b) need Docker's memory raised to about 24 GB first.

**Where:** `apps/api/src/config/env.ts`, `ai/ai.config.ts` (`resolveAiSetup` adds `completeModel` and `taskModel`), `ai/providers.ts` (completions use `completeModel`), `ai/gateway.ts` (`"task"`), `.env.example`; `sandbox/image/automation/builtins.mjs` (the AI steps' default).

**Tests:** `ai.config.test.ts` and `gateway.test.ts` (69/69 with `complete.test.ts`: each model set or not, and `"task"` with and without a task model); `apps/runner/test/automation-ai-steps.e2e.mjs` on `gemma4:12b` (8/8).

### An organisation's own AI account ✅ (2026-12-26)

**What:** in Settings, AI account, an organisation's owners and admins choose which AI their rooms use: the server's, or their own provider (Anthropic, OpenAI, or any with OpenAI's API), model and key. Their code then goes to a provider they chose, on their bill. It works on a server with no AI of its own too.
- **Everything changes with it**, from the next question: the AI panel, suggestions, the Prompt Playground, interview reviews, and the gateway that code and automations call. The room says which model it has (`GET /api/ai/status?room=ID`, only for people in it). The AI policy, the month's tokens and each person's limits count as before. The Playground offers only the models it names.
- **The key** is sealed (`github/token-box.ts`, AES-256-GCM under a key from `BETTER_AUTH_SECRET`), opened only to call the provider, and never sent to a page, the audit log (`org.ai`) or a webhook: only its last four characters, for keys long enough. A saved key goes only where it was given for: another provider or address needs its key typed. If it can't be opened any more, the AI pauses and says to enter it again, and never falls back to the server's account.
- **Kept apart from the server's settings:** Anthropic's and OpenAI's SDKs read an address, a token and an organisation from the environment by themselves. For an organisation's account those are all set, and the custom headers they add are left out, so neither key can reach the other's provider (`ai/providers.ts`, `gateway.controller.ts`).
- **An address someone typed** is only called on the public internet, over https: every address its name has is checked, the connection goes to the one that was checked, and redirects aren't followed (`ai/internet-fetch.ts`, on the API Studio's guard). `AI_ORG_PRIVATE_HOSTS` names model servers inside the network that are allowed.
- **Test it** asks one short question with what's in the form, before anything is saved: 20 in ten minutes for each person.

**Where:** `packages/contracts/src/org-ai.ts`; the `org_ai` table (`packages/db/drizzle/0022_org_ai.sql`); `apps/api/src/ai/org-ai.{service,controller}.ts`, `AiService.forOrg` in `ai.service.ts`, `orgAiSetup` in `ai.config.ts`; `apps/web/components/settings/org-ai.tsx`.

**Tests:** `apps/api/test/org-ai.e2e.mjs` (22: its own API with two stand-in providers, and which one gets which key), `apps/web/test/org-ai.e2e.mjs` (17), and unit tests `org-ai.test.ts` (contracts), `org-ai-setup.test.ts` and `internet-fetch.test.ts` (API). Not tried with a real provider's account.

**Left:** a model for embeddings and one for work nobody waits on, for an organisation's account.

### Code analysis and the AI's project review ✅

**What:** an Analysis tool that runs real tools over the room's files, and a review by the AI that starts from what they found. A model can't take in a whole project and guesses at numbers, so tools measure and the model explains.

- **The tools**, in the sandbox image at pinned versions with checked downloads (a stage of `sandbox/image/Dockerfile`, Python's from `analysis-requirements.txt` with hashes):
  - scc: lines and languages
  - lizard: complexity of each function
  - gitleaks: secrets, with `--redact=100`, and a config of its own in `gitleaks.toml`
  - bandit: Python security, when there's Python
  - pyright, ruff and tsc: through the existing Check all files
- **Runner (`apps/runner/src/analysis.ts`):** they run inside the room's jail with no network and a time limit, one analysis at a time per room. The parsers keep named fields only, so a secret's value can't pass through, and bandit's password rules (which quote the value) get a fixed message. A tool that's missing, times out or fails says so in the report: it can't read as a clean project.
- **API:** `POST /api/rooms/:id/analysis`, needs `code.run`.
- **Tool (`tools/analysis/analysis-tool.tsx`):** tiles, then Secrets, Security, Errors and warnings, the most complex functions and Languages. Each place opens the file at that line. It stays for 30 minutes after closing, and isn't in interview rooms.
- **Project review (`packages/contracts/src/ai-analysis.ts`, mode `project`):**
  - **What's sent:** the tools' results as facts, what the file list shows (no tests, no README, no lockfile, no CI, generated files in the project), the tree, up to 12 key files (README, manifest, setup, entry points, then source) and outlines of the rest, cut to the model's context by the server.
  - **Secrets:** `.env` and key files are never read. Anything shaped like a secret is taken out in the browser and again on the server. Only the file and rule go, from gitleaks.
  - **Keeping the model honest:** it's told the facts are correct and which files it hasn't read. Paths in an answer open the file, and ones that aren't in the project are named underneath, so a made-up file is visible.
  - **Running:** the panel runs the tools first if there's no result under 10 minutes old. Without rights or a sandbox it goes on from the files alone and says so.
- **Also fixed:** `GET /api/rooms/:id/repo` answers 204 for a room that isn't linked to GitHub, instead of a 404 in the console of every room opened.

**Rebuilding:** both sandbox images need it (`pnpm sandbox:build`, `pnpm sandbox:build:full`). Rooms on an older image get a note saying so, not a clean report.

**Not included:** Opengrep, until its rules' licence is checked.

**Tests:**
- `apps/runner/src/analysis.test.ts` (parsers, from the tools' real output)
- `packages/contracts/src/ai-analysis.test.ts`
- `apps/api/src/ai/prompts.test.ts`: the project's sections, secrets the browser let through, a file trying to close its section, a small model's context
- `apps/runner/test/analysis.e2e.mjs` (22 checks, a fresh random secret appears nowhere in the report) and `apps/web/test/analysis.e2e.mjs` (24, a stand-in model, checking what it's sent)
- Tried against the real `gemma4:e4b`: about a minute, the right files and lines, no secret in the request or the answer, no invented file
- `a11y.e2e.mjs` includes the tool (99 checks)

### Deeper collaboration

- ✅ **Multiplayer debugger:** done for Python, C, C++, Go, Java, JavaScript and TypeScript (section 14 A, Debugger)
  - ✅ breakpoints everyone sees, stepping together, and a shared variables and call-stack view
  - ✅ Debug Adapter Protocol in the sandbox: debugpy for Python, gdb for C/C++, Delve for Go, js-debug for Node (JavaScript and TypeScript), java-debug for Java
- ⬜ **Suggestion mode:**
  - edits become proposals that the file's owner accepts or rejects, like "Suggesting" in Google Docs, but for code
  - built on Yjs, so proposals merge like any edit
- ⬜ **Room branches:**
  - fork the room's files into a branch and experiment without disturbing others
  - merge back through a 3-way merge view with conflict resolution
- ⬜ **Live authorship:**
  - lines tinted by who wrote them (a person, or the AI in its own typeface)
  - "who wrote this and when" on hover, taken from the Yjs history; no git needed
- ⬜ **Session recording and replay** for any room: scrub a timeline of edits, runs and chat, and share a moment by link.
- ⬜ **Smarter calls:** live captions, AI meeting notes with action items, and follow-the-speaker's cursor.

### Developer tools inside the room

- ⬜ **Test explorer:** live results for pytest, Vitest/Jest and JUnit, with coverage shown in the editor gutter for everyone.
- ⬜ **Profiler:** a CPU flame graph for any run (py-spy, `node --cpu-prof`), shown in the browser.
- ✅ **Database playground:** done as one-click databases, SQLite and DuckDB files (§14 D).
- ✅ **HTTP client:** done as the API studio (§13), which reaches the room's own servers too.
- ✅ **Package manager:** done in the Dependencies tool (under "Dependency alerts" above): npm, PyPI, crates.io, RubyGems, Packagist and Go.
- ✅ **Problems panel:** done in §14 A (Problems, and Check all files).
- ⬜ **Room secrets:** encrypted environment variables injected only into runs. They never appear in files, chat or history.
- ⬜ **Share a deploy preview:** publish the room's web app at a public link that stays up after the room closes.

### Advanced AI

- ✅ **Ask the codebase:** done in the AI panel (Step 13 in `docs/roadmap.md`): a search of the room's files by meaning and by words, answers that cite files and lines.
- ⬜ **AI team:** agents with roles (builder, reviewer, tester) work on one task and review each other; you approve the result.
- ✅ **Natural-language terminal:** done (§4, "A terminal command in your own words").
- ⬜ **Generate tests and docs** for a file or a selection, run them in the sandbox, and keep only the ones that pass.
- ⬜ **AI code review** of the room's changes before they become a GitHub pull request.

### Learning and events

- ⬜ **Classroom mode:**
  - teacher dashboard with every student's room live
  - assignments auto-graded by the judge
  - "broadcast my screen" to the class
- ⬜ **Contest and hackathon mode:** timed problems, a live leaderboard and judge-verified scores.

### Enterprise

- ✅ **Usage and the AI's budget** (2026-12-26): Settings, Usage, for an organisation's owners and admins.
  - Runs, tests, time running, AI requests and AI tokens over 7, 30 or 90 days (UTC): a chart by day (read with the pointer or the arrow keys), the days as a table and a CSV, and the rooms and people using the most. Calls from code and automations are nobody's in particular. Counts only, never what was run or asked.
  - **The budget:** AI tokens a month, set in Policies. The API refuses the AI in every room once it's spent (429), in the panel, suggestions, interview reviews and the gateway that code and automations use, until the next month. An answer under way finishes, so a month can end a little over.
  - **Warnings** (`apps/api/src/orgs/limit-alerts.ts`): owners and admins are told at 80%, and when it's gone and the AI has stopped: in the inbox, the email digest, the audit log and webhooks (`org.ai-budget`). Once each for a month and a budget, kept in Valkey, so many answers finishing together tell them once and a raised budget starts afresh. `apps/api/test/ai-budget.e2e.mjs` (10, with a stand-in model).
  - **Sandbox hours** (2026-12-26): how long each room's sandbox was up, in all, by day and by room, and in the CSV. The runner looks once a minute at which sandboxes run (Docker or Kubernetes, `apps/runner/src/sandbox-hours.ts`) and reports every five to `POST /api/internal/usage/sandboxes` (`apps/api/src/orgs/usage-reports.controller.ts`), which takes only the runner's own token. A report the API couldn't take is sent again under the same id, so it counts once; time a computer slept isn't counted. Kept in `usage_daily` as the kind "sandbox", which is nobody's: it never shows under a person.
  - **The limit on them** (2026-12-26): sandbox hours a month, set in Policies (`sandboxMonthlyHours`), for all the organisation's rooms together.
    - Before a sandbox that isn't up starts, on Docker or Kubernetes, the runner asks `GET /api/internal/usage/sandboxes/:room` (`askToStart` in `apps/runner/src/sandbox-hours.ts`, `sandboxRefusal` in `apps/api/src/orgs/org-policies.service.ts`). Past the limit it's refused, and Run, terminals, the dev server, databases, Restart and the preview's page say why.
    - What's up carries on until it's idle and may be restarted, so nobody loses work half way. An interview's sandbox always starts, as a candidate can't wait for next month; its hours still count. When the API can't be asked, the sandbox starts: it's a limit on costs, not a lock.
    - Warnings at 80% and when the hours are gone go the same way as the AI budget's, as `org.sandbox-hours`. Usage shows both limits as meters.
    - Hours are reported every five minutes, so a month can end a little over.
    - **Tests:** `apps/api/test/sandbox-hours.e2e.mjs` (19, a real sandbox stopped and refused), the pages in `apps/web/test/usage.e2e.mjs`, and unit tests. On Kubernetes the check is written and typechecked, but hasn't been run on a cluster.
  - **Where:** table `usage_daily` (migration 0020), one row per day, kind, room and person, added to as things happen (`apps/api/src/orgs/org-usage.service.ts`); `apps/web/components/settings/usage.tsx` and `day-columns.tsx`. It counts from the day it was added.
  - **Tests:** the budget and the sums in `apps/collab/test/policies.e2e.mjs` (30/30), a real Run and the pages in `apps/web/test/usage.e2e.mjs` (25/25), and unit tests.
- ✅ **Policies** (2026-12-26): Settings, Policies, for an organisation's owners and admins. Rules for all its rooms:
  - **Who may open them:** require two-factor sign-in, people from outside, public rooms. Interview candidates come in through their interview whatever these say.
  - **What they may use:** the AI (the panel, suggestions, code's and automations' calls to the model, interview reviews), and the internet (package installs, automations' services).
  - **Enforced on the server, in both places rights are decided:** the API (`RoomsService.roleIn`, which everything asks) and collab (`extensions/access.ts`), from one function, `policyRefusal` in `packages/contracts/src/org-policy.ts`. A stricter rule closes what's open: editors, terminals, chat, installs under way.
  - The page says who a rule would touch before it's saved, and an admin without two-factor can't require it. Each change is in the audit log and can go to a webhook (`org.policy`). Someone kept out is told which rule, with the way to turn two-factor on.
  - **Where:** `apps/api/src/orgs/`, table `org_policies` (migration 0019), `apps/web/components/settings/policies.tsx`.
  - **Tests:** `apps/collab/test/policies.e2e.mjs` 28/28 (with Usage's), `apps/web/test/policies.e2e.mjs` 14/14, and unit tests.
  - **Not covered:** an interviewer's pages outside the room (the list, scorecards) don't ask for two-factor, and what an API Studio request may reach isn't part of the internet rule.

- ✅ **Single sign-on** (2026-12-27): Settings, Single sign-on, for an organisation's owners. Guide: `docs/sso.md`; why it's built this way: `docs/adr/0014-single-sign-on.md`.
  - **Setting it up:** a domain proved by a TXT record, then an OpenID Connect provider (issuer, client ID, secret). The API reads the provider's own description, and says what's wrong with one it can't use. The secret is sealed, and only goes to the issuer it was given for.
  - **Signing in:** the sign-in page offers it to addresses at a proved domain; `/sign-in?sso=example.com` goes straight there. Someone new gets an account and becomes a member, with the role they were invited with. An account that exists is connected and its holder told by email; one with two-factor sign-in, or an instance admin's, that isn't a member's is connected from Preferences by someone signed in to it.
  - **Who's refused:** an address that isn't at exactly a proved domain, one the provider says isn't confirmed, a Google account the Workspace doesn't manage, and a second person with an address that's connected.
  - **Members sign in this way only:** passwords, Google, GitHub and signing up are refused for them, and what they had open another way ends. Owners and addresses elsewhere are exempt. It can't be turned on before someone has come in through the provider. It counts as two-factor for the policy.
  - **Ends on time:** `session.ends_at` isn't moved by use (12 hours to 30 days); a job ends overdue ones every 20 seconds, with what they had open. Agents' tokens stop 30 days after the last time through the provider.
  - **Where:** `packages/auth/src/sso.ts`, `packages/db/src/org-sso.ts` (tables `org_sso` and `org_sso_domains`, migration 0027), `packages/contracts/src/org-sso.ts`, `apps/api/src/sso/`, `apps/web/components/auth/sso-door.tsx`, `apps/web/components/settings/org-sso.tsx`. Settings: `SSO_PRIVATE_HOSTS`, `SSO_DNS_SERVER`.
  - **With it:** an organisation can have 10,000 members. The sign-in library stopped at 100, which a company would have reached at once.
  - **Accounts the server makes itself** (the demo's guests, the dev seed) go through `auth.api.makeAccount` (`packages/auth/src/make-account.ts`), an endpoint without an address. The check on new people that came with single sign-on runs only inside an endpoint, so for some hours the demo answered 500 and a fresh database couldn't be seeded. Tests: `make-account.test.ts`, `apps/api/test/demo.e2e.mjs` 13/13, and the seed run twice on an empty database.
  - **Tests:** `apps/api/test/sso.e2e.mjs` (61) and `apps/web/test/sso.e2e.mjs` (29), against a stand-in provider with real signed tokens and a DNS server (`apps/api/test/mock-idp.mjs`); unit tests beside the code. Checked by hand against a real Dex (2.44) in a container: its description, its sign-in page, a new member, the same account the second time, and an address elsewhere refused. Not tried with Okta, Entra ID or Google: that needs accounts there.
- ✅ **Leaving an organisation** (2026-12-27): out of its rooms too, at once. Before, someone taken out stayed in every room they'd joined, unless the organisation's policy kept outsiders out.
  - **What happens:** their places in its rooms end in the same transaction as their membership, and so do requests to join. Then what they have open there closes: the editor, terminals, calls and previews. An interview they're the candidate in goes on. Their own workspace and other organisations aren't touched.
  - **A room only they ran** goes to the owner who has been in the organisation longest: a workspace as its owner, an interview as its interviewer. They get one notification (`room.handed`), however many rooms it is.
  - **Coming back,** by an invitation or single sign-on, puts them back in the rooms they had, as what they were. Not in one an owner had taken them out of: `room_members.left_with_org` (migration 0028) tells the two apart.
  - **The audit log** has `org.member.remove`, `org.member.leave` and `room.handed`, and webhooks get them.
  - **Where:** `packages/auth/src/membership.ts` (every way in and out goes through it), `apps/api/src/orgs/leaving.service.ts`.
  - **Tests:** `apps/collab/test/leaving.e2e.mjs` (25: two open editors, one of which closes, the rooms handed over, coming back, the last owner).
- ✅ **The company directory, SCIM** (2026-12-27): Settings, Single sign-on, for an organisation's owners. Guide: `docs/scim.md`; why it's built this way: `docs/adr/0015-company-directory.md`.
  - **Connecting it:** an address and a token to paste into the provider, once a domain is proved. The token is shown once and kept as a hash. Replacing it stops the old one at once.
  - **Adding someone** makes them a member, with an account if they have none and the role they were invited with if they were. An account that exists keeps its name and password, and its holder is told by email. Refused: an address outside the proved domains, and an account with two-factor sign-in or an instance admin's until its person has joined by themselves.
  - **Taking someone out** ends their membership, their rooms there and every sign-in, in one go. The account stays theirs. The last owner can't be taken out. Single sign-on doesn't let them back in until the directory or an invitation does, and then they have the rooms they had.
  - **Groups:** one can be chosen for the admins. Whoever is in it is one, and the others the directory looks after are members. Owners are left alone.
  - **What the owner sees:** how many it looks after, when it was last heard from, and the last thing that was refused, until it works. Changes are in the audit log (`org.scim`, `org.scim.add`, `org.scim.remove`, `org.scim.role`), in the organisation's export and in "Download my data".
  - **Found while testing:** changes sent at the same time deadlocked in Postgres, and a large import could have taken every database connection the API has. One organisation's changes now run one at a time, and past 100 waiting the directory is told to come back.
  - **Where:** `packages/auth/src/scim.ts` and `scim-body.ts`, `apps/api/src/scim/`, `packages/contracts/src/org-scim.ts`, `apps/web/components/settings/org-directory.tsx`, tables `org_scim` and `scim_*` (migration 0029). Package: `@better-auth/scim`.
  - **Tests:** `apps/api/test/scim.e2e.mjs` (63, with requests written as Okta and Entra ID write them) and the directory's part of `apps/web/test/sso.e2e.mjs` (39 in all). Not tried with a real Okta or Entra ID, which need accounts there.
- ✅ **Joining with an address at the company's domain** (2026-12-27): a switch on each proved domain (Settings, Single sign-on), off until an owner turns it on. Guide: `docs/sso.md`.
  - **What people see:** "Join Acme" on their Rooms page, if their confirmed address is at exactly that domain. They come in as members, or as what a waiting invitation says.
  - **Why there's a second email:** an address confirmed long ago may have been given to someone else since, and the account would still have it. So a link goes to the address now, and works once, for an hour, for the account that asked. An account under an hour old skips it.
  - **Who isn't offered it:** anyone who left or was removed (`org_left`, migration 0030, written by `afterLeaving`), anyone the directory took out, and everyone while single sign-on is required. Asking anyway gets the same answer as for an organisation that isn't there. All of it is asked again, with the organisation held, when the link is opened.
  - **A domain that moves** to another organisation is closed until its new owner opens it.
  - **The audit log** has `org.member.join` with the domain, and the export says which domains are open.
  - **Found while testing, an older bug:** two first requests at once, for an account with no personal workspace yet, could answer 500, which showed as "This page stopped working". `ensurePersonalOrg` now uses the one that was made first.
  - **Where:** `apps/api/src/orgs/join-by-domain.{service,controller}.ts`, `packages/contracts/src/join-by-domain.ts`, `packages/auth/src/{membership,personal-org}.ts`, `apps/web/components/app/join-your-organisation.tsx`, `apps/web/components/settings/members/join-from-email.tsx`, `apps/web/app/(auth)/join-organisation`.
  - **Tests:** `apps/api/test/join-by-domain.e2e.mjs` (32) and its part of `apps/web/test/sso.e2e.mjs` (52 in all: the switch, a phone, the dark theme, the emailed link).
- ⬜ **SAML,** if a customer has nothing else.
- ⬜ **Plans and billing:** Stripe in test mode, with quotas per plan.
- ✅ **Your data** (2026-12-26): Settings, Account.
  - **Download my data:** one JSON file of what the database keeps about you: profile, ways to sign in, devices, settings, organisations, rooms, messages, notifications, activity, what you asked the AI, and your own answers in interviews. Passwords, tokens and codes are left out, and so is what interviewers wrote. A room's files download from the room.
  - **Delete my account:** shows what goes first. It stops while a room or an organisation with other people in it would have no owner, and for an instance admin. Then it takes your workspace, the rooms and organisations only you were in (files, databases and sandboxes too) and your private notes, signs every device out and closes what they have open. A room in your workspace that someone else also owns moves to theirs. Messages stay in shared rooms without your name, an organisation keeps its interviews, and its log keeps what happened without your address or browser.
  - **Confirming:** your email typed out and your password, or a sign-in from the last ten minutes for accounts without one. Five tries in 15 minutes. An email says it's done, and organisations get `account.delete` in the audit log and webhooks.
  - **Where:** `packages/contracts/src/account-data.ts` (what goes, what's in the way), `apps/api/src/me/account-data.service.ts` (one transaction, with the rows locked), `apps/web/components/settings/account/your-data.tsx`.
  - **Tests:** `apps/api/test/account-data.e2e.mjs` 26/26, `apps/web/test/account-data.e2e.mjs` 10/10, and unit tests.
  - **Not covered:** backups keep a deleted account until they expire, and names inside documents (comments, a page's history) stay.
- 🟡 **Retention:** how long things are kept.
  - ✅ **Chat and the audit log** (2026-12-26): Settings, Policies, from 30 days to 7 years, or kept, which is the default. The page says what goes before it's saved.
    - A job looks every hour and cleans each organisation once a day, in batches, whichever API server gets there first. It leaves the first day after the policies are saved alone, so a mistake can be taken back. What it deleted goes in the audit log, as numbers.
    - Interviews' chat is included, so an old interview's replay loses it; its report and scorecards stay. Backups keep what they had until they expire.
    - **Where:** `apps/api/src/orgs/retention.service.ts`, `chatDays` and `auditDays` in `packages/contracts/src/org-policy.ts`.
    - **Tests:** `apps/api/test/retention.e2e.mjs` 9/9 on the real database, `apps/web/test/policies.e2e.mjs` 15/15, and unit tests.
  - ✅ **Rooms nobody uses** (2026-12-27): Settings, Policies, Unused rooms: 90 days to 2 years, or kept, which is the default. The page says how many rooms have been unused that long.
    - **What's use:** `rooms.last_opened_at`, written when someone's browser joins the room, every hour while it's open, and when an agent, the REST API or `cc` works in it, at most once an hour. The last chat message and the last edit of its files count too. Rooms from before this start counting from the day of the migration (0023).
    - **Never without a warning:** the room's owners are told 14 days before (`room.unused`, in the inbox and the digest), or the organisation's owners and admins when it has none. A warning counts only if it's newer than the last use and than the policies' last change, so saving the policies again starts the 14 days again. If telling fails, the room isn't marked as warned.
    - **Never by accident:** the delete statement asks all of it again, so a room opened that second stays. Interviews and rooms with automations are never deleted. At most 200 a day for an organisation. Each is in the audit log by name.
    - **Where:** `apps/api/src/orgs/unused-rooms.service.ts` and `unused-rooms.ts` (the conditions), called by `retention.service.ts`; `unusedRoomDays` in `packages/contracts/src/org-policy.ts`.
    - **Tests:** `apps/api/test/retention.e2e.mjs` 20/20 on the real database, `apps/api/test/room-use.e2e.mjs` 6/6 (opening a room on the running app is recorded), `apps/web/test/policies.e2e.mjs` 16/16, and unit tests.
- ✅ **An organisation's export** (2026-12-27): Settings, Export, for an organisation's owners only. One zip: `organisation.json` (members, policies, the AI account's provider and model, webhooks, usage by month), `audit-log.csv`, a folder for each room, and `README.txt` with what was left out and why.
  - **What was made in a room, as files that open anywhere:** `pages/` and `notes.md` (Markdown, nested as they are, with the comments beside a page under its text), `whiteboards/` and `designs/` (SVG), `diagrams/` (draw.io's own files), `tasks.csv` (with the TODO comments the board shows), and `comments.json`, `tours.json`, `api-requests.json` and `prompts.json`, with the file and line each is about now. Not private notes, anything in a bin, or a secret variable's value.
    - **Collab makes them,** as it's the one that has the live documents: `GET /internal/rooms/ROOM/take-out`, one JSON line for each file, with a service token that opens that room's and nothing else, and 404 for anyone who came through the edge. It reads what's saved, a document at a time, and opens none for editing. The last line says it's the end, so half an answer can't pass for whole.
    - **The API** asks for it after the room's files, checks again every 50 pieces that the owner may still open the room, and gives up on it after five rooms in a row, apart from the files' five. With collab away the files and chat still come, and the zip says what's missing.
    - **The drawing code moved** from the web app to `packages/workspace-model/src/canvas`, and the pages' tree and Markdown to `src/docs`, so a drawing in the zip is made by the code that draws it on screen. The colours come from a table of the light theme's (`canvas/still.ts`), which a test holds to `globals.css`. Pen strokes are plain lines there: the brush's shape needs a library that only the web app has.
  - **No way round a private room:** each room is asked about through `RoomsService.require`, and again before each page of its files. One the owner couldn't open has only its name, code, kind and dates. Someone who stops being an owner while it runs is cut off.
  - **Never in it:** keys, webhooks' secrets and their addresses past the server's name (for Slack and Discord that's the key), connections, variables and invite links. From interviews, only what `InterviewsService.forRoom` shows that person, less hidden tests, right answers, the integrity record and the AI's review. Fields are named one by one, so a new one stays out until it's added.
  - **Any size:** the zip is written as it downloads, a page of files at a time, with ZIP64 past 4 GB or 65,535 files. The browser saves it itself, and the page follows its progress, kept in Valkey. The work stops when the browser goes, and half a zip doesn't open, so it can't pass for whole.
  - **No sandbox is started:** the runner reads the room's live document (`export` in `room-files.ts`). A session made only for that goes after half a minute, and one that was there isn't kept awake.
  - **One room that fails doesn't stop it:** it's noted in the room's `room.json`, in `README.txt` and on the page. After five rooms in a row whose files can't be read, the rest come without files rather than each waiting its minute.
  - Names are made safe for Windows, macOS and Linux, and two that would become the same get a number. Five an hour for each person. `org.export` in the audit log and webhooks.
  - **Where:** `apps/api/src/orgs/org-export.*.ts`, `zip-writer.ts` and `zip-paths.ts`; `apps/api/src/collab/collab.client.ts`; `apps/collab/src/extensions/take-out.ts`; `packages/workspace-model/src/take-out.ts`; `packages/contracts/src/org-export.ts`; `apps/web/components/settings/org-export.tsx`.
  - **Tests:** `apps/api/test/org-export.e2e.mjs` 44/44 (the zip read back with the web app's own reader; every kind of document written through collab, and an API whose runner or collab is away), `apps/web/test/org-export.e2e.mjs` 21/21, and unit tests. An archive of 4.6 GB and 66,148 files was read back once by hand with Windows' own tar and .NET.
  - **Not covered:** history and AI traces aren't in it, a download that's cut short starts again from the beginning, and reading files on the Kubernetes driver is the same code but hasn't been run there.
- ✅ **"Why is this code here?"** (2026-12-27): in the editor's menu and the command palette, on the selected lines or the cursor's. Their story, oldest first: who wrote which part and when, what was said in chat around then, whether an AI wrote it, the comments on the lines, the next commit to GitHub, and the file beside how it was before. As `git blame` does, but for each character, on edits nobody has to commit, and with the conversation around them.
  - **Who wrote what** is exact. Every character of a file has an id for good (a Yjs client and a number), and `doc_updates` keeps the edit that made it. The browser names the characters (`writtenRanges`) and asks collab over the files document's connection, as History does for a checkpoint. Collab keeps an index of who made what in memory while the document is open (`Authorship`), joins a run of typing into one entry, and reads only new edits after that: 0.4 s the first time in E2ETST's long history, then about 10 ms.
  - **Collab's second copy of recent edits** (`:store`, in case the first was lost) has no name on it, so it's used only for characters no other edit has. What a program in the sandbox wrote, and what was in the room from the start, are said to be that; a room made from GitHub links to the file's history there.
  - **What an AI wrote** is noted when someone accepts its change: the browser tells collab which characters it was (`ai_edits`, migration 0024). It counts only for whoever wrote them, so nobody can mark someone else's code. Changes accepted before this, completions taken with Tab, and Werk's and other agents' edits (made in the sandbox) aren't marked.
  - **The chat:** messages that name the file or a name in the code, up to a week before, then the ones closest in time; each told once, deleted ones never. **See the file before this** opens the last checkpoint before the edit, which can have been up to ten minutes earlier.
  - **Ask the AI to explain** sends the selected lines and the story to the room's assistant, asked to say what the history shows and what it's guessing.
  - **Who may ask:** anyone who can see the room. In an interview's room, only its interviewers: their own edits and talk are in there, and once it's over the candidate looks on like any viewer.
  - **Limits:** 200 lines, 20 moments (the first and the latest), one question at a time from a browser.
  - **Where:** `apps/collab/src/extensions/authorship.ts` and `line-story.ts`; `packages/contracts/src/line-story.ts`; `packages/workspace-model/src/authorship.ts`; `apps/web/components/room/line-story/`.
  - **Tests:** `apps/collab/test/line-story.e2e.mjs` 27/27 (real edits and database, after everyone has left, an interview during and after), `apps/web/test/line-story.e2e.mjs` 21/21 (two people, an AI's change with the model stood in for, light, dark, a phone, axe), and unit tests in collab, workspace-model and web.
- ✅ **"When did it break?"** (2026-12-27): in History. A command that fails now is tried on the room's earlier versions until the edit that broke it is found: whose, when, the lines it changed, and what the command printed. As `git bisect` does, but on the live edits, so nobody needs to have committed anything.
  - **Versions** come from `doc_updates`, where every edit is kept: one person's edits up to a pause of ten seconds, or two minutes of typing without one. The API reads them (it has the database), the runner rebuilds the files (it has Yjs).
  - **The search** looks back from now, twice as far each time, for a version that works, as the oldest is often from before the project could run; then it halves what's between. Both sides of the answer run a second time: a test that passes only sometimes blames nobody. It says when versions in between couldn't be tried.
  - **Where they run:** one throwaway container for the search (`JudgeBox`), with no network. The packages installed now (`node_modules`, `.venv`, `venv`, `vendor`) are copied in from the room's volume, mounted read-only. Between versions the rest is cleared and leftover processes end. The room's files and sandbox aren't touched, and closing the dialog removes the container.
  - **Limits:** a minute for each version, 15 for the search, 24 MB of edits, one search at a time in a room. Whoever may run code may ask, except an interview's candidate.
  - **Where:** `apps/runner/src/when-broke.ts`, `when-broke-box.ts` and `when-broke-search.ts`; `apps/api/src/history/when-broke.controller.ts`; `packages/contracts/src/when-broke.ts`; `apps/web/components/room/history/when-broke-dialog.tsx`.
  - ✅ **In one click from what failed** (2027-01-01): the button is beside a failed Run's output and beside each failed test, and the search starts at once.
    - The file is tried as Run has it now (the room's `room.json`, the file's `#!` line, the settings in `.env`), or the test as Run tests has it: compiled first, its input, its own time limit, and what it prints compared the same way. A version from before the file was made says nothing either way.
    - Everyone in a room shares Run, so a search goes on, and its answer stays, when somebody else runs something meanwhile.
    - **Not offered** to an interview's candidate (the history has the interviewer's edits), for a compile error in Run tests or for a Run that was stopped. Nothing is typed into a file that's run, and the dialog says so.
    - **On the way, three mistakes in Run tests** (`apps/runner/src/judge.ts`). An input over 128 KB made every test fail with "argument list too long", though 256 KB is allowed: it now travels in parts. A right answer over 64 KB was called wrong, as only the part that's shown was compared. And a right answer in Hindi, or anything else beyond plain English letters, could be called wrong when a character arrived in two halves.
    - Also, on a phone, Run tests was cut off at the edge, and the button that deletes a test was smaller than a finger needs.
    - **Where:** `trialOf` and `outcomeOfTest` in `when-broke-box.ts`; `when-broke-button.tsx`, used in `run-output.tsx` and `tests-panel.tsx`.
  - **Tests:** `apps/runner/test/when-broke.e2e.mjs` 17/17 (real packages, nothing left between versions, a file and its tests, the container gone when whoever asked leaves), `apps/web/test/when-broke.e2e.mjs` 23/23 (two people, putting the file back, a phone, axe), `apps/web/test/when-broke-click.e2e.mjs` 18/18 (from a Run and from a test), and unit tests. For Run tests: `judge.e2e.mjs` 11/11, `judge-isolated.e2e.mjs` 9/9, `judge.test.ts`.
  - **Not covered:** the Kubernetes driver (it says so), a version that needs other packages than today's, and commands that need the internet or the room's databases.
- ⬜ **Plugin SDK:** third-party panels and commands in sandboxed iframes, through a documented message API.

### Reach

- ⬜ **Languages:** Hindi and English interface (i18n from the start of each new screen).
- 🟡 **Installable app (PWA):** it installs from the browser ✅ (2026-12-26, `apps/web/app/manifest.ts`), with shortcuts to your rooms, interviews and public rooms. Offline editing that syncs when you reconnect (y-indexeddb) ⬜.
- ⬜ **Mobile layout** for reviewing, chatting and following along.
- ⬜ **Embeddable read-only rooms** for blogs, docs and portfolios.

## 12. New ideas: pick what comes first

None of these is in a phase above yet. ★ marks my recommendations.

### Run and code without limits

1. ★ **In-browser runner (WebAssembly):**
   - Python (Pyodide) and JavaScript run instantly in the browser, with no server
   - works offline and on free hosting, so the demo site can run code
2. ★ **Competitive-programming helper:**
   - paste a Codeforces or LeetCode link to import the samples
   - run against every test and see ✓/✗ diffs; a custom-input box
3. **Run configurations:** saved arguments, stdin files and environment per file (like `launch.json`).
4. **Resource monitor:** live CPU and memory of the sandbox in the status bar, and a process list with Kill.
5. **Ports panel:** every server running in the sandbox, with open preview, copy link and public/private (like Codespaces).
6. **Service add-ons:** one-click Postgres, Redis or MongoDB next to the room's sandbox.
7. **More languages:** Go, Rust, Kotlin, Ruby, PHP and C# in a "full" sandbox image.
8. **Saved environments:** keep installed packages as a reusable snapshot, so the next start is instant.

### AI that teaches and interviews

9. ★ **AI mock interviewer:**
   - asks a DSA or system-design question and watches you code
   - gives hints when you're stuck and scores you at the end
10. **AI tutor mode:** hints and questions instead of answers, for learning.
11. **Complexity analyzer:** Big-O estimate for your solution, with a suggestion to make it faster.
12. **Screenshot to code:** paste an error screenshot or a UI mockup; the AI explains it or builds it.
13. **Voice coding:** say what you want ("add a loop over users") and approve the edit.
14. **Explain-on-hover:** plain-language explanation of any line, for beginners.
15. **AI commit messages** and pull-request descriptions.
16. **Architecture map:** an auto-generated diagram of files, modules and dependencies.

### Working together

17. ★ **Code tours:** a guided walkthrough (file, line, note, next) that anyone can play step by step.
18. **Line reactions:** quick 👍 ❓ 🔥 on a line; lighter than a comment, and they fade.
19. **Laser pointer:** in Present mode, the presenter's pointer and highlight are shown to everyone.
20. **Mob programming timer:** driver/navigator roles that rotate on a timer and hand over edit rights.
21. **Task board:** a Kanban board per room. TODO/FIXME comments become cards automatically.
22. **Chat power-ups:** threads, polls, voice notes (transcribed), and "turn this message into a task".
23. **Status:** "In a call", "Focusing" and "Away" (auto-detected), shown on avatars.

### Show your work (great for students and job hunting)

24. ★ **Public profile and portfolio:** your public rooms, languages, a contribution heatmap, and a shareable link.
25. ★ **Replay to GIF/MP4:** export a typing replay of a session as a video for LinkedIn and a README.
26. **Beautiful code images** (Carbon-style), shared to LinkedIn or X in one click.
27. **Template gallery:** community templates (Next.js, FastAPI, Spring Boot, DSA sets) with ratings.
28. **Streaks and badges:** daily practice streaks, solved-problem counts, achievements.

### Editor power-ups

29. **Vim and Emacs keybindings,** plus a zen mode.
30. ✅ **Markdown preview** with Mermaid diagrams and math (KaTeX).
31. **Viewers:** images, PDF, and CSV as a sortable table.
32. **Format on save** (Prettier, black, clang-format) with shared settings (`.editorconfig`).
33. **Team snippets:** a shared snippet library with tab-triggers.
34. **Minimap presence:** coloured marks on the scrollbar showing where everyone is in the file.

### Beyond the browser

35. ★ **VS Code extension:** join a CodeChatter room from VS Code, with live editing, chat and run.
36. **Browser extension:** an "Open in CodeChatter" button on GitHub repositories and LeetCode problems.

### Added from your feedback

37. ★ **Code and algorithm visualizer:**
    - step through a program and watch variables, the call stack, arrays, linked lists, trees and graphs change as it runs, like Python Tutor but live and shared with the room
    - the AI narrates each step ("i moves right because 7 > 5")
    - Python first (a tracer in the sandbox), then JavaScript, Java and C++
38. ★ **Every programming language:**
    - 40+ languages through **language packs**: toolchains in a shared read-only volume that every sandbox mounts
    - the base image stays small, a new language needs no rebuild, and more packs can be added at any time
    - syntax highlighting for 80+ languages comes from Monaco
39. **More interface languages:** Hindi and English first, then Spanish, Portuguese, French, German, Japanese, Chinese and Arabic (right-to-left).

### Your picks, and where they go

You chose 21 of the 39: 18 from the list (11 of the 12 ★), the visualizer (#37), all programming languages (#38), and more interface languages (#39). Each is scheduled next to the phase it depends on:

| When | Features |
|---|---|
| **With Phase 2** (they use the sandbox) | #4 resource monitor, #5 ports panel, #2 competitive-programming helper, #7 and #38 every language via language packs, #6 service add-ons |
| **With Phase 3** (recruiter kit) | #1 in-browser runner (so the free demo site can run code), #24 public profile and portfolio |
| **With Phase 4** (AI) | #37 visualizer, #9 AI mock interviewer, #10 AI tutor mode, #11 complexity analyzer, #12 screenshot to code |
| **With Phase 5** (collaboration tools) | #17 code tours, #21 task board from TODOs |
| **With Phase 6** (pro editing) | #30 Markdown and math preview, #29 Vim keys and zen mode |
| **With Phase 9** (platform) | #35 VS Code extension (it uses the public API) |
| **Throughout** | #39 interface languages: every new screen is written translation-ready |

The rest of this list stays available for later.

## 13. Workspace suite: Notion, Obsidian, Postman, Figma and Slack, built in 🟡

Everything a team uses around its code, inside the same rooms, with the same live collaboration (Yjs), permissions, search and AI. Each part is built here, not embedded. Every part links to the others: mention a doc in chat, embed an API request in a doc, attach a design frame to a task.

### Docs (like Notion)

The **Docs** tool is in the room's activity bar. Browser tests: `apps/web/test/docs.e2e.mjs` (10/10, two people; it removes the page it made) and `docs-blocks.e2e.mjs` (17/17, toggles and moving blocks).

- 🟡 **Block editor on Yjs** (Tiptap), edited together live with name-flagged carets:
  - ✅ headings, lists, to-dos, callouts, quotes, dividers, code blocks, tables, links, and a `/` command menu
  - ✅ **Toggles** (checked 2026-11-20):
    - a summary line with blocks inside it, from the `/` menu ("Toggle") or by typing `> ` at the start of an empty line, as Notion does (a quote is still in the `/` menu);
    - open or closed is each person's own: kept in the browser by page and toggle id, never in the shared page; a pasted copy gets a new id;
    - Enter at the end of the summary goes inside, and Backspace in an empty summary turns it back into a paragraph, keeping what was inside;
    - the arrow is a real button with `aria-expanded`;
    - Markdown export writes `<details><summary>`, and pasted `<details>` HTML becomes toggles.
  - ✅ **Moving blocks**:
    - a six-dot handle at the left of the block under the pointer or the cursor;
    - dragging it moves the block (a toggle or list item with what's inside), with a line where it will land;
    - Alt+Shift+Up and Down move the block with the cursor past whole blocks;
    - a move is one undo step and one change for everyone;
    - each block has a shared id and a move token, so two people moving the same block at once end with one copy, the later move's;
    - written here (`extensions/block-handle.ts`, `block-move.ts`), with no drag-handle package.
    - **Left:** someone typing in a block while another person moves it can lose what they typed.
  - Tests:
    - `extensions/toggle.test.ts`, `block-move.test.ts` and `markdown.test.ts` (26/26, with tsx);
    - `docs-blocks.e2e.mjs` (17/17): two people, each one's own open state kept after a reload, the arrow from the keyboard, a drag reaching the other person, Alt+Shift+Up, one Undo per move, `> `, Backspace, pasted `<details>`, the Markdown export, and axe.
  - Checked: the diff read, the tests run, the toggle and the handle looked at in light and dark, and `a11y.e2e.mjs` run.
  - Found on the way: `docs.e2e.mjs` left a page in E2ETST on each run. It now removes it, and the six left over were removed.
  - ✅ **Diagrams, formulas, pictures and code that runs** (2026-12-28), live for everyone on the page:
    - **In the page:** a diagram or a formula on its own is a code block with the language `mermaid` or `math`, so history and older pages keep working. `inlineMath` (a formula in a line) and `roomImage` are new nodes. "$5 and 10$" stays money.
    - **Pictures** are always files of the room: one from a device goes to `docs/images/` through the blobs API, and the same picture twice is one file. A picture pasted from a website becomes a link, so nobody's browser contacts that site.
    - **Run** sends the page's and the block's ids only. The runner reads the code from the shared page itself (`apps/runner/src/page-blocks.ts`), so nobody can run code the others can't see. It puts it in the sandbox's `/tmp` and uses the room's one shared run.
    - **Output** shows under the block for everyone, and is never kept in the page, its history or an export.
    - **Markdown** out and in again, with all of these; an organisation's export links the pictures to the room's files.
    - On a phone the list of pages starts closed and goes once a page is picked: before, it left the page about 100 px.
    - Fixed on the way: lines that came without an Enter key press (as phone keyboards can send them) were on the screen but not in the shared page; Ctrl+A in code took the whole page.
    - **Known:** a tab that has been open since before this version drops pictures and formulas in a line from a page it has open, because it doesn't know those blocks: people should reload after the upgrade. A block's run doesn't start automations that listen for a run. A picture copied in one browser and pasted in another shows as missing.
    - **Pictures pasted into another room come along** (2026-12-29). A page names a picture by its room's file, which means nothing in another room, so the browser remembers for a day which room each copied picture is from (the last 60, in its own storage: never in what's copied, as a room's code can be enough to ask to join). The paste reads it from there as the person who's pasting, so nobody gets a picture they couldn't see, and puts it in this room as a file of its own. One this room has already isn't copied twice, and one Undo takes the whole paste back.
    - Where: `copied-pictures.ts`, `insert-pictures.ts` and `pictures.ts` in `tools/docs`. Tests: `copied-pictures.test.ts` and `insert-pictures.test.ts` (8), `apps/web/test/docs-live-blocks.e2e.mjs` (76: two rooms, and someone who can't see the first).
    - Where: `apps/web/components/room/tools/docs` (`block-views.tsx` first), `packages/workspace-model/src/docs`.
    - Tests: `apps/web/test/docs-live-blocks.e2e.mjs` 68/68 (two people, axe on its screens); `page-blocks.test.ts`, `markdown-parts.test.ts`, `import-markdown.test.ts`, `run-blocks.test.ts`. `docs` 10/10, `docs-blocks` 17/17, `mermaid` 13/13, `markdown-mermaid` 30/30, `a11y` 208/208 and the runner's suite 28/28 still pass.
  - ✅ **Formulas are drawn** (KaTeX 0.19, 2026-12-28) in Docs and its public pages, in a README's preview and an interview's question, and in notebooks: their text cells, and what a kernel prints as LaTeX (SymPy's results, say).
    - `apps/web/components/maths`: KaTeX is loaded only when there's a formula to draw. A mistake is said in plain words beside what was written.
    - **Safety:** a formula can't add a link, a picture or HTML (KaTeX's `trust` is off), its size, length and macros are limited, and it's cut to its own box, so it can't draw over the page.
    - Screen readers get MathML. A wide formula scrolls by itself, with the keyboard too.
    - Tests: `draw-maths.test.ts` 6/6, `apps/web/test/maths.e2e.mjs` 16/16, and checks in `docs-live-blocks`, `published` and `notebook` (27/27).
    - **In the AI's answers too** (2026-12-29): the AI panel, Werk and the Prompt Playground. Models write formulas as `$…$` and `$$`, or as `\(…\)` and `\[…\]`, which are read that way only in answers: in a README they're escaped brackets. Code and prices stay as they are, and a formula that's still being written is text until its end arrives. The search for an end is limited, as an answer is read again with each word. `tools/ai/answer-maths.ts`; tests: `answer-maths.test.ts` (7), `maths.e2e.mjs` (22).
  - ✅ **Print or save as PDF** (2027-01-01), by the browser's own print, so there's no package and nothing leaves the browser.
    - **The sheet** (`components/print/paper.tsx`, `paper.css`): `usePrint()` gives `print(name, content)` and the `paper` to render. The content is laid out beside the window, where nobody sees it, until its diagrams, formulas, pictures and fonts are there (ten seconds at most), then it's all that `@media print` shows. The PDF is called after the page.
    - **White in the dark theme too:** `.cc-paper` has the light theme's tokens (`globals.css`), and a diagram takes its colours from the sheet it's on (`useOnPaper`).
    - **What's on it** (`tools/docs/page-paper.tsx`): the page's blocks as a published page draws them, from the same code. Turning a page into blocks moved from collab to `packages/contracts/src/page-blocks.ts`, and finding a picture to `packages/workspace-model/src/docs/page-picture.ts`, so both use one. Long lines of code are broken, and toggles are open.
    - Tests: `apps/web/test/print.e2e.mjs` 31/31 (a page of every block over six sheets and a report, in the dark theme, as real PDFs), `packages/contracts/src/page-blocks.test.ts` 5/5, `report.test.ts`.
  - ✅ **Fixed: opening a page added an empty line to it** (2027-01-01), each time anyone who can edit opened it, since moving blocks came (2026-11-19). An editor starts with an empty line of its own before the page has come. It was given a block's id, which made it look written, so it went into the shared page, above or below the text. It's left alone now until someone writes (`isOnlyTheStart` in `extensions/block-handle.ts`). Lines it has added stay, as nothing tells them from ones people wanted; they aren't printed or published at a page's edges. Tests: a check in `docs-blocks.e2e.mjs` (18/18), which opens the page again and counts.
- 🟡 **Page tree:**
  - ✅ pages and sub-pages, icons, favourites, drag to move, trash with restore
  - ⬜ organisation-wide pages, covers, recent pages
- 🟡 **Databases:**
  - ✅ data model (`docs/database/`): property types text, number, select, multi-select, person, date, checkbox, status, relation; views table, board, calendar, gallery, list; filters, sorts, grouping; CSV
  - ⬜ the database view UI (next)
- ✅ **Templates:** meeting notes, RFC, bug report, sprint, interview kit.
- ⬜ **Embeds:** room files (live code), run output, API requests, design frames, videos, links with previews.
- 🟡 **Comments and history:**
  - ✅ comment threads on selected text, with replies and resolve; version history with preview and restore (the current version is saved first)
  - ⬜ suggestions
- 🟡 **Sharing:**
  - ✅ export to Markdown
  - ✅ **Publish to the web** (2026-12-28). Until then the switch gave a link, `/p/…`, that no page answered.
    - No copy is kept. The link opens the page as it is: `GET /api/published/:room/:page/:token` (`apps/api/src/published`, open without a session) asks collab, which reads the saved documents, checks the token beside the page it's for, and turns the page into plain blocks (`apps/collab/src/extensions/published-page.ts`, `packages/contracts/src/published.ts`). A block it doesn't know gives only its words, so a new kind can't leak what it holds.
    - `apps/web/components/published` draws the blocks. There's no HTML in them.
    - Keys are taken out in the API (`redactSecrets`). A link with a key in it becomes plain words. In a drawing (an SVG file, `packages/contracts/src/svg-secrets.ts`, 2026-12-29) they go from its words, comments and attributes' values, and its tags stay whole, so it still draws; a private key written a line at a time goes too. Words in a photo or a screenshot can't be read.
    - `publicPages` in `packages/contracts/src/org-policy.ts` says whether a room may have public pages, or why not (its organisation, an interview, a demo guest); the API asks it for every reading, and Docs' Share says the reason.
    - `apps/api/src/common/log-request.ts` leaves long random parts of addresses, and what follows the `?`, out of the API's log. That covers invitations' and webhooks' addresses too.
    - Tests: `apps/api/test/published.e2e.mjs` 22/22 (what comes, what never does, everything that closes the link, the log), `apps/web/test/published.e2e.mjs` 23/23 (published in Docs, its diagram, picture and formulas, read signed out in light, dark and on a phone, with axe), unit tests beside each part.
  - ✅ **An address of its own** (2026-12-29): in **Share**, under a published page's link, **Choose an address of its own** suggests one from the title: `/p/acme/team-handbook` for an organisation's room, `/p/ROOMCODE/team-handbook` for one in someone's own workspace.
    - **Whose names:** the first part is never typed, so nobody can take another organisation's names. They're in a table of their own (`page_addresses`, migration 0038), not in the shared document, where any browser could write one. The organisation is kept by its id: a new short name changes the addresses, a room that moves leaves its own behind, and they go with a deleted room.
    - **What it opens:** the page while it's published, which collab is asked each time, as for the long link. Everything else gets the same "There's nothing here". Forty wrong guesses a minute from one network address, and then it waits.
    - Another page of the same room can take an address over. Choosing one needs the right to edit files, and is in the audit log.
    - **Where:** `packages/contracts/src/page-address.ts`, `apps/api/src/published/page-addresses.*`, `app/p/[room]/[page]`, `page-address-field.tsx`. **Tests:** `page-address.test.ts` (8), `published` in `apps/api/test` (44) and `apps/web/test` (34).
  - ⬜ PDF

### Knowledge base (like Obsidian)

- ⬜ **Markdown notes** that stay plain `.md` in the room: they're real files in the sandbox too.
- ✅ **Links:** `[[wiki links]]` to pages and room files with autocomplete, **backlinks** on every page, unlinked mentions.
- ✅ **Graph view:** an interactive map of pages and the code files they link to.
- ✅ **Organising:**
  - `#tags`: Ctrl+click one, or pick it in the sidebar, to filter the page list
  - daily notes with a month calendar
  - a quick switcher (Ctrl+K) and page templates. Before anything's typed, the last five pages you opened are first (2026-12-29), so Ctrl+K and Enter goes back. They're kept in your browser, as your favourites are (`docs/recent.ts`; `recent.test.ts`, and `docs.e2e.mjs` 14/14)
- 🟡 **Code links:**
  - ✅ `[[src/app.py]]` opens the file
  - ⬜ line anchors (`#L10`) and hover previews
- ⬜ **Offline first:** notes are readable and editable offline, and sync when you reconnect.

### API studio (like Postman) 🟡

The **API** tool in the activity bar. Browser tests: `apps/web/test/api-studio.e2e.mjs` (8 checks, two people) and `api-studio-import.e2e.mjs` (27).

- ✅ **Collections:** folders and requests in the room, edited together live.
- 🟡 **Request builder:**
  - ✅ methods, parameters, headers
  - ✅ bodies: none, JSON, form, text, GraphQL
  - ✅ auth: Bearer, Basic, API key (in a header or the query)
  - ✅ multipart forms with files (2026-12-27)
  - ✅ OAuth 2.0 (below)
- ✅ **Environments and variables** (`{{baseUrl}}`). A secret's value stays on your device and is never saved in the room.
- ✅ **Two ways to send**, with time and size:
  - **from the sandbox:** `http://localhost:<port>` reaches the server running in the room
  - **through the server:** for public APIs; private and internal addresses are blocked (DNS pinned, redirects not followed)
- 🟡 **Response viewer:**
  - ✅ pretty JSON with search, raw, headers, HTML preview, copy and download
  - ✅ cookies: a jar on each person's device (below)
- ✅ **Tests:**
  - checks: body contains, header exists, JSON value equals or exists
  - a collection runner, and history
- ✅ **Scripts** (2026-11-18), as Postman's: the Scripts tab has one to run **before sending** and one **after the response**, written together in the shared document, with snippets (set a variable, add a header, status is 200, a JSON value, save a value for the next request).
  - **What they can do:** Postman's `pm`: `pm.environment` (and `pm.variables`, `pm.globals`, `pm.collectionVariables`, all the person's own values, as values set from a response are), `pm.request` (its address, method, headers and a text body: changed for that send only, the request staying as written), `pm.response` (`json()`, `text()`, `code`, `responseTime`, headers, and `pm.response.to.have.status(200)`, `.to.be.ok`, `.to.have.header()`), `pm.test` (async too) and `pm.expect` (chai's words: `to.equal`, `eql`, `include`, `property`, `below`, `a`, `match`, `oneOf` and the rest, with chai's messages: `expected "GET" to equal "DELETE"`), and `console`.
  - **Where they show:** `pm.test` results join the Tests tab's checks (2/3 on the tab); what they log shows as **Console**, marked before or after; a script that stops says why and at which line of it. A script before sending that stops means the request isn't sent.
  - **Safe to run someone else's:** each runs in a worker inside a hidden frame of `/frames/script`, whose policy allows no network at all (the worker inherits it), no eval, and gives it an opaque origin, so it can't read the app or its cookies; the worker also takes away `fetch`, `XMLHttpRequest`, `WebSocket`, storage and nested workers. It's stopped after 5 seconds (a loop that never ends), and what it sends back is read as untrusted. It still has no network with `pm.sendRequest`: the page sends for it (below).
  - ✅ **`pm.sendRequest`** (2026-12-28), as Postman's: with a callback or `await`, an address or Postman's object (`header` as an object, a list or text; `body` raw, urlencoded, formdata or graphql; `auth` bearer, basic or apikey), and variables as they are at that moment, so one set a line before works.
    - **How it goes:** the script asks the frame, the frame asks the page, and the page sends it as it sends any request: the API's rules (no private or cloud addresses), only for people who may run code, this environment, and this person's cookie jar for that site, which keeps what comes back.
    - **Limits:** ten for each script, and no files. A script's five seconds stop counting while it waits for an answer, and **Cancel** stops it then too. A send that fails is the callback's error (or rejects), and the script goes on.
    - **In the console:** the page lists each one itself (method, address, status, time, or why it failed), so a shared script can't send something nobody sees. They aren't in the history.
    - A script can now call something `response` or `request` itself; before, that was a syntax error.
    - **Where:** `script-send.ts` (what's sent, and what the script gets back), `script-worker-source.ts`, `app/frames/script/route.ts` (passes both on; its version is in `script-sandbox.ts`), `execute.ts`. **Tests:** `script-send.test.ts` (15) and `api-studio.e2e.mjs` (26).
  - **Postman's own scripts** come with a collection only when asked: the import preview offers "Bring their scripts too" (off by default), and each request gets its collection's, folders' and own scripts in the order Postman runs them, each marked with where it came from.
  - **Fixed on the way:** the worker for this had been written but nothing ran it (`script-worker-source.ts` was dead code, and the bug list said so); the Tests tab had claimed test scripts already.
  - **Where:** `components/room/tools/api-studio/scripts.ts` (what goes in and out), `script-sandbox.ts` (the frame), `script-worker-source.ts` (the worker and `pm`), `scripts-editor.tsx` (the tab), `execute.ts` (before and after a send), `response-pane.tsx` (Console), `import-postman.ts` and `import-dialog.tsx`; `app/frames/script/route.ts` and `SCRIPT_FRAME_CSP` in `lib/csp.ts`.
  - **Tests:** `scripts.test.ts` (5: the request in and out, `pm` in a real worker context with variables, headers, logs and seven tests, no network, a mistake's line, results read safely) and `import-postman.test.ts` (scripts only when asked, in Postman's order); browser `api-studio.e2e.mjs` 20/20 (two people seeing a script, a script changing where a request goes, 2/3 tests and why one failed, the Console, no network, a loop stopped, a mistake's line, a collection's scripts offered, not taken, and run when brought).
- 🟡 **Import and export:**
  - ✅ cURL import
  - ✅ code snippets for curl, fetch, axios, Python and Go
  - ✅ **OpenAPI 3.0 and 3.1, Swagger 2.0 and Postman v2.0 and v2.1 import**:
    - JSON or YAML, pasted or from a file, with the format worked out and a preview before anything changes. It all arrives in one new folder and one new environment, in one transaction, and never overwrites anything.
    - **A file can come from a stranger:** nothing is fetched or sent while importing, remote references are counted and skipped, reference cycles and deep chains stop, `__proto__` and its like can't change anything, YAML aliases are refused, and there are limits of 5 MB, 2,000 requests and 200 levels. Scripts aren't imported. Credentials become secret variables with no value.
    - **Tried on the real thing:** Swagger's own Petstore in YAML and in Swagger 2.0, as well as the tests' documents.
    - **Changed when checking it:**
      - `yaml` was imported through pnpm's own folder by a relative path, to avoid adding a package, which a different install could break. It's now a real dependency of the web app, at the version already in the lockfile.
      - cURL had changed: each command made a folder and an environment, switched to that environment, and lost any token in it. It's one request at the top again, and a credential leaves the shared document for a secret variable with its value on the device of whoever pasted it, so the request still works for them.
      - Secrets were found by letters anywhere in a name, so `keyword` lost its value. It's now by whole words.
      - The whole preview was read aloud on each change; now just its first line.
    - **Tests:** `import-openapi.test.ts` and `import-postman.test.ts` (27), snippets in `packages/contracts`, `a11y.e2e.mjs` includes the preview.
  - ✅ **Export for Postman** (2026-12-29): **Export** beside Import, and **Export folder** in a folder's menu, for everyone who can see the requests. A collection (v2.1) and a file for each environment, which Postman's Import takes as they are, and so does Import in another room.
    - It first names the requests with a password, token or key typed into them, which goes into the file. Secret variables go by name only: their values are on each person's device. WebSocket requests are left out and named, as a collection has no place for them.
    - Checks and values to save, filled in here without code, become a test script that does the same. `{{a.b}}` stays whole in an address, and what's switched off stays, switched off.
    - Import now reads GraphQL bodies from a collection; it skipped them before.
    - **An organisation's export** has the same files in each room's `postman` folder, beside `api-requests.json`, which has everything.
    - **Where:** `packages/workspace-model/src/postman.ts` (one converter, for the browser and for collab), `export-dialog.tsx`, `take-out.ts`. **Tests:** `postman.test.ts` and `take-out.test.ts` (17), `import-postman.test.ts` (15), `apps/web/test/api-studio.e2e.mjs` (33) and `apps/api/test/org-export.e2e.mjs` (45).
- ✅ **Cookies** (checked 2026-11-20), as Postman's cookie jar:
    - **The Cookies tab** on a response: each cookie it set or deleted, with its domain (host only or not), path, Secure, HttpOnly, SameSite, when it expires ("when the session ends" for a session cookie; Max-Age winning over Expires, and saying so).
    - **The jar:** cookies a response sets are kept per person and per environment, on that device only (persistent ones in local storage, session ones in the tab's session storage), never in the shared document, and sent on later requests as one `Cookie` header, matched as browsers do: host-only or the domain and its subdomains, the path prefix, Secure only over https (with `http://localhost` counting as secure), not after they expire. A public suffix such as `.com` can't own a cookie (the Public Suffix List). A `Cookie` header typed by hand wins over the jar, and says so; a switch on the request ("Use cookie jar", saved with it) turns the jar off.
    - **The Cookies dialog** (beside Environments) lists the jar by domain, and deletes one, a domain's, or all.
    - **Everywhere a send happens:** the script before sending and after the response read them (`pm.cookies.get`, `.has`, read-only); the collection runner carries them from one request to the next; history, script logs, problems and checks have cookie values replaced with `[cookie]`; a response from a cookie session can't be saved as the shared example.
    - **Limits:** 50 cookies a domain, 3,000 in a jar, 4 KB a cookie, the oldest going first.
    - **Where:** `apps/web/components/room/tools/api-studio/`: `cookies.ts` (reading `Set-Cookie` as RFC 6265 says, matching, the limits, redacting), `public-suffix-list.ts`, `cookies-dialog.tsx`, `execute.ts`, `local-store.ts`, `model.ts` (`useCookieJar`), `request-pane.tsx`, `response-pane.tsx`, `sidebar.tsx`, `run-dialog.tsx`, `script-worker-source.ts`.
    - **Changed when checking it:** the Public Suffix List (MPL-2.0) was inside `cookies.ts`, which would have put API Studio's own code under the MPL as well; it's now its own file, `public-suffix-list.ts`, with its notice. "Host only" broke in the middle of a word in both cookie tables; it stays whole.
    - **Tests:** `cookies.test.ts` (with `scripts.test.ts` and `import-postman.test.ts`, 61/61 with tsx); `apps/web/test/api-studio-cookies.e2e.mjs` (34/34: a server in the sandbox setting two cookies, the tab, sending them back with Secure on localhost, scripts reading them and logs redacted, no shared example, a second person and a second environment getting none, deleting one, the runner carrying them, the jar off, a typed header winning); `api-studio.e2e.mjs` (20/20); `a11y.e2e.mjs` (166/166). Looked at in a browser, light and dark.
- ✅ **OAuth 2.0** (2026-12-31), in the Auth tab:
    - **Three ways to a token:** client credentials (the app as itself), an authorization code (each person signs in, with PKCE) and a password. The shared request has the addresses, the client ID, scopes and the like; the secret is best a secret variable, and one typed in is warned about.
    - **Sending gets a token by itself,** once for sends at the same time, and renews one that has run out: with its refresh token, or by asking again. Only where a person has to sign in does it stop and say so. A refusal is explained, with the server's own words after it. A 401 says to get a new one.
    - **Signing in** opens the provider's page in a window. It ends at `/frames/oauth`, a page of ours with no rights but its own script, which tells the tab over a `BroadcastChannel` and takes the code out of the address. That works too when the provider's page cuts itself off from the window that opened it. **Cancel** stops waiting, and it gives up after ten minutes.
    - **Tokens** are kept for a tab, a person, an environment and that exact setup: change the address and it's another token, so one server's never goes to another.
    - **WebSockets** use it too. The code to copy has `YOUR_ACCESS_TOKEN` in it. Postman's collections and OpenAPI's (and Swagger's) bring theirs in, and Export writes it for Postman. The implicit way isn't supported: nobody should use it now.
    - **Found on the way:** a server in the sandbox never got the `Authorization` header, from API Studio (which said so) or from a page in the preview (which didn't), so an app that signs in with a token couldn't. The API now sends it to the runner under another name (`THEIR_AUTHORIZATION`, `packages/auth/src/service-token.ts`), and the runner gives it its own back.
    - **Where:** `packages/contracts/src/http-studio/oauth.ts` (what's asked and what the answer says), `oauth-session.ts`, `oauth-fields.tsx` and `auth-field.tsx` in `apps/web/components/room/tools/api-studio`, `apps/web/app/frames/oauth/route.ts`, `apps/runner/src/preview.ts`, `apps/api/src/preview/preview-proxy.ts`.
    - **Tests:** `apps/web/test/api-studio-oauth.e2e.mjs` (39: two people, a server in the sandbox that gives tokens, a sign-in page that cuts itself off), `api-studio-live` in `apps/api/test` (55), and `oauth.test.ts`, `oauth-session.test.ts`, `import-postman.test.ts`, `import-openapi.test.ts`, `postman.test.ts` and `preview.test.ts`.
- ✅ **Mock server** (2026-12-31): the room's saved examples at an address, so a frontend can be started before its backend.
    - **An example** is what a request answers: its status, type, headers and body. It's in the request's **Example** tab, written by hand by several people at once, or kept from a real response with **Save example** (which nothing showed or used until now). OpenAPI's and Swagger's come along with an import, made from the schema where the document has none, and so do Postman's, both ways.
    - **The address** is `/api/mock/<room>/<random part>`. A request's own address says what it answers: `{{baseUrl}}/pets/{{petId}}` is `/pets/` and anything. What's written out beats a variable, then one with an example, then its query parameters. What the call has in a variable's place is filled in where the example has it, as JSON where it's JSON, and so are `{{$guid}}` and the like.
    - **When nothing answers,** it says why, for the developer looking at the browser's network panel: no example yet, another method, or what there is.
    - **Any site may call it** (CORS, with any method and headers), and none of it can act as a page of ours; see [security.md](security.md). Whether the room may have one is asked at each call, by the same rule as published pages.
    - **Found when it was checked, before it was finished:** a short example with one name in it thousands of times grew to 164 MB for a single call; a quote that never closed took half a minute of collab's time; the list of addresses gave out webhook addresses that are keys by themselves. Each has an end now, and a test.
    - **Where:** `packages/workspace-model/src/api-mock.ts` (which one answers, filling in), `packages/contracts/src/mock-server.ts`, `apps/collab/src/extensions/mock-server.ts` (reads what's saved, checks the random part, takes out keys), `apps/api/src/mock-server/` (what's sent), and `example.ts`, `example-editor.tsx` and `mock-dialog.tsx` in `apps/web/components/room/tools/api-studio`.
    - **Tests:** `apps/api/test/mock-server.e2e.mjs` (29 checks), `apps/web/test/api-studio-mock.e2e.mjs` (25 checks: two people, a frontend on another site), `api-mock.test.ts`, `mock-response.test.ts`, `mock-server.test.ts` in collab, `example.test.ts`, and both imports' tests.
    - **Several examples, and answers that wait** (2027-01-01). A frontend has to show what happens when something's wrong, and while it's loading, and one good example couldn't say either.
      - **In a request:** up to 20, each with a name, a status and a wait. The first is sent until somebody chooses another, which is then everyone's answer. A call can ask for any of them with `X-Mock-Response-Code` or `X-Mock-Response-Name`, which are the names Postman's mock servers use, so a test can have its error without changing what others get. One that isn't there is said, with what there is.
      - **Save example** keeps one for each status now: a 500 from the real server goes beside the good answer, where it used to take its place.
      - **Imports:** OpenAPI's error responses (up to four, called by their descriptions) and Postman's saved ones (up to ten more), and an export gives them all back. They're made after every request has its good one, so they can't use up its room.
      - **Waiting:** an example's own, or every answer's from the dialog, whichever is longer, up to ten seconds. Each one holds a connection and its text, and anyone with the address can ask, so there's an end to how many wait at once (`apps/api/src/mock-server/waiting.ts`), and one whose caller has left stops.
      - **Kept as** `example`, `example:<id>` and `sentExample` in the request, so that two people who each add one keep both, and rooms from before need nothing done.
      - **Tests:** `api-mock.test.ts`, `waiting.test.ts`, `example.test.ts`, the two importers' and collab's; the API's suite (36/36: by status and name, in Hindi, waiting, 80 impatient callers at once) and the browser's (37/37, two people).
- ✅ **Files, WebSockets and events** (2026-12-27):
    - **Forms** go as `multipart/form-data`, with files from the room or a person's device. A device file stays there: the shared request has only its name, and others choose their own.
    - **A WebSocket request** connects with headers, subprotocols and variables, shows messages both ways, says why it closed, and keeps messages for everyone with secret values put back as `{{names}}`.
    - **A `text/event-stream` answer** shows its events as they come, until Stop.
    - **The way out is the one ordinary requests have:** `code.run`, the guard against private addresses, the runner's tunnel. New ways in are `/http/send-files` and `/ws/request`. Five streams and WebSockets at once per person, 30 minutes each, with limits on size. They close when the person leaves, signs out or may no longer run code.
    - **Changed on the way:** the runner's preview now lets go of a dev server when the person has gone.
    - **Not covered:** the policy that turns the internet off for sandboxes doesn't apply to API Studio, as before.
    - **Where:** `packages/contracts/src/http-studio`, `apps/api/src/http-studio` (`event-relay`, `socket-relay`, `socket.proxy`, `live-slots`), `apps/runner/src/preview.ts`, `apps/web/components/room/tools/api-studio`.
    - **Tests:** `api-studio-live` in `apps/api/test` (55) and `apps/web/test` (58), and unit tests beside the code.

### Design canvas (like Figma) 🟡

The **Design** tool. Tests:
- browser: `apps/web/test/canvas.e2e.mjs` (13/13, with the whiteboard) and `canvas-groups.e2e.mjs` (17/17, groups with two people)
- canvas engine and PDF writer: 86/86

- ✅ **Multiplayer vector canvas:**
  - frames, rectangles, ellipses, lines, arrows, pen paths, text, sticky notes and images
  - edited live together, with presence
  - several designs per room
- 🟡 **Layers and properties:**
  - ✅ a layers panel (rename, hide, lock, reorder)
  - ✅ a properties panel; alignment and snapping
  - ✅ **groups** (checked 2026-11-19):
    - **Making them:** Ctrl+G, or Group in the toolbar, groups what's selected, keeping their stacking order; Ctrl+Shift+G ungroups, leaving them selected. Shapes from different frames or groups aren't grouped, with a message saying why.
    - **The model:** a group is a shape (`type: "group"`) whose children have it as their `parentId`, like a frame's, but it draws nothing and doesn't clip. Its box is worked out when the canvas is read (`normalizeGroups` in `groups.ts`), never written, so two people moving its children can't leave a stale box. A group emptied (its last child deleted, here or by someone else once their changes merge) goes too. A missing or looping parent puts a shape at the top level, as a lost frame's did.
    - **Using them:** a click selects the whole group, and moving, resizing and rotating carry every child. Double-click goes in a level, shown by a dashed outline, and Escape comes back out. Hiding or locking a group hides or locks what's in it. Copy, paste, duplicate, delete and undo keep groups whole.
    - **Everywhere:** the layers panel nests them, folding and renaming; export (PNG, SVG, PDF) draws the children; a group works inside a main component and its instances; the Whiteboard has them too.
    - **Where:** `canvas/groups.ts`, `tree.ts` (`effectiveParent`, `ancestors`, `effectiveHidden`, `effectiveLocked`), `editor.ts` (grouping, `activeGroup`, emptied groups removed), `interaction.ts`, `layers.tsx`, `group-controls.tsx`, `store.ts`, `export.ts`, `shape-view.tsx`, and a button in the Design and Whiteboard editors.
    - **Tests:** `canvas/groups.test.ts` and `groups-render.test.ts` (with the rest of the canvas engine, 86/86: order and positions kept, nesting, the box following its children, the last child deleted, copy and paste, undo, two documents at once), and `apps/web/test/canvas-groups.e2e.mjs` (17/17: two people, Ctrl+G, the other moving the group, double-click, ungroup and undo, exports, a grouped component's instance).
    - **Checked:** the diff read against the brief; its tests run again, and the canvas's own (13/13: it moved that test onto the apps menu, where its buttons had gone); accessibility 164/164. Looked at in a browser, light and dark. Fixed:
      - nothing showed which group you'd gone into, once the pointer left it: now a dashed outline (`overlay.tsx`);
      - the opacity box cut "100" to "1(" in every shape's properties (`properties.tsx`, from before).
    - **To watch:** each change (each step of a drag too) scans the whole canvas for groups left empty: fine at today's sizes, worth a cheaper check on very large canvases.
- 🟡 **Components and styles:**
  - ✅ reusable components with instances and overrides
  - ✅ **Shared colour and text styles** (checked 2026-12-26), as Figma's:
    - **What:** a design's own named colours and text settings (size, weight, line height). Fill, Stroke and Text each have a **Styles** button: choose one, make one from the shape's current look, or detach. The **Styles** list beside the layers renames, changes, counts the shapes using each, and deletes. The Whiteboard keeps its plain colours: quick drawing doesn't need them.
    - **How:** a `styles` map beside `shapes` in the design's document. A shape keeps the style's id, and its look is worked out as the store reads (`resolveStyle`), so changing a style rewrites no shape.
    - **Deleting one** writes its last value onto the shapes using it and leaves a mark (a tombstone), so someone who applied it offline gets that value too. Nothing changes look.
    - **Elsewhere:** exports and PDFs draw the style's value; instances follow their main component's styles; copied shapes are detached with their look kept; Copy CSS gives `var(--brand-blue)` with its value, with ASCII names and a number when two are the same.
    - **Where:** `canvas/styles.ts`, `style-controls.tsx`, `styles-panel.tsx`, `store.ts`, `editor.ts`, `export.ts`, `properties.tsx`.
    - **Fixed when checking it:**
      - redoing "Make a style" lost its links. The redo arrives as two changes, and between them every editor in the room still took the style for deleted and unlinked its shapes, for everyone (`isDeletedStyle`);
      - every change resolved every shape again and measured all styled text, so each step of a drag cost more as a design grew: now only what changed;
      - styled text is measured again when a web font finishes loading.
    - **Tests:** `canvas/styles.test.ts` (with the rest of the engine, 122/122, one of them sending every change on its own, as the collab server does), `apps/web/test/canvas-styles.e2e.mjs` (21/21, two people), and `canvas` (13/13) and `canvas-groups` (17/17) again.
  - ⬜ variants
- ✅ **Auto layout** for frames.
- ⬜ **Prototype mode:** link frames with click-through transitions and a present view.
- 🟡 **Dev handoff:**
  - ✅ generated CSS for a shape, a frame as HTML and CSS
  - ✅ the export dialog: PNG, JPEG, SVG and PDF, with a page per frame
  - ✅ the eraser (E) for pen strokes and shapes
  - ✅ **Turn into code with the AI** (2026-12-28):
    - **What:** select a frame, a component or a few shapes, then **Turn into code with the AI** in Properties. It writes a React component with Tailwind or one HTML page, whichever the room's files suggest. The code arrives as it's written, beside the design's picture. Change it by hand, or say what to change and try again; an error or Stop keeps what was there. **Save as a file** picks a free name (`src/LoginScreen.jsx`, `login-screen-2.html`), opens it, and can be undone. Viewers can copy the code but not save it.
    - **What the AI is given:** an outline, one line a shape: size, place, fill, type, radius, layout, shared styles by name, and each component once with what its instances change. Pictures are a name and a size. A design that's too big says by how much, from what the room's model takes.
    - **Text in a design is data:** the outline goes in a marked section like any file, so the server looks for orders to an AI in it and hides keys. The dialog points out orders in the design, and scripts and unknown addresses in the code.
    - **The preview** is for HTML only: a frame with an empty `sandbox` and a policy that allows no script and no network, with what loads or runs taken out first. React isn't previewed, as that would mean running it; the dialog says so, and what else isn't exact.
    - **On a phone:** the design canvas had no room at 390px. Its side panels now start closed and open one at a time, and the tools' header takes as many lines as it needs (Whiteboard and Diagrams too).
    - **Viewers** can now use Copy CSS and Copy as HTML and CSS.
    - **Where:** `apps/web/components/room/tools/design/to-code/`, `canvas/properties.tsx`, `canvas/chrome.tsx`, `design/design-editor.tsx`, `ai/ask-once.ts`. No API change: it uses the assistant's mode.
    - **Tests:** `to-code/*.test.ts` 31/31, `apps/web/test/design-to-code.e2e.mjs` 44/44 (two people, the model stood in for), and `canvas`, `canvas-groups`, `canvas-styles`, `ai-diagram` and `diagrams` again.
    - **Not tried yet:** what a real model writes.
- ⬜ **Comments** pinned on the canvas.

### Diagrams (draw.io) ✅

The **Diagrams** tool is the real draw.io editor (open source, Apache 2.0), embedded through its official embed mode. It has every draw.io feature: all shape libraries (flowchart, UML, ER, BPMN, network, cloud…), connectors and layouts, pages and layers, and its own export dialogs. Browser test: `apps/web/test/diagrams.e2e.mjs` (8/8, two people, in CI). embed.diagrams.net answers automated browsers with a 403, so the test serves the real draw.io from a throwaway container (`jgraph/drawio`) while the app still asks for embed.diagrams.net under its real security policy.

- ✅ **Edited together live:**
  - draw.io's own per-shape patches (diffSync) travel over the room document, so two people editing different shapes both keep their work
  - someone opening the diagram later loads the latest copy
  - viewers get a read-only view that follows along
- ✅ **In the app's look:**
  - our header (rename, back, Export)
  - draw.io's clean "simple" UI, recoloured to our black, white and orange
  - follows light and dark mode
- ✅ **Export:** draw.io's PNG, JPEG, SVG, PDF and HTML dialogs, with all their options, or the `.drawio` file itself.
- 🟡 **Hosting:**
  - loads from embed.diagrams.net by default (it opened in a normal browser, under the security policy, on 2026-11-06); PDF export goes through draw.io's server
  - `NEXT_PUBLIC_DRAWIO_URL` points at a self-hosted copy (`docker run jgraph/drawio`)
  - ⬜ add it to production compose
- ⬜ **Next:** comments on shapes, diagrams embedded in Docs pages, AI "draw this as a diagram" (Mermaid to draw.io).

### Messaging (like Slack)

- ⬜ **Channels:** organisation-wide public and private channels next to room chat, plus direct messages and group DMs.
- ⬜ **Conversations:** threads, reactions, @mentions (person, @here, @channel), pinned messages and saved items.
- ⬜ **Rich messages:** code snippets with Run, file sharing, link previews, message formatting, message edit and delete.
- 🟡 **Unread tracking:** the room chat's ✅, with mentions in the bell's inbox ✅; per channel ⬜.
- ⬜ **Huddles:** one-click audio with screen share (LiveKit).
- ⬜ **Slash commands and bots:** `/run`, `/ai`, `/poll`, `/remind`, plus incoming webhooks and bot users for integrations.
- ✅ **Presence and status:** each person's status, with a message and an end (2026-12-28), and Do not disturb on a schedule (2026-12-29).
- ⬜ **Search:** full-text across messages, files, docs, notes and requests (Postgres full-text search).

### Across the suite

- ⬜ **One command bar (Ctrl+K)** searches and jumps to anything: files, docs, notes, requests, designs, channels, people.
- ⬜ **One permissions model:** room and organisation roles apply to every tool.
- ⬜ **AI everywhere:** summarise a channel or doc, draft a spec, generate requests from code. Turning a design frame into a component is done (2026-12-28).

**Where it fits:** after the AI phase, in this order:
1. Docs and knowledge base (they share one editor)
2. Messaging (it grows out of room chat)
3. API studio
4. Design canvas (the largest piece)

## 14. Next: a full IDE (VS Code features, every language, frameworks, databases, GitHub, Kubernetes) 🟡

From the owner's asks, planned so each piece builds on the last. One piece at a time; each ends with a browser test and a status update here.

**Order:**
1. ✅ Check the agents' tools: API Studio (7/7), Design and Whiteboard (6/6).
2. Editor at VS Code level (A).
3. Every language (B).
4. ✅ Room network: the foundation that C, D and the sandbox side of E need. Each room has a private network (10/10), and the owner can allow package installs for an hour (24/24).
5. ✅ One-click databases (D): five databases, connections in every terminal and Run, a query console and table browser, backups, seeds and reset (33/33, browser 15/15).
6. 🟡 Framework templates (C): room.json, the Dev server tab, eighteen templates and pre-warmed caches. Spring Boot, Laravel, Rails and ASP.NET Core need their build tools in the image first.
7. GitHub (E). Its import and push go through the GitHub API, so they can start earlier if you want.
8. Kubernetes (F): the playground can come any time (it needs nothing else); real workloads come after the room network and databases; the Helm chart and Kubernetes runner come with production hardening.

### A. Editor at VS Code level 🟡
Monaco is VS Code's editor, and `monaco-vscode-api` brings VS Code's own services, so most of this is wiring, not rebuilding. Browser test: `apps/web/test/editor.e2e.mjs` (12/12, two people).
- 🟡 **Navigation:**
  - ✅ the **command palette**: F1 or Ctrl+Shift+P (Edge keeps Ctrl+Shift+P for InPrivate windows, so F1 is the sure one), with about 150 commands: the room's, the editor's, and Monaco's own editing actions
  - ✅ a **command centre** in the title bar: search files, or type `>` for commands
  - ✅ **Quick Open** (Ctrl+P, fuzzy), **go to line** (Ctrl+G, `line:column` works), **go to symbol** (Ctrl+Shift+O)
    - fixed: in a room with a few hundred files, Enter in Quick Open or Compare could pick nothing (the highlight followed a list about to change)
    - Ctrl+Enter belongs to a tool that marks itself `data-own-run-key`: API Studio sends without also running the open file, and the database console runs its query
  - ✅ **file and folder icons as in VS Code** (2026-12-26): each file by its name or its longest known ending (`package.json`, `orders.test.ts`, `Dockerfile`), folders open and closed, in the explorer, tabs, breadcrumbs, Go to file, Search, source control, pull requests, History and Problems. A new file's icon follows its name as it's typed. The New room dialog and the rooms list show each template's logo.
    - The drawings are the Material Icon Theme's (MIT, its licence beside them): 1,180 in `apps/web/public/file-icons`, each fetched only when it's shown and kept for a week. Nothing was installed: `apps/web/scripts/file-icons.mjs` copies them from the unpacked package, refuses one that's more than a picture, and writes the map of 1,955 names, 1,394 endings and 934 folders (`file-icons.generated.ts`, 18 KB compressed). The home page names its icons itself, so it doesn't carry the map.
    - Pale icons have a darker drawing in the light theme.
    - **Tests:** `apps/web/test/file-icons.e2e.mjs` 11/11, `file-icon-name.test.ts` 7/7 (every icon a name can lead to is there).
  - ✅ **breadcrumbs** above each editor (2026-10-20): the file's folders, the file, and the symbols the cursor is in; a folder's menu opens its files in that pane, the file's menu is its outline, a symbol's menu lists the ones beside it. On by default; Settings or the palette hide them
  - ✅ **Outline view** in the sidebar (with Files and Search): the open file's symbols, the one the cursor is in marked, a filter, click or Enter to go there; it follows typing and the editor you last used
  - ✅ symbols for more languages: TypeScript and JavaScript from their worker as before; Python, Markdown, Go, Rust and shell read from the text (`editor/outline.ts`) until the language servers come. Go to symbol (Ctrl+Shift+O) uses them too
  - tests: `outline.test.ts` 11/11, browser `apps/web/test/outline.e2e.mjs` 21/21
- 🟡 **Editing:**
  - ✅ multi-cursor and column selection, folding, sticky scroll, bracket-pair colours and guides, minimap
  - ✅ format document (Shift+Alt+F); Ctrl+S formats when "format on save" is on; every edit saves as you type
  - ✅ **snippets** (2026-10-20) for Python, JavaScript, TypeScript, Java, C, C++ (with a competitive-programming template, `cp`), Go, Rust, HTML, CSS, Markdown and shell: offered with completions as you type (Tab moves through the placeholders), and from Insert snippet… in the palette (`editor/snippets.ts`; tests: `snippets.test.ts` 4/4, browser `snippets.e2e.mjs` 9/9). Only snippets the typed word starts are offered, so the file's own words still complete (Monaco offers them only when nothing else does)
  - ✅ **Emmet** for HTML and CSS (2026-10-20, `emmet-monaco-es`): abbreviations like `ul>li*3` or `m10` among the completions, Tab or Enter expands them (browser `keys.e2e.mjs`)
- 🟡 **Layout:**
  - ✅ a **split editor** (Ctrl+\\) with any file on the right
  - ✅ **compare two files** in a diff editor; both sides are the live files
  - ✅ **Markdown live preview**, updating as anyone types:
    - beside the file (Ctrl+K V, or the tab bar's Markdown preview button)
    - or on its own to read (Ctrl+Shift+V, or Preview only)
  - ✅ **Zen mode** (Ctrl+K Z) hides everything but the code
  - ✅ **file previews** (2026-10-20), with the same button and keys as Markdown's (Ctrl+K V beside, Ctrl+Shift+V on its own):
    - **CSV and TSV as a table**, live as anyone types: quoted cells, a sticky header (or not: a switch), click a heading to sort (numbers by value), a filter across every cell, numbers right-aligned, the first 1,000 rows drawn; double-click a row to see its line in the code
    - **SVG as an image**: fit or actual size, its size shown, on a checkerboard; drawn as an image, so a script in the file never runs
    - tests: `csv.test.ts` 10/10, browser `apps/web/test/preview.e2e.mjs` 19/19
  - ✅ (2026-11-05) PNG, JPEG and other binary files: images, PDFs, fonts, audio and video open in the binary viewer (§5 Files, Binary files)
  - ✅ **grid splits** (2026-10-21): up to four editors as VS Code splits them: Ctrl+\ to the right, Split down below the main editor and then below the right one, each with its own file (Change file), breadcrumbs and close button, Close all split editors to go back to one; rows and columns resize. Browser `grid.e2e.mjs` 9/9
- ✅ **Change language mode** for a file, from the palette or the status bar.
- ✅ **Follow someone:** their file opens for you as they move, with a banner and a Stop button (like Live Share). Start it from the palette ("Follow someone…") or, since 2026-10-10, with the Follow button beside each person in the People panel (the faces in the top bar); `room-people.e2e.mjs` 7/7.
- ✅ **Search and replace across files** (Ctrl+Shift+F, Ctrl+Shift+H; the Search view shares the sidebar with Files):
  - match case, whole word and regex (a bad one says why), include and exclude globs; results grouped by file, live as anyone edits, capped at 2,000 with a note
  - a result opens its file with the match selected; arrow keys move through results
  - replace (people who can edit): `$1`, `$<name>` in regex mode, a live preview, Replace all after a confirmation with the count, or one file at a time; one change everyone sees at once, small edits so others keep their cursors, and Undo for 10 seconds
  - built by a parallel agent (Opus, at the owner's request) on the main session's matching and replacing logic; tests: `search.test.ts` (28) and `apps/web/test/search.e2e.mjs` (23/23), both checked by the main session
- ✅ fixed: a new file named with Enter got a blank first line; new files typed in a Windows browser got 
 line endings, which break shell scripts in the Linux sandbox (files are 
 unless they already use 
)
- 🟡 **IntelliSense for every language:** language servers run inside the room's sandbox, inside the jail, reached over a WebSocket through the API (`/ws/lsp`, edit rights) and the runner (`lsp.ts`, one server per editor, ended when the editor goes); the browser's client is `monaco-languageclient` (`editor/language-client.ts`)
  - ✅ **Python** (Pyright 1.1.400, both images), 2026-10-20: type errors and other problems underlined as you type, completions, hover with signatures and docstrings, go to definition (F12 or Ctrl+click, into another file's tab), references and the rest of what Pyright offers; imports between the room's files resolve, because the server reads them from the sandbox
  - the editor's services can read every room file (`editor/workspace-fs.ts`), so a definition in a file nobody has open still opens
  - fixed on the way: Go to line (and every palette page) now hands focus back to the code
  - known: Pyright 1.1.400 stops answering after `initialized` when a client offers workspace-folder changes; the runner turns that offer off (a room has one folder)
  - ✅ **C and C++** (clangd 19, both images), 2026-10-21: gcc's headers (bits/stdc++.h too), C17 and C++20 for files without a build setup, no background index (it would write .cache/ into the room)
  - ✅ **Go** (gopls) and **Rust** (rust-analyzer, with rust-src) in the full image; in the base image the server says it comes with the full image. rust-analyzer finds a crate at the workspace's root or one folder down, keeps cargo offline, and reads the standard library from its sources (the sandbox has no network)
  - the servers' own formatting is left out (the room's Format document runs the same tools), so a file never has two formatters
  - fixed on the way: a palette page that moves to the code (Go to line) no longer leaves focus on the page
  - tests: `lsp.test.ts` 9/9, `apps/runner/test/lsp.e2e.mjs` 12/12 (Python, C++, Go, Rust), browser `apps/web/test/lsp.e2e.mjs` 11/11 (Python and C++)
  - ✅ (2026-10-27) Java: Eclipse JDT LS 1.62 (full image; checked against Eclipse's SHA-256). It needs Java 25 to run, so the full image has Java 25's runtime for it alone (rooms' `java` stays 21, and it completes from 21's library). A .java file in no Maven or Gradle project is still understood. It's heavy (about 650 MB each, one per editor with Java open), so its heap is kept to 512 MB and only the quick compiler runs; its data folders in /tmp are cleared after half a day (`sandbox/image/jdtls`)
  - ⬜ one JDT LS shared by the room's editors would save memory; TypeScript and JavaScript already have IntelliSense in the browser
  - ✅ **Problems** (2026-10-21): a tab beside Output with what the language servers and TypeScript report in the open files, grouped by file, with a filter and a switch each for errors, warnings and info; a click puts the cursor on it. The status bar counts errors and warnings, and opens the tab. "Show problems" in the palette. Browser `problems.e2e.mjs` 10/10
  - ✅ (2026-10-28) problems in files nobody has open: **Check all files** in the Problems tab (for people who can run code) runs the project-wide checkers in the sandbox, each where its project is, as the room's files say: Pyright for Python, the project's own TypeScript for each tsconfig.json (not installed is a note: run npm install), `go vet` for each Go module and `cargo check --offline` for each crate (full image; a base image says so). What they find joins the live problems: open files stay live, the rest show the check's, and a line says what ran and what couldn't (`apps/runner/src/check.ts`, `POST /api/rooms/:id/check`). Tests: the parsers' unit tests (3), runner `check.e2e.mjs` 6/6 (Pyright's type error and undefined name with their places, TypeScript not installed, go vet's Printf mistake), browser `problems.e2e.mjs` 14/14 (a Python file written from a terminal, never opened, found)
  - ✅ fixed on the way: E2ETST had test files left by runs whose clean-up failed (an earlier debugger run's, a probe's, a language-server run's); they're gone, and the Problems test cleans up even when the terminal is hidden
- 🟡 **Formatters** (2026-10-20): Format document (Shift+Alt+F, and on save when that's on) for languages the browser can't format itself runs their formatter in the room's sandbox, inside the jail:
  - ✅ Python (Ruff), C and C++ (clang-format, following a `.clang-format` file), shell (shfmt, with the editor's indentation) in both images; Go (gofmt) and Rust (rustfmt) in the full image
  - ✅ the result lands as small edits, one per changed run of lines, so others' cursors stay put (`editor/line-edits.ts`); one Undo puts it back; a syntax error leaves the file alone and shows the formatter's message
  - JavaScript, TypeScript, JSON, CSS and HTML keep Monaco's own formatter in the browser
  - tests: `line-edits.test.ts` 6/6, `apps/runner/test/format.e2e.mjs` 9/9, browser `apps/web/test/format.e2e.mjs` 8/8
  - ✅ (2026-10-27) Java: google-java-format 1.37 (full image; GitHub's digest)
  - ✅ (2026-10-27) Prettier for a project that has its own config: with a `.prettierrc` (or `prettier.config.*`) anywhere in the room, its JavaScript, TypeScript, CSS, JSON, HTML, Markdown and YAML format with the project's own Prettier, the nearest `node_modules/.bin/prettier` above the file, in the sandbox, which reads the project's settings; not installed yet, it says to run npm install. The browser's formatter stays for rooms without one. With two formatters, VS Code's own choice asks for a default and formats nothing, so while Prettier is on a choice of ours takes it (`editor/sandbox-format.ts`). Tests: runner `format.e2e.mjs` 12/12 (with a stand-in Prettier in node_modules), browser `format.e2e.mjs` 10/10. Not looked for: package.json's "prettier" key
- 🟡 **Debugger** (2026-10-21), multiplayer: one session for the whole room, which everyone follows; people who can run code start it, step and evaluate, the rest watch.
  - ✅ Python (debugpy) and C and C++ (gdb's own Debug Adapter Protocol mode, compiled with debug information first), both already in both images, inside the jail like a Run
  - ✅ breakpoints in the gutter (click left of a line number, or F9), shared through the files document and anchored to their lines, so they stay put while people edit above them; sent to the debugger at once, even while it runs
  - ✅ Run and debug view (keys as in VS Code: F5 start or continue, F10, F11, Shift+F11, F6 pause, Shift+F5 stop): who started it and where it's paused, Variables (expandable), Watch, Call stack (a frame shows its variables and opens its file), Breakpoints; the paused line is marked in everyone's editor
  - ✅ Debug console tab: the program's output for everyone, and expressions in the paused frame (gdb takes its own commands there)
  - how: the runner is the debug adapter's client (`debug.ts`): it starts the session, sends the room's breakpoints, numbers each person's requests and sends each answer back to whoever asked; events go to all. The API's `/ws/debug` lets in room members, driving for Run rights.
  - Tests: `apps/runner/test/debug.e2e.mjs` 22/22 (two people on a Python session and a C one, a live breakpoint, a compile error, watch-only limits), `apps/web/test/debugger.e2e.mjs` 20/20 (two people in the browser), and the breakpoints' unit tests (anchoring through someone else's edits)
  - ✅ (2026-10-26) Go, with Delve (Debian's, in the full image): the room builds a .go file with optimisations off (its folder's package when it's in a module, else the file alone; or a package by its folder, launch.json's `${fileDirname}` or `${workspaceFolder}`), then Delve runs it. Delve serves the protocol only on a TCP port, so a small bridge in the sandbox passes it through stdin and stdout like the others. "Stop on entry" stops at `main.main` (Delve's own entry is in the runtime's start-up code); the program's output comes as output events; Delve's notes for its own terminal and its second "terminated" are left out. The base image says Delve comes with the full one.
  - Tests (Go): `debug.e2e.mjs` 37/37 (a module's package built with its other file, a breakpoint, a variable and a watch, output; a file alone with arguments and stop on entry; a package by folder; a compile error), `debugger.e2e.mjs` with `GO=1` 24/24 (a Go file in the browser: breakpoint, paused, its variable, run to the end), and launch.json's unit tests 4/4 (Go by file, folder and the room's top)
  - ✅ fixed on the way: the browser test's watch check matched both the expression ("x * 100") and its value
  - ✅ (2026-10-26) JavaScript and TypeScript, with js-debug (VS Code's Node debugger, v1.140.0 from its GitHub release, checked against the SHA-256 GitHub publishes; in both images). A .ts file runs as it is: Node 24 strips the types and keeps every line and column, so breakpoints need no source maps. js-debug runs each Node process as a child session it asks the client to open (`startDebugging`); `sandbox/image/js-debug-bridge.mjs` opens it in the sandbox, gives it the breakpoints and exception filters sent so far, and passes everything after to it, so the runner sees one session as with the other debuggers. Only the first process is debugged (processes it starts are declined). The program's stdout and stderr come through, not only console.log; Node's notes on the inspector are left out. launch.json takes `node` and `pwa-node` configurations with a .js or .ts program, and the starter file has "Node: current file".
  - Tests (JavaScript): `debug.e2e.mjs` 46/46 (a breakpoint, a variable and a watch, console and stdout output; a .ts file as it is; stop on entry with arguments and environment), `debugger.e2e.mjs` 28/28 with `GO=1` (a .js file in the browser, as with Go), launch.json's unit tests 5/5
  - ✅ (2026-10-27) Java, with java-debug 0.60 (VS Code's Java debugger's plugin, from Open VSX, checked against its SHA-256), which runs inside JDT LS: the room compiles the file with `javac -g` (with its package's sources beside it, so errors read as javac's), then a bridge in the sandbox starts JDT LS at the file's source root with the plugin, has it make the file's project (its source path the root, as the package says; JDT LS's own guess is the file's folder), asks for a debug server and passes the protocol through, filling in the main class and project. Arguments go as one command line. "Java: current file" is in the starter launch.json; `java` configurations take `mainClass: "${file}"`. An adapter that stops before it's ready now says why (its last stderr lines).
  - Tests (Java): `debug.e2e.mjs` 51/51 (a class in a package using another, stopped at a breakpoint with its source, a variable and a watch, output; a compile error), `debugger.e2e.mjs` with `GO=1` 32/32, launch.json's unit tests 6/6
  - ✅ fixed on the way: the browser test typed code and Monaco closed the class's brace itself (now it deletes what the editor added after the cursor); the editor's language status service was missing (JDT LS's client adds one), and a language client that drops its connection while the sandbox starts no longer leaves an error on the page
  - ✅ for Node, `runtimeExecutable`, npm scripts, and the processes a program starts (2026-12-28, its own write-up at the end)
- 🟡 **Personal settings:**
  - ✅ font size and ligatures, tab size and indentation, word wrap, minimap, line numbers, whitespace, cursor style, bracket colours, sticky scroll, format on save (Ctrl+,)
  - ✅ **Vim key bindings** (2026-10-20, `monaco-vim`, loaded only for people who turn them on): Settings, Key bindings, or the palette; modes, motions, operators, registers and : commands, with the mode and the command line under the editor; `:w` does what Ctrl+S does. Browser `keys.e2e.mjs` 12/12 (with Emmet)
  - ✅ **Editor themes** (2026-10-21): Settings, Theme: the room's own (following the app's light or dark), Visual Studio Light and Dark, and high contrast light and dark; **Import…** takes a VS Code theme's .json (comments and trailing commas fine), with its editor colours and its TextMate scopes mapped onto the highlighters' tokens (`editor/vscode-theme.ts`); imported themes stay in this browser and can be removed. Tests: `vscode-theme.test.ts` 6/6, browser `themes.e2e.mjs` 15/15
    - **The room's own theme is in colour** (2026-12-26), from the app's tones, and its background, lists and hovers are the app's surfaces in light and dark (the dark one had stayed true black when the app's changed). "CodeChatter, black and white" is the look it had. `editor/cc-themes.ts`; `cc-themes.test.ts` 4/4 holds its hex to the tokens in `globals.css`, every kind of code to 4.5:1, and no kind left in Visual Studio's own blue or red
  - ✅ **settings saved to your account** (2026-10-21): the editor settings and imported themes follow you to any browser (`user_settings`, migration `0002_user_settings`; GET and PUT `/api/me/settings`; `editor/settings-sync.ts`). Loaded when a room opens, saved a moment after a change; a change this browser didn't get to save (a reload right after it) wins over the account's older copy. Browser `account-settings.e2e.mjs` 5/5
  - ✅ **Emacs key bindings** (2026-12-26, written here, with no package):
    - **Turning them on:** Settings, Preferences, or the palette. They switch with Standard and Vim with no reload.
    - **What:** moving by character, line, word, page and file; the mark and region (C-Space, C-x C-x, C-x h); a kill ring of ten (C-k, C-w, M-w, M-d, M-Backspace, C-y, M-y), with kills in a row joined; C-t, C-o, M-u, M-l, M-c; C-/ and C-x u; C-x C-s, C-x b, C-x C-f and M-x; C-s and C-r in the find box; C-n and C-p in the suggestions. The status line shows a waiting C-x.
    - **Which wins:** in the editor, Emacs's keys come before the room's (C-p is the line above, not Quick Open); everywhere else the room's stay. `onEditorKey` in `shortcuts.ts` is what asks the editor first.
    - **What a browser won't give up:** Ctrl+N, Ctrl+T and Ctrl+W. Settings says so, and Shift+Delete, Emacs's other key for it, kills the region.
    - **Together:** the mark and what was yanked follow the text while others type. What's killed is also copied, for other apps. In a read-only room a kill only copies.
    - **Where:** `editor/emacs-keys.ts` (keys, prefix, kill ring, words: no editor in it) and `emacs-mode.ts`.
    - **Tests:** `emacs-keys.test.ts` (11/11), `keys.e2e.mjs` (31/31 with Emmet and Vim, a second person typing above the mark).
- 🟡 **Tasks and launch configs:**
  - ✅ **tasks** (2026-10-21): `.vscode/tasks.json` (shell, process and npm tasks; args, folder, environment, build and test groups; `${file}`, `${workspaceFolder}` and the rest) and every package.json's scripts. Run task… in the palette, and Ctrl+Shift+B for the default build task. A task runs in your own Task terminal (a tab beside the others), which Ctrl+C's the last one first, as VS Code reuses its task terminal; it needs terminal rights. Tests: `tasks.test.ts` 8/8, browser `tasks.e2e.mjs` 8/8
  - ✅ **`launch.json`** (2026-10-21) for the debugger: Run and debug picks a configuration (or the open file), and F5 runs the one picked. Python configurations by program or module (`-m`), C and C++ ones by source file (the room compiles it); args, cwd, env, stopOnEntry (stopAtEntry) and justMyCode, with `${file}`, `${workspaceFolder}` and the rest filled in; attach and other debuggers are listed with why they're skipped. "Add a launch.json" writes a starter file. The runner checks every path stays in the room. Tests: `launch.test.ts` 3/3, the runner's `debug.e2e.mjs` now 29/29 (arguments, environment, folder, stopping on entry, a module, C with arguments, refusals), browser `launch.e2e.mjs` 9/9
- ⬜ **Extensions** from Open VSX through the VS Code extension host. Last: the largest piece.

### B. Every language ✅ (24 more languages)
- The base image runs Python, JavaScript, TypeScript, C, C++, Java and Bash.
- 🟡 **Language packs:**
  - ✅ the Dockerfile has two targets:
    - `base`, the default: `pnpm sandbox:build`
    - `full`, which adds 24 languages: `pnpm sandbox:build:full`, then `SANDBOX_IMAGE=codechatter-sandbox:full`
    - production compose builds `SANDBOX_TARGET` (default `base`)
  - ✅ the full image (5.6 GB) passes `apps/runner/test/languages.e2e.mjs`: 26/26
    - every language prints its answer through the real runner, inside the terminal jail
    - no build files are left in the room
    - the judge works on Rust
    - the runner (22/22) and judge suites pass on it too
  - ✅ the jail is built in its own stage, so changing it doesn't re-download every toolchain; apt downloads are cached between builds
  - ✅ this PC's runner uses the full image (`SANDBOX_IMAGE=codechatter-sandbox:full` in `.env`)
  - ✅ (2026-10-28) the room owner picks base or full per room, in the Ports panel (Sandbox image), where the server has both: `SANDBOX_IMAGE_BASE` and `SANDBOX_IMAGE_FULL` beside `SANDBOX_IMAGE`, the default for rooms that haven't picked. The pick is in the room's settings; the API names it in every service token it gives the runner (`img`), the runner remembers it per room and starts the sandbox from that image, and switching restarts the sandbox into it (files kept; recorded in the audit log). Everyone sees which image the room runs; only the owner switches. Tests: runner `image.e2e.mjs` 8/8 on a runner of its own with both images (default, full, remembered, base, back to default), browser `sandbox-image.e2e.mjs` 7/7 on this PC (the owner switches E2ETST to base and back to full; the editor sees it but has no switch; on a server with one image it says so and skips)
- 🟡 **Run plans, judge plans and syntax highlighting:**
  - ✅ one recipe table (`apps/runner/src/plans.ts`) feeds both Run and the judge, so they can't drift apart
  - ✅ on the base image, a full-image language explains how to get it instead of "command not found"
  - ✅ compilers write to `/tmp`, never next to your file
  - ✅ in the full image:
    - systems: Go, Rust, Fortran, Assembly (NASM), D, Ada, Pascal, Crystal
    - JVM: Kotlin (official compiler), Clojure, Groovy
    - .NET: C# (Mono)
    - scripting: Ruby, PHP, Perl, Lua, R, Elixir
    - functional: Haskell, OCaml, Racket
    - others: SQL (SQLite), Prolog (`.pro`), COBOL
  - ✅ highlighting for these in the editor (closest grammar where Monaco has none)
- ✅ **Any language, any framework** (2026-12-26): no fixed list.
  - **Fetched when first needed:** Julia, Zig, Nim, Dart, F#, Erlang, Common Lisp, Scheme, Janet, Octave, Lean, Tcl, PowerShell, Nushell, fish and others. Run asks `cc-tool` (`sandbox/image/cc-tool`, on pixi 0.87.0) for them from conda-forge, into the room's own `~/.cc-tools`. It needs package installs on, as npm and pip do. `"tools"` in room.json names them ahead of time, for terminals and the dev server too.
  - **Anything else:** a command of the room's own for a kind of file (`"run": {".odin": "odin run {file} -file"}`), or the file's `#!` line. The file's name is passed as an argument, never put in the command. Run on a file nobody knows opens "How to run" instead of refusing. The judge uses the same steps.
  - **Frameworks:** `packages/contracts/src/detect-app.ts` recognises an app from its files and offers the install and start commands (Node's, Python's, Ruby's, PHP's, Go's, Rust's, Java's, .NET's, Elixir's and more, or a Procfile or a Makefile's dev target); everyone can change them in the Dev server tab. The preview finds the port the app opened when it isn't the one written down.
  - **Checked by running programs** in a sandbox with a room's 768 MB: the languages above, and an ASP.NET Core app answering a request (`dotnet-sdk` comes with `dotnet-aspnetcore`, and its build goes to `build/`, which rooms don't sync).
  - **Tests:** `apps/runner/test/any-language.e2e.mjs` 11/11, `apps/web/test/any-language.e2e.mjs` 16/16, unit tests in `how-to-run`, `detect-app`, `room-config`, `plans` and `dev-server`.
- ✅ **A project's own `devcontainer.json`** (2026-12-26): the Dev server tab fills its form from it, over what the project's files suggest.
  - `packages/contracts/src/devcontainer.ts`: languages and versions from its image, features or Dockerfile's `FROM` become `tools`; its create commands, `install`; its ports, compose file and variables too. The room doesn't build the image, and the form says what it leaves out (administrator commands, Docker inside, a Dockerfile). `docs/room-config.md` has the table.
  - Tried on 13 public projects (GitHub's Codespaces templates and Microsoft's samples). That found mistakes made-up examples hadn't: commands run outside the project's `.venv`, one administrator command failing the whole install, a commented-out gem taken for a database, and Go programs with no `main.go`. All fixed.
  - Tests: `devcontainer.test.ts`, `detect-app.test.ts`, and `apps/web/test/any-language.e2e.mjs` 20/20.
- ✅ **Python data pack:** numpy, pandas, matplotlib and the Jupyter kernel in the base image; plots and tables show in notebooks (§2). A plain Run has no plot window: save plots to a file there.

### Room network (foundation) ✅
A room has no internet by default; the owner can open package registries, and nothing else, for an hour. Decision and evidence: ADR 0007.
- ✅ **Each room has its own network** (`cc-<namespace>-net-<room>`):
  - internal, and with no address on the host (Docker's `isolated` gateway mode), so there is no route out at all
  - each room takes a /26 of `SANDBOX_SUBNET` (default `10.213.0.0/16`, 1,024 rooms), because Docker's default pools run out at about 30 networks
  - the sandbox joins only its room's network; the room's services will join it and be reached by name
  - older sandboxes move onto it on their next start, and the sweep removes a network once its room has had no container for a day
- ✅ **Security tests:** `apps/runner/test/network.e2e.mjs` (10/10)
  - from a real Run, a service on the room's network answers by name (the positive control)
  - another room, the app's own database, the host, cloud metadata, the internet and outside DNS are all unreachable
  - runner (22/22), judge and Kubernetes (4/4) suites still pass on the new network
- ✅ **Package installs**, off until the owner turns them on in the Ports panel (**Allow for an hour**):
  - everyone in the room sees whether they're on, until when, and who allowed them; each switch goes in the audit log
  - while on, a proxy container joins the room's network as `egress`; it opens HTTPS tunnels to package registries only:
    - npm, PyPI, Go modules, crates.io, RubyGems, Maven Central and Clojars, Packagist, NuGet, Hex, CRAN (`PACKAGE_REGISTRIES` in contracts)
    - Go modules include `storage.googleapis.com` (2026-10-26): the Go proxy sends larger modules (Gin's) from its Cloud Storage bucket. Like the registries' own upload APIs, it's a host someone with their own credentials could write to, so it adds no new way out
    - Packagist includes `api.github.com` and `codeload.github.com` (2026-10-28, the owner's call): Composer downloads each package's code from GitHub. With installs on, a room can reach GitHub's API too (as it can npm's and PyPI's upload APIs), so it's no new kind of way out
    - other hosts, ports, IP addresses and plain HTTP get a 403 with a reason, and so does a registry name that resolves to a private address
  - it exits by itself when the hour is up, even if the runner is down; **Turn off** stops it at once
  - nothing to set up: every terminal and Run has `HTTPS_PROXY` set to the agent's relay. While installs are off, the relay answers "This room has no internet…", which npm and pip show
  - `pip install` works (pip is in the images now and installs for the user); `npm install -g` goes to `~/.local`
  - the home folder is now a volume per room, so the package managers' caches make repeat installs fast and survive restarts
  - terminals start plain bash, so `~/.local/bin`, `~/.cargo/bin` and `~/go/bin` stay on `PATH`
- ✅ **Tests:**
  - `apps/runner/test/egress.e2e.mjs` (24/24): real installs with npm, pip, Go, Cargo and RubyGems; every refusal; the off message; the home surviving a restart; off by hand and by time
  - `apps/web/test/installs.e2e.mjs` (7/7): the owner switches installs on and off; an editor sees who allowed them and has no switch
  - the proxy's rules: `sandbox/agent/src/egress-policy.test.ts` (9 tests; the agent package passes 13/13)
  - with the proxy settings, the home volume and plain-bash terminals in place, the network (10/10), runner (22/22), judge, Kubernetes (4/4) and languages (26/26) suites still pass

### Docker housekeeping ✅ (2026-10-09)
The owner noticed Docker piling up: deleting a room never deleted its Docker pieces, and every image rebuild left the old one behind.
- ✅ deleting a room deletes its sandbox, databases, package proxy, volumes and network at once (the files live on in the room's document)
- ✅ the API's janitor (`apps/api/src/rooms/room-janitor.ts`) sends the runner the rooms that exist, soon after it starts and every six hours; the runner removes what's left of any others (`POST /maintenance/prune`; never a room in use, never on an empty list)
- ✅ sandbox images are labelled; `pnpm sandbox:build` and `:full` then run `pnpm docker:tidy`, which removes the copies they replace and keeps the build cache to 10 GB
- ✅ cleared once by hand: 23 leftover containers, 17 volumes and 5 networks of deleted rooms, old local production images, and 20 GB of build cache

### D. One-click databases ✅
Decision and design: ADR 0008.
- ✅ **The Databases tool** (in Apps): PostgreSQL 18, MySQL 8.4, MariaDB 11.8, MongoDB 8.0 and Redis (Valkey 9).
  - one click starts it for the room; the first start downloads its image, and the panel says so
  - each runs in its own container on the room's network, with its data on a volume of its own
  - hardened like the sandbox: the database's own user from the start (never root), no capabilities, a read-only root, memory and process limits, no published ports
  - Stop keeps the data and Delete removes it; databases sleep when the room idles and wake with its sandbox
  - starting, stopping and deleting need terminal rights, and each is in the audit log
- ✅ **Connecting from your code:**
  - every terminal and Run already has `DATABASE_URL`, `POSTGRES_URL`, `MYSQL_URL`, `MARIADB_URL`, `MONGODB_URL` and `REDIS_URL`; code reaches each by name (`postgres:5432`)
  - `psql`, `mysql`, `mariadb` and `redis-cli` are in the sandbox and connect with no arguments
  - the panel shows the address, user, database, URL (password hidden, with copy buttons) and the command for a terminal; only people who can run code see the connection
- ✅ **The console, rebuilt** (2026-12-26): the same for the five servers, SQLite and DuckDB files, and the room's data files (`apps/web/components/room/tools/databases`: `connection.ts` is what differs between them, `engines.ts` what each is called and looks like)
  - **The list** beside it: tables with their row counts (counted when small, the database's own estimate when big), unfolding into columns, searched by table or column name. On a phone it takes the whole width until a table is chosen
  - **Rows**: 100 to a page, sorted by a click on a column, filtered (eight conditions; the database does it, not the browser), a foreign key followed to the row it means and back. A row is changed, added or deleted by its primary key, with the database's own words when it refuses; a table without a key says why it can't be. A MongoDB document is edited whole, as Extended JSON, and a Redis text as itself. **Download as CSV** (JSON for MongoDB) streams every row that matches, and is in the audit log
  - **Structure**: columns, keys, defaults, indexes and which tables refer to this one; deleting a table. **Diagram**: the tables and their foreign keys drawn with Mermaid, and saved in the room as a `.mmd` file
  - **Query**: Monaco with the database's tables, columns and dialect as suggestions; Ctrl+Enter runs everything or what's selected; **Explain** plans the statement at the cursor; past queries (the last 50, in the browser); queries opened from and saved to the room's files. An UPDATE or DELETE without a WHERE asks first. Results are saved as CSV, JSON or Markdown
  - **Ask AI** (the AI's `query` mode): a question becomes a query in the editor, which a person runs. It's sent the tables' and columns' names and types, never rows, with secrets left out; **Fix with AI** sends the failed query and its error. What a query would change is worked out here (`changesData`), whatever the model says about it
  - **Add sample data** in an empty database: the same small shop for all seven engines. **Example code** beside a running one: a program that connects, in Node.js, Python and Go
  - on the runner: `database-schema.ts` (what each database says about its tables), `table-sql.ts` (pages, filters and changes as SQL, every name and value quoted), `table-export.ts`, `mongo-script.ts` (several mongosh statements). A big answer stops the query instead of being read to its end: `select *` on a big table sent megabytes to the browser before
  - ✅ fixed on the way: a Redis sorted set showed its members in the wrong pairs, and a stream not at all; a long list or set didn't say there was more; MySQL answered "0 rows affected" to a comment; MongoDB refused comments and more than one statement, and ignored a query's own `limit`
  - Tests: `apps/web/test/databases-console.e2e.mjs` 36/36 (PostgreSQL, MongoDB and Redis for real, the model stood in for, and a viewer who can only look), `databases.test.ts` 21 (SQL split into statements, suggestions, results as text, the diagram, what the AI is sent), `apps/runner/test/databases.e2e.mjs` 58/58, `a11y.e2e.mjs` goes through the console in both themes. The sample shop was loaded into all seven engines and the 12 example programs run in a sandbox, by hand
  - not run: the Kubernetes runner with the new routes, and Ask AI with a real model
- ✅ **Queries, underneath:**
  - SQL for the three SQL databases (several statements, each result or status in order), mongosh for MongoDB, one command per line for Redis
  - results are real tables (NULL shown as NULL), up to 500 rows; errors in the database's own words
  - queries run inside the database's container through its own client; the browser never connects to it. Anyone in the room can browse; writing queries needs terminal rights
- ✅ **Tests:**
  - `apps/web/test/databases.e2e.mjs` (15/15): two people; start, connection and copy, stop, delete; the console runs SQL; a table preview; a backup downloads; an upload loads; reset empties it; the editor sees the same tables
  - `apps/runner/test/databases.e2e.mjs`: all five start in about 17 seconds; hardened and private; consoles, errors, table lists and previews for all five; seeding from a room file, a SQL backup, reset and restoring it; MongoDB's archive backup and restore; MySQL's dump; Redis's snapshot; MongoDB from the sandbox; data survives stop, sleep and wake; delete wipes it. 33/33, including `psql`, `mysql`, `mariadb` and `redis-cli` from the sandbox
  - parsers for every client's output (`database-queries.test.ts`, 13 tests, from real captured output) and the connection settings (`databases.test.ts`)
- ✅ **Backups, seeds and reset** (in the console's header):
  - **Backup** downloads the database: SQL from `pg_dump`, `mysqldump` or `mariadb-dump` (loading it again replaces those tables), a `mongodump` archive, or Redis's RDB snapshot
  - **Load a file**, from the room (a `seed.sql` everyone edited) or from your computer (up to 64 MB): SQL, a mongosh script or `mongodump` archive, or Redis commands, run through the database's own client. That's seeding and restoring alike
  - **Reset** deletes the data and starts it again, empty
  - backups need the right to run code; loading and resetting need terminal rights; each is in the audit log
  - not yet: loading a Redis snapshot back (it says so)
- ✅ **SQLite files** (2026-10-27), under the database servers in the Databases tool: the room's SQLite files (Django's `db.sqlite3`, a Flask app's), found in the sandbox by SQLite's header (dependency and build folders skipped), open in the same console and table browser. They need no server: Python's `sqlite3` (in both images, unlike the `sqlite3` command) reads them in the sandbox, inside the jail, as the room's user (`apps/runner/src/sqlite.ts`). Statements run in turn, each showing its rows or how many it changed, and the first error ends them with the earlier results kept; results stop at 500 rows; blobs show their size. It opens files that exist and never makes one. Anyone in the room can browse, and the console needs terminal rights, as for the servers.
  - ✅ (2026-10-27) **Backup** downloads SQL (Python's `iterdump`, after a `DROP ... IF EXISTS` for each table and view, so loading it again replaces them, as the servers' backups do); **Load a file** runs SQL from the room or this computer (up to 64 MB) into it as a script, saying how many rows changed, and refuses a database file or an archive in place of SQL. Backups need the right to run code and loading needs terminal rights; both are in the audit log. There's no Reset: delete the file.
  - Tests: `apps/runner/test/sqlite.e2e.mjs` 22/22 (found by header, not in node_modules or a lookalike; tables and views; previews with NULLs, floats, blobs and an awkward name; statements in turn and the first error; saved changes; 500 rows; outside paths, missing and non-SQLite files; a backup that restores the emptied table, a room file loaded, bad SQL, a database file refused), `apps/web/test/sqlite.e2e.mjs` 13/13 (made from a terminal, found, opened, previewed, queried, backed up and loaded into; the editor browses it), and `databases.e2e.mjs` still 15/15
- ✅ **DuckDB** (2026-10-27): the Databases tool's list of files ("Database files" now) has the room's DuckDB files beside its SQLite ones, and a row for its CSV, Parquet and JSON files, which open in the same console as DuckDB over the room's folder: the table browser lists the data files, a preview reads one by path, and SQL joins them (`select … from 'sales.csv' join 'items.parquet' using (region)`). DuckDB's Python package (1.5.6, the wheel for the images' Python, installed by its PyPI SHA-256) is in both images, with its CSV, Parquet and JSON readers built in, so nothing is downloaded; it runs in the sandbox, inside the jail, as the room's user, its scratch space in /tmp (`apps/runner/src/duckdb.ts`, sharing SQLite's Python runner in `sqlite.ts`). INSERT, UPDATE and DELETE say how many rows changed and COPY how many it wrote; a file is opened only if it exists. No backup or load for DuckDB yet (its EXPORT writes a folder).
  - Tests: `apps/runner/test/duckdb.e2e.mjs` 16/16 (DuckDB and data files found, not in node_modules; data files as tables, a CSV previewed, grouped, JSON lines summed, CSV joined with Parquet; a DuckDB file's tables and views, statements in turn, saved changes, 500 rows; a missing file, an outside path), `apps/web/test/duckdb.e2e.mjs` 9/9 (a CSV written in the editor, found, previewed, grouped; a mistake shows DuckDB's words), and the SQLite tests still pass (runner 22/22, browser 13/13)
  - ✅ fixed on the way: the SQLite runner test left its folder in E2ETST's files (it trashed the seed file only)
- ✅ (2026-12-26) DuckDB files have **Backup** too: the file itself, after a checkpoint, so everything saved is in it. Put it back by adding it to the room.
- ⬜ Later: ClickHouse, OpenSearch, Neo4j; loading a Redis snapshot back.

### C. Frameworks 🟡
- ✅ Fixed while adding templates (2026-10-21): a sandbox that failed to start while a preview's WebSocket waited for it crashed the whole runner (an unhandled promise rejection). `sandbox.ts` now handles it, and the runner logs any other stray rejection instead of exiting.
- ✅ **`.codechatter/room.json`** says how to install, run and preview a room: `install` (run when the `installed` path is missing), `dev`, `port`, and the `databases` to start first. Templates and imported projects both use it; a broken one is explained, not run.
- ✅ **The Dev server tab** (bottom panel, when the room has a room.json):
  - **Start** installs if needed (through the package proxy), starts the room's databases, then runs the dev server in one terminal everyone in the room shares
  - **Restart** and **Stop**; **Open preview** once its port listens (on its own origin)
  - when the first start must install packages and installs are off, the owner gets one button, **Allow installs and start**; others are told to ask the owner
  - starting and stopping need terminal rights and go in the audit log
- 🟡 **Templates that start in one click:**
  - ✅ frontend: React, Vue and Svelte, each on Vite with live reload in the preview
  - ✅ backend: Express with the room's PostgreSQL (started with it), FastAPI, Flask and Django; the Node.js API template has a room.json too
  - ✅ (2026-10-21) frontend: Next.js (App Router, a client component), SvelteKit, Astro and Solid (Vite)
  - ✅ (2026-10-21) backend: Fastify and Hono, restarting on every save
  - ✅ (2026-10-26) frontend: Nuxt 4 and Angular 20 (a standalone component with a signal), both warmed
  - ✅ (2026-10-26) backend: NestJS (warmed), Gin on Go and Axum on Rust (the full image's Go 1.24 and Rust 1.85; `go mod tidy` and `cargo fetch` the first time, so installs must be allowed: their downloads go to the home folder, which the warm cache doesn't keep)
  - ✅ (2026-10-28) backend: Spring Boot 4.0 on Java 21 and Maven (the full image now has Debian's Maven 3.9, with global settings that send it through the room's package proxy: Maven doesn't read HTTPS_PROXY). The first Start builds it (`mvn package`, downloading from Maven Central while installs are allowed), then `mvn spring-boot:run` serves it; 45 seconds here, downloads included. Its downloads live in ~/.m2, so it isn't warmed
  - ✅ (2026-10-28) backend: Laravel 12 on PHP 8.4 (full image: Debian's Composer and the PHP extensions Laravel needs). The owner allowed Packagist's code hosts in the package proxy: Packagist sends Composer to GitHub for each package's zipball (`api.github.com`, sent on to `codeload.github.com`). The template is Laravel's slim skeleton; its `.env` sends caches, compiled views and logs to /tmp (and uses array sessions and cache), so the room's files stay its own, and holds a development key (`php artisan key:generate` for anything real). The sandbox no longer syncs `vendor` folders back into the room (Composer's, and Go's), and the warm cache keeps `vendor` too, named by composer.json and composer.lock: a new room starts in 6 seconds warmed, 18 installing
  - ✅ (2027-01-01) backend: Ruby on Rails 8.1 and ASP.NET Core on .NET 10 (`packages/workspace-model/src/backend-templates.ts`). Each keeps notes, as a page with a form and as JSON.
    - **Rails** has SQLite, a migration and three tests of its own. Its gems go in `vendor/`, and its caches and logs in `/tmp`, so neither ends up among the room's files. Its `Gemfile.lock` is part of the template, so everyone gets the same gems, and `pnpm sandbox:warm rails` can keep them ready.
    - **ASP.NET Core** gets the .NET SDK through room.json's `tools` (about 700 MB, half a minute), so installs must be allowed. `dotnet watch` shows an edit without a restart.
    - **Fixed on the way: no Ruby project with gems written partly in C could install,** and Rails' are (`bigdecimal`, `puma`). The full image had Ruby without its headers, and without Bundler. Both are in it now (`ruby-bundler`, `ruby-dev`, `libyaml-dev`).
    - **Fixed: a Ruby install that broke off halfway counted as done,** as `vendor/bundle` is there from the first gem. The Dev server tab's suggestion now waits for a file made at the end (`detect-app.ts`).
    - **Fixed: a Rails app on SQLite or MySQL went to the room's PostgreSQL instead,** and stopped for want of its gem. Every room has `DATABASE_URL`, which Rails takes over `database.yml`. The suggestion for a project without the `pg` gem leaves it out, and the template's `database.yml` has an address, which wins.
    - Tests: `templates.e2e.mjs` with `TEMPLATES=rails,aspnet` (each in a real room: Start, then a note added and deleted in the preview), `detect-app.test.ts`, `templates.test.ts`. Rails kept warm starts in about a minute, and its form was checked that way. Without that, one processor takes several minutes over its gems: that run got as far as the page, and hasn't been through the form in one go.
  - ⬜ warm Go's, Cargo's and Maven's caches too, and the .NET SDK (they live in the home folder)
- ✅ **Pre-warmed caches** (2026-10-26): a new room from any of the sixteen warmed framework templates starts in 7 to 18 seconds here (it was 15 to 61, after the owner allowed installs), with nothing downloaded and installs left off.
  - `pnpm sandbox:warm` (like building the image; `pnpm sandbox:warm react flask` for some, `--force` to redo) installs each template's packages once, in a clean container of the sandbox image with ordinary internet access, never in a room, and archives what the install made (`node_modules`, `.venv`) in the `cc-<ns>-warm` volume, named by the install command and the dependency files' exact text (`apps/runner/scripts/warm.ts`, `src/warm-cache.ts`)
  - every sandbox sees the volume read-only at `/usr/local/share/cc-warm` (under `/usr`, which the jail lets everything read). Start unpacks the archive matching the room's dependency files before installing, and the Dev server tab offers plain Start once it knows an archive matches. Rooms can't write to it, so no room can plant code in another's packages. A room whose `package.json` or `requirements.txt` differs installs as before.
  - the SvelteKit template runs `svelte-kit sync` before `vite dev` (an unpacked install hasn't run SvelteKit's postinstall)
  - ✅ **fixed on the way:** the preview sent each request through Node's global HTTP agent, which keeps sockets for reuse under one name for every room, so a later request (perhaps for another room) could go down an earlier request's tunnel while its own leaked, and a page loading dozens of modules at once (SvelteKit) had some requests hang. Each request now has its own agent and tunnel, never pooled (`apps/runner/src/preview.ts`); 62 parallel module requests, three rounds, none fail.
  - Tests: `warm-cache.test.ts` (5), `templates.e2e.mjs` with `WARM=1` 16/16 (plain Start from the tab's first answer, installs off; 9 to 19 seconds each), Gin and Axum with installs (112 and 93 seconds: real downloads, and Axum's first build), and preview (19/19), dev (8/8) and runner (23/23) still pass
  - ✅ (2026-10-26) a brand-new room's Dev server tab offers plain Start from its first answer: before the room's sandbox is up, the runner checks the warm volume itself (`WarmIndex` in `warm-cache.ts`: a throwaway container lists it, at most once a minute, in about 0.4 s); `templates.e2e.mjs` with `WARM=1` fails if the tab ever offers to allow installs
  - ✅ the sandbox's file sync now skips what framework dev servers generate (`.svelte-kit`, `.nuxt`, `.output`, `.angular`, `.astro`, `.turbo`, `.vercel`), as it did `.next`, so they don't fill the room's file tree
- ✅ **Tests:**
  - `apps/runner/test/dev.e2e.mjs` (8/8): reads room.json; installs first and skips it on restart; starts its databases; answers through the preview; explains a broken room.json; stops
  - `apps/web/test/templates.e2e.mjs`: as a person would, for all eighteen (6 to 61 seconds each here; a server-rendered page's counter is clicked until it has hydrated): a room from the template, allow installs, Start, then the app works in the preview (the front ends' counters count). Real downloads, 15 to 60 seconds each; each room is deleted after. `TEMPLATES=react,flask` runs some

### F. Kubernetes

Two tracks. Kubernetes for the code people write in rooms, and CodeChatter itself on Kubernetes.

**Track 1: Kubernetes in rooms**
A real cluster normally needs privileged containers. Those can't be given to code from strangers, so this starts unprivileged and grows from there.
- ✅ **Kubernetes playground:** test `apps/runner/test/kubernetes.e2e.mjs` (4/4, through the real runner)
  - **What's in the full image:**
    - `kubectl` and Kubernetes 1.37, plus Helm 4.3, checked against their published SHA-256 sums
    - **KWOK**: a real Kubernetes API server and etcd with simulated nodes, running as ordinary processes inside the sandbox jail, with no network and no privileges
  - **`k8s up`** starts it in about 4 seconds, then `kubectl` and `helm` just work: Deployments roll out, Services get IPs, Helm installs charts, RBAC applies. Pods report Running, but no containers run. `k8s down` stops it.
  - **The "Kubernetes playground" room template:** a README, `demo.sh` (one Run deploys everything), manifests in `k8s/`, and a Helm chart in `chart/`
  - **What it took:**
    - the API server needs an address to advertise in a network-less sandbox (loopback, with the endpoint reconciler off)
    - the cluster starts in its own session, so it outlives the Run or terminal that started it
    - its Go threads count as processes, so rooms on the full image get 2 GB and 1024 processes on this PC (`.env`)
  - a rebuilt image reaches a running room when its sandbox restarts (Ports tab, Restart sandbox)
  - ✅ (2026-10-27) `kubeconform` (v0.8.0) with offline schemas, so manifests can be checked without a cluster: the schemas are made when the image is built, from the OpenAPI spec of the same Kubernetes version the playground runs (`sandbox/image/k8s-schemas.py`: 325 kinds in 2.8 MB, one shared definitions file), strict, so a misspelt field is an error, and nullable where Kubernetes allows it. Both downloads are checked against SHA-256 sums, and the build checks a good Deployment passes and a misspelt `replica` doesn't. The panel's **Check** (next to Apply, and while the playground is stopped too) lists each object in the open manifest with where each mistake is (`/spec/template/spec/containers/0/ports/0/containerPort: got string, want null or integer`); a custom resource is skipped, and text that isn't YAML says so. `kubeconform` works in terminals too.
- 🟡 **Kubernetes panel** (like Lens or VS Code's Kubernetes extension), a room tool (Apps → Kubernetes, for people who can run code):
  - ✅ (2026-10-21) start and stop the playground; workloads (Deployments, StatefulSets, DaemonSets, Jobs, CronJobs, Pods), Services, Ingresses, ConfigMaps, namespaces, nodes and events, with counts, a namespace filter, health and ages, refreshed every few seconds
  - ✅ YAML and describe for any of them, and delete (asked twice); Secrets stay out, so their values never show
  - ✅ apply the open manifest (YAML or JSON) in one click, as it is in the editor; kubectl's own words when it refuses
  - how: `POST /rooms/:id/kube` on the runner (`kube.ts`) runs kubectl in the sandbox's jail, as a Run would, and sums each object up; the API's `/api/rooms/:id/kube` needs Run rights and logs changes in the audit log
  - Tests: `apps/runner/test/kube.e2e.mjs` 22/22 and `apps/web/test/kubernetes-panel.e2e.mjs` 14/14 on the real playground (with Check: a good manifest, misspelt and mistyped fields, a custom resource, not YAML), and the summaries' and the check's unit tests
  - ⬜ logs and port-forward, once workloads are real (pods are simulated in the playground)
- ✅ **Kubernetes-aware editor** (2026-10-28): every YAML file gets completions, hover, checks and formatting (monaco-yaml, which the owner allowed), and Kubernetes manifests get the schemas of the playground's Kubernetes: a misspelt field is a problem ("Property replica is not allowed"), and Ctrl+Space under a Deployment's spec offers its fields. The schema is one file the web app serves (`public/schemas/kubernetes.json`, 1.4 MB, made by `apps/web/scripts/kubernetes-schema.mjs` from the same pinned spec as kubeconform's, checked against its SHA-256): each of the 196 kinds' schemas applies only to a document whose apiVersion and kind name it, so other YAML (Chart.yaml, a workflow) gets nothing from it but suggestions for those two fields, and custom resources aren't errors. monaco-yaml asks for its worker the older way, so it gets a Monaco that makes it as this one wants (`monaco-setup.ts`). Test: `apps/web/test/kubernetes-yaml.e2e.mjs` 5/5; the playground template's manifests check clean
- ⬜ **Real workloads** (after the room network and databases):
  - a per-room virtual cluster (vcluster) on the platform's own cluster, with quotas and gVisor
  - for a single-owner server, an owner-enabled k3s add-on
  - images built from the room's Dockerfile (rootless BuildKit) into a per-room registry, then deployed and opened in the preview

**Track 2: CodeChatter on Kubernetes**
- 🟡 **Helm chart** (`infra/helm/codechatter`, [README](../infra/helm/codechatter/README.md)), 2026-10-10:
  - ✅ **What runs:**
    - an edge (Caddy, the routes of `infra/caddy`, on a LoadBalancer)
    - web, api and collab, with migrations as an init step
    - the runner with `RUNNER_DRIVER=kubernetes`, so rooms are namespaces on the same cluster
    - Postgres, Valkey, Mailpit, and a demo seed Job
    - secrets generated on install and kept on upgrades
  - ✅ **Locked down:**
    - every pod non-root, with a read-only root, no capabilities and seccomp
    - the runner's ClusterRole is only what it does to rooms: it can write Secrets but not read any
    - a ValidatingAdmissionPolicy lets the runner change only `cc-<namespace>-*` namespaces
  - ✅ **Images:** `pnpm k8s:images` builds the app images. Pods pull `latest` again on each start, so rebuilds reach them.
  - **Two fixes it needed:**
    - the auth package now allows a localhost `APP_URL` over plain http in production, since browsers keep Secure cookies there (`isLoopback`, tested)
    - the edge runs a copy of Caddy's binary, because the image's file capability won't start without capabilities
  - **Tested:** installed on Docker Desktop's Kubernetes at http://localhost:8090. Browser suites against it:

    | Suite | Result |
    |---|---|
    | editor | 16 |
    | databases | 15 |
    | installs | 7 |
    | new room | 4 |
    | room people | 5 |
    | search | 23 |
    | docs | 8 |
    | API studio | 7 |
    | diagrams | 7 |
    | canvas | 12 (after a fix: the canvas header kept its toolbar in place while a name was being renamed, so the first click after a rename no longer misses) |
    | templates (all seven) | 8 |
  - ⬜ **Later:**
    - several replicas (collab joined through Valkey)
    - an Ingress with cert-manager and the wildcard preview host
    - CloudNativePG
- ✅ **Kubernetes runner driver** (the owner's priority, 2026-10-09; done 2026-10-10): rooms run on Kubernetes when `RUNNER_DRIVER=kubernetes`; Docker stays the light default for development, and every test runs on both. Built and tested on Docker Desktop's Kubernetes, with the official client (`@kubernetes/client-node`, added).
  - each room is a namespace (`cc-<namespace>-<room>`): deleting the room deletes the namespace, and with it everything the room had
  - K1 ✅ the sandbox as a pod (`kube-sandbox.ts`): non-root, read-only root, no capabilities, seccomp; PersistentVolumeClaims for the workspace and home; the same agent, runs, terminals and preview tunnel over the Kubernetes exec and attach API, behind one exec interface for both drivers (`RoomSandbox`, `ExecHandle`)
    - each room runs as its own user (100000 and up); every exec gets exactly the room's environment (`env -i`) and the room's process limit (`prlimit --nproc`, the agent's processes included, like Docker's PID limit)
    - running out of memory ends the whole pod on Kubernetes 1.32+ (not just the program, as on Docker): the runner notices, waits out the pod status's few seconds of lag, and starts a new pod with the next run; terminals start over
    - tested with a second runner (`RUNNER_PORT=4202 RUNNER_DRIVER=kubernetes SANDBOX_NAMESPACE=kube`, the tests' `RUNNER_URL`): runner 22/23 (network isolation is K2), judge 9/9, dev server 7/8 (databases are K3); on Docker all pass, with a new out-of-memory case in `runner.e2e.mjs`
    - on Kubernetes, databases and package installs answer 501 until K3 and K4; `/healthz` checks the cluster too
  - K2 ✅ the room network as a NetworkPolicy (`room`, made with the namespace before any pod): the room's own pods only, in and out; the sandbox pod has no DNS server, so lookups fail at once (ADR 0007, "On Kubernetes"). `network.e2e.mjs` asks the runner its driver: 11/11 on Kubernetes, 10/10 on Docker; runner 23/23 on Kubernetes
  - K3 ✅ one-click databases as StatefulSets (`kube-databases.ts`): a claim each for the data, and a Service each named after its kind (`postgres`, `mysql`…) that the sandbox finds through `/etc/hosts`; sleeping with the room scales them to 0. `Databases` is driver-neutral now (status, console, tables, backups, loads), over a small driver for each (`docker-databases.ts`). The room's password is in a Secret, in no pod spec or exec request (Mongo's clients take theirs from the environment now, on both drivers). `databases.e2e.mjs` asks the runner its driver: 33/33 on both; runner, dev server (8/8 with its databases), network and judge pass on both
  - K4 ✅ the package proxy as a pod (`kube-egress.ts`), the only one allowed out: its own NetworkPolicy lets it reach the cluster's DNS and public HTTPS, nothing else; the sandbox finds it as `egress` in its `/etc/hosts`; it exits on time, with a pod deadline behind that. Both drivers share a `PackageProxy` interface. The sandbox's relay now gives up on the proxy after 2 seconds, so "no internet" comes at once on Kubernetes too, where the room's policy drops the connection unanswered. Sandbox pods check for a newer image each start (`SANDBOX_IMAGE_PULL=Always`), so `pnpm sandbox:build` reaches the cluster. `egress.e2e.mjs` asks the runner its driver: 24/24 on Kubernetes (real npm, pip, Go, Cargo and RubyGems installs)
  - K5 ✅ every suite on both drivers.
    - **Done:** every runner suite passes on Kubernetes (runner 23, judge, network 11, egress 24, databases 33, dev server 8, every language 26, the Kubernetes playground 4) and on Docker. Getting there fixed:
      - the open-files limit: pods get about a billion, Erlang's VM ran out of memory sizing tables by it, so execs now get Docker's 1,048,576
      - the judge waiting forever on a stream nobody read
    - **Browser suites** against the Helm chart's deployment on Docker Desktop's Kubernetes (`APP_URL=http://localhost:8090`), with no change to the shared dev stack: templates 8/8 (all seven frameworks, with real installs through the proxy pod and Postgres as a StatefulSet), editor, databases, installs, new room, room people, search, docs, API studio and diagrams. Canvas 12/12 on both, after a fix to the canvas header (its toolbar moved when a name changed width, losing the click). The AI suites need an AI provider, which the demo leaves off.
  - later: a pod-level PID limit (Kubernetes sets that per node, hence prlimit); the agent reporting the pod's memory and processes itself, instead of an exec before each run
- ⬜ **Scale and run:**
  - autoscaling (HPA, and KEDA for job queues), Prometheus and OpenTelemetry
  - GitHub Actions building images to GHCR, Argo CD deploying them
- ✅ **Free demo:** the chart installs on Docker Desktop's built-in Kubernetes. Steps are in the chart's README: build the images, `helm install`, open http://localhost:8090 and sign in as test1. Without Helm installed, the full sandbox image's Helm renders it for `kubectl apply`.

### E. GitHub
- ✅ Sign in with GitHub (needs a GitHub OAuth app; see Housekeeping).
- ✅ **Import a repo into a room** (2026-10-21), public or private.
  - New room has a GitHub choice: `owner/name`, `owner/name@branch`, or any GitHub link (`…/tree/branch` too). The room is named after the repository unless you name it, and the rooms list shows the repository.
  - The API downloads one tarball through the GitHub API (`api/src/github`, its own small tar reader), so the sandbox still needs no internet. A room takes at most 3,000 files, 25 MB of text and 100 MB of others, the text first; links and files over 20 MB stay out, and the invite step says what came in and what stayed out. (Text only until 31 December 2026: see "Pictures and other binary files" below.)
  - The files are kept with the room (`room_repos`, gzipped, with the branch and commit) and collab seeds the room from them once, as it does templates. They're the base Source Control will compare with.
  - Private repositories: a personal access token in Settings (a new page; the user menu linked to it already). GitHub checks it when it's saved; it's sealed with AES-256-GCM under a key from BETTER_AUTH_SECRET and never sent back.
  - An "Open in CodeChatter" link: `/new?repo=owner/name` (after sign-in when needed).
  - One import at a time per person; clear messages for a missing repository, a refused token, GitHub's hourly limit without a token, and repositories over 60 MB compressed.
  - Tests: `github-import.e2e.mjs` 16/16 against real GitHub (octocat/Spoon-Knife), unit tests for the tar reader, file picking, token sealing and repository parsing.
- ✅ **Pictures and other binary files, both ways** (2026-12-31). A project's pictures, fonts and large data files used to stay on GitHub, so a site came without its logo, and one added in a room never got there.
  - **In:** an import and a pull bring every file up to 20 MB (`apps/api/src/github/import-files.ts`, `repo-files.ts`). What's text is decided as an upload's is (`asRoomText` in `packages/contracts/src/blobs.ts`), so text over 1 MB comes as a file you can download rather than edit. When a repository is over the room's limits, its code comes before its pictures.
  - **Out:** a commit and Publish send them byte for byte, the same bytes once, three at a time. Up to 300 of them, or 100 MB, go in one commit. If GitHub asks for a pause of up to a minute it's waited for; a longer one is said, and nothing has been committed.
  - **Keys and passwords:** a large text file is kept as a binary one, so the secret scan reads those too before anything is sent.
  - **In the panel:** a changed picture is listed like any file, and opens beside GitHub's (`components/room/editor/blob-diff-view.tsx`, shared with History). When both sides changed one, a pull keeps the room's and says so; Discard takes GitHub's.
  - **Why this way:** the room's copy of its repository uses the marker History had already, so merging, listing and discarding needed almost nothing new (ADR 0009).
  - **Tests:** `apps/api/test/repo-binaries.e2e.mjs` (a stand-in GitHub: byte for byte both ways, another room's file refused, a key in a large file, GitHub's pauses, a server without an object store) and `apps/web/test/repo-pictures.e2e.mjs` in a browser; unit tests in `tar.test.ts`, `blobs.test.ts`, `merge.test.ts` and `room-files.test.ts`.
- ✅ **Source Control panel** (2026-10-21), for rooms made from a repository (activity bar, Ctrl+Shift+G, the palette):
  - the room's changes since the last sync (changed, added, deleted), worked out in the browser against the base the API keeps; each opens as a diff, GitHub's version beside the live file; Discard puts a file back
  - commit and push to the room's branch or a new one, with your own GitHub token, through the Git Data API (a tree on the base commit, a commit, then the branch moved forward only; file modes kept). A branch with commits the room hasn't seen is refused until you pull; so is a commit with conflict markers still in it.
  - pull: the API fetches the branch, the browser merges it line by line (diff3, as git does) into everyone's files as one edit, and conflicts are marked `<<<<<<<` as in git
  - switch branches (once changes are committed or discarded); everyone's view follows a sync through the files document
  - every sync names the base it was made against, so a stale view is refused, and a room syncs one at a time
  - Tests: `apps/api/test/source-control.e2e.mjs` 23/23 against a mock GitHub with real git objects (its own API on :4011), `apps/web/test/source-control.e2e.mjs` 19/19 against real GitHub without a token, and the merge's unit tests (8)
- ✅ **Pull requests** (2026-10-21), in the Source Control view:
  - the repository's open pull requests; one opens in the editor area with its description and each file's diff (both line numbers, added and removed lines marked, binary files noted)
  - review comments on lines, as threads under them, outdated ones at the file's top; comment on any line (a removed line goes on the old side, as on GitHub) and reply, posted with your token, so it's the review GitHub shows
  - open a pull request from the room's branch into the default branch (kept from the import, `room_repos.default_branch`); from the default branch itself the room says to commit to a new branch first
  - Tests: the API suite against the mock GitHub now 34/34 (open, already open, list, files, line comment, reply, a line off the diff), `apps/web/test/pull-requests.e2e.mjs` 18/18 (real Spoon-Knife pull requests read through the API, then the review UI with the room's routes answered in the browser), and the patch parser's unit tests
- ✅ **Webhooks** (2026-10-21): pushes, pull requests (opened, merged, closed, reopened, ready for review) and finished Actions runs posted to room chat as messages from "GitHub", with their links.
  - Turned on in the Source Control view (Activity in chat, for people who manage the room). With a token that can, the webhook is made on GitHub; otherwise its address and secret show once, to add by hand. Turning it on again replaces the secret; off removes the webhook.
  - `POST /api/github/webhooks/:room` takes only deliveries signed with the room's secret (sealed in `room_repos`), about the room's repository; GitHub needs a public address to reach it (docs/deploy.md).
  - Tests: the API suite against the mock GitHub now 43/43 (made with a token, ping, push, bad or missing signature, another repository, a quiet event, reconnect, off, by hand), `apps/web/test/webhooks.e2e.mjs` 14/14 (by hand, a signed push shows in chat with its link), and the messages' unit tests
- ✅ **Export** (2026-10-21):
  - a room that isn't on GitHub shows Publish in the Source Control view (now in every room; Ctrl+Shift+G): a new repository of yours (private unless you say so, named from the room) with exactly the room's files as one commit, and the room is then linked to it, so commit, pull, pull requests and webhooks work there
  - a file as a gist from the palette ("Share the file as a GitHub gist…"), secret unless made public, with its link to copy
  - both use your token (repo and gist scopes; Settings' link asks for both)
  - Tests: the API suite against the mock GitHub (now several repositories, and gists) 52/52, `apps/web/test/export.e2e.mjs` 13/13

## Developer tooling ✅

- **Project subagents** in `.claude/agents/`: code-reviewer, test-writer, ui-auditor (design rules and accessibility), db-migration-reviewer.
- **Project hooks** in `.claude/settings.json` (scripts in `.claude/hooks/`):
  - a shell guard blocks git writes and anything that stops the shared dev stack, and blocks `pnpm dev` when it's already running
  - an edit check flags hex colours in web TSX and broken package.json or tsconfig
  - a session reminder states the house rules
- `pnpm dev:stop` stops leftover dev servers from this repo only.
- **Token use:**
  - `CLAUDE.md` holds the map and rules, so sessions don't re-explore
  - project settings drop unused git instructions and connectors, and cap long tool output
  - one piece of work at a time, in the main session; no parallel agents. Five agents running at once hit the usage limit together and stopped mid-feature.

## Housekeeping (owner actions)

- Add `http://localhost:8080/api/auth/callback/google` to the Google OAuth client. Create a GitHub OAuth App to enable GitHub sign-in.
- Choose hosting: Azure for Students with a college email, or your own PC with Tailscale Funnel. See `docs/deploy.md`.
- ✅ **Security events: the page and its alerts** (2026-12-28). What each event is, and who hears about it: [security-events.md](security-events.md).
  - **One list** (`packages/contracts/src/security-events.ts`): which audit events matter, how much (`securityLevel`), and what to say and do about each (`securityWords`). The page, the notices and the mails all go by it.
  - **Kept** in `security_events` (migration 0031), one row for an audit event, with who looked at it and their note. When the audit log lets go of an event, so does the page. `AuditService.record` hands each event to `SecurityService` (`apps/api/src/security/`), so nothing that's audited can be missed by forgetting to say so.
  - **New in the audit log:** invitations and joining by one, roles changed, webhooks changed, the log's own download, wrong-password locks, sign-ins from somewhere new, two-factor sign-in turned off, new passwords, bans, keys in a chat, text that steers an AI, and pages published. Agents connected were in nobody's log; they're in their person's organisations' now.
  - **From the sign-in library:** `packages/auth/src/account-watch.ts` says what happened, and `account-events.service.ts` writes it in the log of each organisation the person is in and mails them. Signing in doesn't wait for it.
  - **Somewhere new** (`seen-places.ts`): a browser without this account's mark (`known_browser`, from the wrong-passwords limit), and of a kind or on a network not seen in half a year. An address alone changes too often to go by.
  - **Pages published** are written in the live document, which only collab sees: `apps/collab/src/extensions/page-publishing.ts` notices, whatever wrote it, and queues it for the API.
  - **Tests:** `security-events` in `apps/api/test` 36/36 and `security` in `apps/web/test` 20/20 (two people, a phone, light and dark, accessibility); unit tests for the list, the places and the watcher.
- ✅ **Security events, on to a company's own tool** (2026-12-28). How to set it up: [webhooks.md](webhooks.md).
  - **One choice in webhooks**, `security`: whatever has a level on the Security page, and what someone does about it there (`security.handled`, `security.reopened`, in the audit log too, as a dismissed alarm is worth knowing about).
  - **OCSF 1.10.0** (`apps/api/src/webhooks/ocsf.ts`): a Detection Finding for every kind of event, as its classes for accounts were given up in 1.9. Looking at an event closes the same finding. Samples were checked with the schema's own validator: no errors, no warnings.
  - **A header of the receiver's own**, sealed (`webhook-header`, migration 0032). It isn't shown again, it's taken out of the responses that are kept, and it has to be entered again when the address moves to another server: otherwise an admin who can't read it could have it sent to themselves.
  - **What's sent is worked out when it's queued**, for each webhook, and only when one wants it: an organisation without webhooks costs one query. The address and browser go only to webhooks that chose security events.
  - **The Security page** says when no webhook gets them, and when the last one didn't arrive.
  - **Tests:** `security-events` in `apps/api/test` 46/46 (a stand-in tool that wants its header), `security` in `apps/web/test` 25/25, `webhooks-out` 48/48; unit tests for the findings, the header and who gets what.
- ✅ **Alerts on the servers' health** (2026-12-28). Turning it on: [metrics.md](metrics.md). What to do about each: [alerts.md](alerts.md).
  - **New numbers:** whether the API reaches the database, Valkey, the files' storage and the mail server (`server-health.service.ts`, which asks a mail server at most every five minutes), when the last backup finished, mail, webhooks, AI requests by how they ended, security events, locked accounts, saves the database refused, and sandboxes that didn't start.
  - **The backup tells the database** when it's done (`server_state`, migration 0033), so Instance admin → Health shows it too, with mail and the files' storage. A backup of an older database works without that table.
  - **Alerts** (`infra/prometheus/alerts.yml`, and `alerts.production.yml` for what only a real server has: the backups, its own memory, processors and disks). Six kinds are urgent; the rest can wait for the morning.
  - **Alertmanager** (`infra/alertmanager`): its settings are made from the environment as it starts, with the app's own mail server. The mail password and the webhooks' addresses are in files only it can read, because its page shows its settings. One trouble is one message.
  - **On a server** (`infra/compose.monitoring.yaml`, on top of `compose.yaml`): it won't start without a token, a password for Grafana and someone to tell, and its pages open only on the server itself. An alert that's always on goes to a heartbeat address, so something outside notices when it stops.
  - **Found on the way:** collab dropped what it couldn't write, so what was typed while the database was away was saved only if the document changed again before it closed. It now waits in its order, and one document the database refuses doesn't hold up the others (`persistence.ts`, `persistence.test.ts`).
  - **Tests:** `pnpm test:monitoring` runs the production files in throwaway containers (20 checks: an alert to mail over TLS with a password, a webhook, the heartbeat, Grafana's password); every alert has a test of when it comes and when it doesn't; unit tests for the health checks; the backup drill checks that the database is told.
- ✅ **A page for SOC 2** (2026-12-28): [soc2.md](soc2.md). For each of the auditor's criteria, what the product does and what's the company's to do; what an auditor asks for and where it is; what isn't there; and what to do through the year. Each claim was checked against the code or the page that describes it. Checking found one mistake elsewhere: the page for companies promised instance admins a log that only the database has.
- ✅ **Stored files that nothing uses go** (2026-12-28), after `UNUSED_FILES_DAYS` (30; 0 keeps them). A program that draws a chart again and again left every one of them in the store until the room was deleted.
  - `apps/api/src/blobs/unused-files.ts` (which go, and when), `unused-marks.ts` (since when, in Valkey, and nobody losing a file they're just uploading), `unused-files.service.ts` (once a day, on one server). [ADR 0009](adr/0009-binary-files.md) has the rules.
  - **Tests:** `unused-files` in `apps/api/test` 9/9 (the file tree, a page, a page's old version, a checkpoint and a repository each keep theirs; the same bytes uploaded again; something that can't be read stops it), and unit tests. On the development database, none of the 15 files it would let go is named anywhere else in 50,889 rows.
- ✅ **npm scripts and child processes in the debugger** (2026-12-28). Before, only a `.js` or `.ts` file could be debugged, and only its first process.
  - **Starting:** Run and debug lists the scripts of the room's top `package.json` without a `launch.json` (`apps/web/components/room/debug/npm-scripts.ts`), and puts one in `launch.json` when it needs settings. A configuration's `runtimeExecutable` is a program by name (the room's packages first, then the sandbox's) or by its path in the room, never a shell command; what can't be found is explained (`launch.ts`, `apps/runner/src/debug.ts`).
  - **Every process and worker** js-debug reports is followed (`sandbox/image/js-debug-bridge.mjs`): each gets the breakpoints before it runs a line, their threads, frames and variables are numbered as one session, and Stop ends them all.
  - **Several paused at once:** the room stays at the one that stopped first, so nobody is taken away from what they're reading; the rest are marked paused in **Threads and processes**, and come next. A person can look at any of them alone.
  - **Found on the way:** a breakpoint in TypeScript compiled to another folder was never hit, because js-debug wasn't told which folder to look in for the compiled files.
  - In development the bridge is mounted from the repo; a server needs the new sandbox image.
  - **Tests:** `debug-node` in `apps/runner/test` 28/28 (scripts of two commands or without Node, workers, `dist/` to `src/`, two processes paused, Stop), `debug` unchanged, `npm-scripts` in `apps/web/test` 16/16 (two people), and unit tests (`launch.test.ts`, `npm-scripts.test.ts`).
- ✅ **Each person's status** (2026-12-28): Available, Busy, Away or Do not disturb, up to 80 characters and an end.
  - **The rules** are in `packages/contracts/src/person-status.ts`. What's kept (`user_status`, migration 0034) is what someone chose; what it is now is worked out by whoever reads it, so a status ends on time with no job to run and nobody's page open.
  - **Who sees it:** the people with a place in a room together (`apps/api/src/status/status.service.ts`). Someone waiting to be let in doesn't, and an interview's candidate neither sees statuses nor shows one.
  - **Away by itself:** each tab says when it hasn't been used for 15 minutes (`status-keeper.tsx`), and the server puts all of someone's tabs and devices together, whichever server they're connected to.
  - **Do not disturb:** the bell doesn't pop up, and the email digest leaves that person out until it's over. Then they get what's still unread.
  - **On the page** (`apps/web/components/status`): `PresenceAvatar` shows it wherever it's given a `personId`. Each status has a shape of its own, so it isn't told by colour alone, and words for a screen reader. Someone who's just available has no mark.
  - It's in the person's own export (**Your data**), and goes with their account.
  - **Found on the way:** a change that arrived while a page was still opening was lost, and the page showed the old status until it was opened again. An answer that was already on its way is now dropped and asked for anew.
  - **Tests:** `person-status` in `apps/api/test` 22/22, `status` in `apps/web/test` 21/21 (two people, one with a clock moved on an hour), the digest's wait in `notifications` 14/14, and unit tests.
- ✅ **Do not disturb on a schedule** (2026-12-29): in the same dialog as the status, off at first.
  - **What's set:** up to four sets of times, each with the days it begins on and from when to when, or all day, by the clock where the person was. A schedule that leaves nothing of the week is refused.
  - **What it does:** at those times the status is Do not disturb by itself: nothing pops up, and the email about what's unread waits. A status chosen meanwhile holds until those times are over. Others see it begin and end without opening the page again, and are told only when the present or next stretch is, never the schedule.
  - **How:** nothing runs on a timer. `packages/contracts/src/quiet-hours.ts` works out the stretches, also across summer time's changes, the same way for the API, the page and the email's worker. The schedule is in `user_settings.quiet_hours` (migration `0036_quiet_hours`), comes with a person's own export, and goes with the account.
  - **The email digest** passes over people it's quiet for, 50 at a time, so many of them can't hold up everyone else's.
  - **Mended on the way:** when a person's settings had been saved for the email digest alone, the empty editor settings beside it replaced the browser's own.
  - **Tests:** `person-status` 35/35, `notifications` 15/15 and `account-data` 26/26 in `apps/api/test`, `status` 33/33 (two people, one with a clock moved on) and `preferences` 35/35 in `apps/web/test`, and unit tests in contracts and the web app.
- ✅ **AI templates** (2026-12-28): three rooms that start as a working AI project (`packages/workspace-model/src/ai-templates.ts`). They use the room's model through the AI gateway, so there's no key in them, and their READMEs say what to set to run them elsewhere.
  - **Chat with your documents** (Python, FastAPI and OpenAI's library): Markdown, text and PDF, cut at headings, searched by words (BM25) and by meaning, the two put together. A server without an embedding model searches by words alone. Answers name their passages, which are shown under them. The question before counts for half: a second question can lean on it or change the subject.
  - **AI agent** (TypeScript, no packages, so it starts at once): a loop of its own to read and change, not a framework's. Tools say what they take, and one that changes something waits for a yes with all of it on show. It can't leave its folder, links included, and stops after 10 rounds. A mistake goes back to the model as a result.
  - **MCP server** (TypeScript, the SDK's version 2): tools, a resource and a prompt, over standard input and output and over HTTP. `.mcp.json` is there, so the MCP tool lists it from the start.
  - **Found on the way:** the first version searched with the question before and this one as one text, so a new subject was answered from the old subject's document. Tried with a real model (qwen3.5:4b), the agent made up today's date and counted the days from it; it's told the date now, and then picked the right customers and wrote to them.
  - **Tests:** `ai-templates` in `apps/web/test` 28/28 (made in New room, started, used in the preview, each one's own tests run in its sandbox), and `templates.test.ts` (every template can be made into a room).
- ✅ **Evals send what's written** (2026-12-28): promptfoo reads its config as templates, so what it sent wasn't always what the Playground had sent. `{{my-var}}` became `NaN`, `{# a note #}` was dropped, a value starting `file://` was read from that file, a lone `#}` stopped the run, and a prompt with a `/`, a `*` or a quote in it was taken for a file's name. Now only our own variables are written as its (`promptfooConfig` in `packages/contracts/src/evals.ts`), and a copied config is right in the same way.
  - **Tests:** `evals-text` in `apps/runner/test` 6/6: the real promptfoo in the sandbox, with 29 awkward values and 6 awkward prompts, compared with what the Playground would send.
- ✅ **From a trace to a test** (2026-12-28): **Make it a test** on a call in AI calls (`trace-to-test.ts` and `make-test.tsx` in `apps/web/components/room/tools/prompts`). You name it and say what a good answer has, and it says at once whether the answer the call got passes that.
  - **Where it goes:** to the room's prompt that would send just what the call did, with the values the call had. If there's none, the call becomes a prompt, with its last message as `{{input}}`, so the next call from the same code goes there too.
  - **It says first** that everyone in the room will be able to read it, if a long text's middle wasn't kept, if something that looked like a secret was taken out, and if the model asked for a tool, which a test can't give it. A call with a tool's results in it can't be a test, and says so.
  - **Traces** now keep what the model was told first in a long conversation, not only its last 20 messages.
  - **Tests:** `traces` in `apps/web/test` 34/34, and `trace-to-test.test.ts`.
- ✅ **Search by meaning in PostgreSQL** (2026-12-28): a table's rows found by what their text says, in any words.
  - **pgvector 0.8.7** is built in the sandbox image for the same PostgreSQL (`sandbox/image/Dockerfile`) and mounted read-only beside PostgreSQL's own files (`apps/runner/src/pgvector.ts`): on Docker from a volume every room shares, on Kubernetes by an init container. So it stays the official image, and a database a room already had gets it at its next start, with its data. A server with an older sandbox image starts PostgreSQL without it.
  - **Reading a table** (`apps/runner/src/meaning.ts`): the server's embedding model reads a text column, at most 200 rows or 100,000 characters a round, into `<column>_embedding`. The page asks for rounds until none are left, so it can stop at any point, and waits out the room's AI limit. The text goes through the AI gateway like any other, so secrets are hidden from the model.
  - **Never an old meaning:** a trigger empties a row's numbers when its text changes, unless the change brings its own, and the row waits to be read again. The column's comment says which model made it: numbers from two models aren't compared.
  - **Searching** reads every row in order of distance. An index on the column would only have looked at about 40, so pages would have ended early.
  - **On the page** (`meaning-search.tsx`, `use-reading.ts` and `meaning.ts` in `apps/web/components/room/tools/databases`). Adding a column asks for terminal rights, searching for the right to run code, both for the right to use the AI (`apps/api/src/ai/meaning.controller.ts`).
  - A server needs the new sandbox image.
  - **Tests:** `meaning` in `apps/runner/test` 34/34 on Docker, and on a throwaway Kubernetes cluster (k3s) all of it but the API's part; `databases` 58/58; `meaning-search` in `apps/web/test` 29/29 (an owner, a viewer and a runner), `databases-console` 36/36; and unit tests.
- ✅ **An AI agent in Automations** (2026-12-28), n8n's AI Agent: a step that does a task by itself with the tools it's given.
  - **How it works** (`sandbox/image/automation/ai-agent.mjs`): it asks the room's AI through the gateway (the task model, unless the step names another), runs the tools the model asks for, tells it what they gave, and goes on until there's an answer. A tool's mistake is told to the model, so it can try another way. The step fails when its rounds are used up (10, 25 at most), or when the answer doesn't fit its shape twice.
  - **Its tools** are what the flow's author chose, and nothing else: another flow, a data table (looking, and adding when it's ticked), files of the room, and sums worked out exactly. There's no command line or internet among them: a flow that does that one thing is the way. A `.env` is never read, nor a link that leads out of what was named.
  - **Memory:** words that name a conversation, such as an email address. The last messages are kept for 30 days in the sandbox, for every flow that uses the same words.
  - **The answer** can have a shape, a line for each part: `urgent (boolean, required): whether it can't wait`. Information Extractor takes the same lines now, as well as JSON.
  - **Text that tells it what to do** (2026-12-29): the task, what it remembers and each tool's answer are looked through before the model reads them, by the same check as the AI panel's (`steeringIn`), which stays in the API: the step asks through the sandbox's own door (`POST /codechatter/steering`, 600 a minute for a room). What's found goes to the model as a note beside the text, to the step's result, and to Security events (60 an hour for a room at most). A step set to stop there fails instead, and also when the check can't be made. The other AI steps have no tools, so they aren't checked.
    - **Where:** `ai-agent.mjs`, `apps/api/src/automations/room-events.controller.ts`, `room-watch.service.ts`. **Tests:** `ai-agent.test.mjs`, `automation-agent` in `apps/runner/test` (28) and `apps/web/test` (31), `security-events.e2e.mjs` (50).
  - **In the tool:** each tool is a card that says what it still needs (`agent-tools-field.tsx`, `agent-tools.ts`), and a run shows **What it did**: every tool, with what, and what came back. AI steps have an icon of their own on the chart.
  - **From n8n:** its AI Agent becomes this step with its instructions, memory, calculator, workflows as tools and output parser. What doesn't come over is named.
  - **Found on the way:** a workflow imported from n8n that others call couldn't be called here. It now starts on **Called by another flow**, and an error workflow on **Another flow fails**.
  - Servers need the new sandbox image.
  - **Tests:** `automation-agent` in `apps/runner/test` 22/22 (the real engine, with a stand-in model) and in `apps/web/test` 21/21 (an imported agent, its form, a run, both themes, a phone), and unit tests on both sides.
- ✅ **Using a trained model on new rows** (2026-12-28): an AutoML recipe in the Flow used to predict for the rows it learned from, and forget its model.
  - **It's kept.** Building an AutoML recipe writes its model to `~/flow/models/<dataset>.joblib` in the sandbox, with a small note beside it in JSON: what it predicts, from which columns, how well it did on the rows held back, how many rows it learned from and when. The dataset's panel shows that under **Its trained model**. The Flow only ever reads the note, and checks each part of it. The model itself is opened by the recipe that uses it, in the sandbox.
  - **It's used.** **New recipe from this** has a kind called **Use a trained model**: choose the model, and the form says what it learned from and which of those columns the dataset lacks. The new dataset is every row with `predicted_<column>`, and for one of a few values, `how_sure` from 0 to 1. It's a Python file in the project like any other recipe, so dbt trains the model first when it isn't there, and the chart shows both.
  - **Rows it can manage:** values the model never saw, empty values, and a dataset with no rows at all.
  - **Only this** is a new way to build a dataset, from what's there already. **Build this** also builds what a dataset is made from, which here means training again.
  - Where: `kept_model` in `sandbox/image/flow.py`, `FlowModel` in `packages/contracts/src/flow.ts`, and `model.ts`, `new-recipe.tsx` and `dataset-panel.tsx` in `apps/web/components/room/tools/flow`.
  - Servers need the new sandbox image.
  - **Tests:** `flow` in `apps/runner/test` 87/87 and in `apps/web/test` 89/89 (real dbt and FLAML: a model trained, then used on new rows), `sandbox/image/tests/flow_test.py` (notes that are missing, broken or too big), and `model.test.ts`.
- ✅ **Gradle in a room** (2026-12-28), the first part of Android: Gradle projects were recognised, and couldn't be built.
  - **What was wrong, all three found by running one:** Java doesn't read `HTTPS_PROXY`, so Gradle never found the room's package proxy, and its plugins' hosts weren't on the list. conda-forge's Gradle brings Java 27, which Kotlin doesn't know yet. And Gradle starts up to three Java programs, so in a room's usual 768 MB a small Kotlin project was still going after ten minutes.
  - **The room has a `gradle` of its own** (`sandbox/image/gradle`). It reads the version from the project's wrapper, gets it once, checks it against Gradle's SHA-256, and puts it where `./gradlew` looks. It writes `~/.gradle/gradle.properties` with the proxy and settings sized to the room: one Java for everything, and in a small room only its quick compiler and a smaller heap. The same build now takes about two minutes there from nothing, with its downloads. A person's own `gradle.properties` is left alone.
  - **Its releases are on GitHub, which stays closed.** The package proxy fetches them itself ([ADR 0007](adr/0007-room-network.md)): `sandbox/agent/src/gradle.ts`.
  - **Open while installs are:** Gradle's plugins (`plugins.gradle.org`, `plugins-artifacts.gradle.org`), and Google's Maven (`dl.google.com`, `maven.google.com`), for Android's libraries.
  - `"tools": ["gradle"]` in an older room.json now means the room's own. Pipelines run `gradle test`. sbt gets the proxy from `SBT_OPTS`: a Scala 3 project ran.
  - Servers need the new sandbox image.
  - **Tests:** `gradle` in `apps/runner/test` 15/15 (a Kotlin project with its tests, `./gradlew`, what stays closed, a changed checksum, installs off, and the same build in a sandbox of exactly 768 MB and one processor), `sandbox/image/tests/gradle_test.py`, `sandbox/agent/src/gradle.test.ts`, and `detect-app.test.ts`.
- ✅ **The debugger leaves nothing behind** (2026-12-28), found by CI, whose machines are slower than this one:
  - **Stop ends everything.** The debuggers were asked to end the program and closed a moment later, whether or not they'd got round to it. In a room with half a processor, whole trees of npm scripts stayed running, and gdb always left what a C program had started. Everything of a session now has a mark in its environment (`CC_DEBUG_SESSION`), which children get from their parents, and the runner ends whatever has it.
  - **Every request is answered.** When "continue" took a program to its end, js-debug never answered, and the page waited for ever. The bridge (`sandbox/image/js-debug-bridge.mjs`) now answers for a process that's gone, and the runner for a session that's over.
  - **C and C++ programs have an environment.** gdb starts a program with only the settings it's given, so there was no `HOME`, no `PATH` and nothing of the room's `.env`. They go to gdb itself now, and the program gets them from it.
  - **The suite's Go and Java part** stopped at a mistake of its own, which CI, with only the base image, never reached.
  - **Tests:** in `apps/runner/test`, `debug` 55/55 (what's left after Stop, in Python, C, Go and Java) and `debug-node` 29/29, which passed 8 times out of 8 in a room with half a processor (0 of 8 before).
- ✅ **Android apps build in a room** (2026-12-28), the second part of Android:
  - **The SDK waits for a person.** Google asks that someone accepts its licence before the SDK is downloaded. The Dev server tab shows a room with an Android project what's missing, and its owner reads Google's own text there and accepts it. Until then `gradle` stops before downloading anything and says who can accept, and where. Accepting leaves what Android Studio leaves, the licence's hash in the SDK's folder, and Android's Gradle plugin downloads the parts the project asks for. Only the text that was shown can be accepted: if Google changes it meanwhile, it's shown again. Each room accepts for itself, and it's in the audit log (`sandbox.android.accept`).
  - **Where:** `sandbox/image/android.py` (status, the licence, accepting), `apps/runner/src/android.ts`, `sandbox/android` in the API (reading the status takes `room.view`; the licence, `sandbox.network` and an organisation that allows the internet), and `apps/web/components/room/android-sdk.tsx`.
  - **The room's `gradle` knows Android projects.** It says where the SDK is, whatever a `local.properties` from someone's own computer says, and in a room under 1.4 GB it says at once that the room is too small: with 768 MB, a build ran for minutes and then ran out of memory turning libraries into Android's format. Projects with Gradle's configuration cache on build too: Gradle's own permissions for looking inside Java are given to the one Java everything runs in.
  - **A template,** "Split the bill" (`packages/workspace-model/src/android-template.ts`): Kotlin and Jetpack Compose, with unit tests for its sums. Start builds the APK.
  - **Projects are recognised** by their Gradle files (`packages/contracts/src/android.ts`, `detect-app.ts`), also in a folder of a larger repository, as React Native's are.
  - **Measured** in a room of 2 GB and one processor: 13 minutes the first time, with 2 GB or with 1.5 GB, five of them turning the libraries into Android's format, and a minute and a quarter after a change, as the template keeps what Gradle worked out about the project (its configuration cache). The APK is 12.8 MB, the SDK's parts under 500 MB, Gradle's cache 1.3 GB.
  - Servers need the new sandbox image, and 1536 MB or more for the rooms that build Android apps.
  - **Tests:** `android` in `apps/runner/test` (`ANDROID_LICENCE=accepted` for whoever has read the licence: the template built and tested in a room, then again with installs off; without it, everything up to accepting) and in `apps/web/test` 19/19 (the owner and an editor), `sandbox/image/tests/android_test.py` and `gradle_test.py`, `detect-app.test.ts`, `templates.test.ts`, and the routes in `room-rights`.
- ✅ **Larger rooms** (2026-12-28), for work the usual sandbox is too small for:
  - **A second size, where a server offers one:** `SANDBOX_LARGE_MEMORY_MB`, and if wanted `SANDBOX_LARGE_CPUS` and `SANDBOX_LARGE_PIDS` (Helm: `runner.sandbox.large`). A room's owner picks it in the Ports tab, under **Sandbox size**; the sandbox restarts into it, with its files and what it installed. The usual size stays as it was, and it's never larger than the large one in anything.
  - **Rooms made from the Android template** get it by themselves, as LaTeX rooms get the full image. An Android project in a room that's too small says so where its licence is, and who can change it.
  - **Not for demo guests,** whose rooms stay the usual size.
  - **How:** the size is one of the room's settings (`sandboxSize`) and goes to the runner with every call, in the service token, as the image does. `apps/runner/src/room-size.ts` turns it into limits for both drivers. Changing it is in the audit log, the activity list, webhooks and automations (`sandbox.size`).
  - **A fix with it:** a sandbox that was asleep kept the limits it was made with, whatever the server's settings said since. Its size is now part of what's compared when it starts.
  - **Tests:** `size` in `apps/runner/test` 10/10 (the limits read inside real containers: picked, remembered, put back, no longer offered, and a sleeping room after the server's setting changed), `sandbox-size` 11/11 and `android` 22/22 in `apps/web/test`, `demo` and `room-rights` in `apps/api/test`, and `room-size.test.ts`. On Kubernetes only its types and unit tests were checked: there was no cluster to run it on.
- ✅ **Programs count the room's processors, not the server's** (2027-01-01). Found while Rails' gems were installing.
  - **What was wrong:** a container can use one processor and still see all of the server's. `nproc`, Python and Bundler count what they see, and start that much work at once. Node, Java, Rust and .NET read the room's share themselves.
  - **Now** a room's programs are told (`shareEnv` in `apps/runner/src/room-size.ts`), on both drivers and in an interview's hidden tests: `OMP_NUM_THREADS` (which `nproc` answers with, so `make -j$(nproc)` does too, and the maths under numpy and pandas), `PYTHON_CPU_COUNT`, `PYTEST_XDIST_AUTO_NUM_WORKERS`, `CMAKE_BUILD_PARALLEL_LEVEL`, `GOMAXPROCS` (two at least, as newer versions of Go do) and `BUNDLE_JOBS`. A larger room is told its own number.
  - **To say otherwise,** put the same name before the command (`BUNDLE_JOBS=4 bundle install`), or in the room's `.env` for Run and the dev server.
  - **Measured** on a server with 22 processors, compiling ten gems in a container with one: 2 compilers at a time, done in 280 seconds. Before, up to 10 at a time, and not done after 400. The computer was busy, so the times are rough.
  - **Tests:** `size` in `apps/runner/test` 12/12 (asked in a real terminal, in the usual size and the larger one), and `room-size.test.ts`. On Kubernetes only its types and unit tests were checked.
- ✅ **A quiet program keeps running** (2026-12-28), found by an Android build with a step that says nothing for five minutes:
  - **What was wrong:** the API reads a run's output from the runner as it comes, and Node's `fetch` gives up on an answer that's silent for five minutes. So Run stopped any program that printed nothing for that long, a web server nobody visited too. The page was never told: it went on showing the program as running.
  - **Now** the runner sends an empty line every 15 seconds, which every reader skips, for runs and for tests (`stayOpen` in `apps/runner/src/server.ts`). The evals, "When did it break?" and Werk had something like it already.
  - **When the runner does go away mid-run,** the room is told the run is over, and why (`runStart` in `apps/api/src/realtime/events.gateway.ts`).
  - **Tests:** `run-lost` in `apps/api/test` 6/6 (a stand-in runner that dies, stops half way, or is only quiet), a check in `runner` in `apps/runner/test`, and a program that was quiet for five and a half minutes, through the real API: before, no ending ever came.
- ✅ **An Android app on a phone** (2026-12-28):
  - **What it does:** the apps that builds made are listed in the Dev server and Ports tabs, under **Built apps**, with their id, version, size and age. Each can be downloaded. **On a phone** shows a QR code and a link that works for 15 minutes, without signing in. A release build that nobody signed says that phones refuse it.
  - **Which apps:** `build/outputs/apk` of any module, and `build/MODULE/outputs/apk`, which is where Flutter puts them (`sandbox/image/android.py`). Only a file on that list can be asked for, so nothing else in the room can be taken out this way.
  - **The link** (`apps/api/src/sandbox/app-links.service.ts`): 192 random bits, of which Valkey keeps the hash for 15 minutes. It's checked again each time it's opened: whoever made it may still run code in the room, isn't banned, and the room may have public links (not an interview, a demo guest's room, or an organisation without public rooms or people from outside). Making one is in the audit log (`sandbox.android.link`).
  - **The code** is drawn on the page (`apps/web/lib/qr.ts`), so the link isn't sent to anyone else.
  - **Tests:** `app-links` in `apps/api/test` 22/22 (a stand-in runner, a throwaway organisation), `android` in `apps/web/test` 31/31, and `android` in `apps/runner/test` 20/20 with a real build in a room of 1536 MB: the app came out whole, 12.2 MB. That build took 15 to 25 minutes on a busy computer. `qr.test.ts` reads codes of every size back by the standard's own tables, and OpenCV read the one in the browser's picture. It hasn't been installed on a real phone.
- ✅ **Sign-in pages on a slow connection** (2026-12-28), found while testing on an overloaded computer:
  - **What was wrong:** pressing Enter before the page's script had loaded made the browser send the form itself, and the email and password ended up in the page's address: in the history, and in a server's log if it keeps addresses. What was typed before then was also wiped once the script came.
  - **Now** the button waits for the script (`apps/web/components/auth/submit-button.tsx`), what was typed is kept, and all 31 forms outside a room go by POST. The linter refuses one that doesn't.
  - **Tests:** `before-scripts` in `apps/web/test` 15/15, and `sso` 52/52, `org-members` 51/51, `two-factor-replay` 16/16 and `account-data` 10/10 after it.
  - **For development:** changing a file that the editor imports left it blank in rooms that were open, as VS Code's services can start only once. They're kept on the page now (`monaco-setup.ts`).
- ✅ **The Helm chart closes the app's network, and has a metrics token** (2026-12-28):
  - **What:** every part has a NetworkPolicy: what it uses is open, and everything else is refused, in and out. Postgres, Valkey and Mailpit open no connection at all. On by default, with room for an ingress controller, a Prometheus, a database or an AI server of your own. The API, collab and the runner get `METRICS_TOKEN`, made by the chart, given in the values or read from a Secret of yours.
  - **Where:** `infra/helm/codechatter/templates/network.yaml` (one list of who connects to whom, which makes both sides of each policy), `networkPolicies` and `metrics` in `values.yaml`, and the README's "The app's network" and "Monitoring".
  - **Found on the way:** every resource had one label twice, so strict YAML readers refused the chart. The web part never got `PREVIEW_ORIGIN`, so its security policy refused to show a dev server in the room's browser. `helm upgrade --reuse-values` can't take new settings; `--reset-then-reuse-values` can.
  - **Tests:** `scripts/test-helm.mjs --cluster` 47/47 (38 without a cluster): on k3s, stand-ins with the chart's labels try 1,087 connections under each of three charts, and each is allowed or refused as the policies say. The same passed once on Cilium 1.19.1. 22 ways of breaking the chart were all noticed. Not tried yet: the real app with the policies on, and Calico.
- ✅ **A quicker first Android build** (2026-12-29):
  - **Where the time went:** not in downloads. Turning the libraries into a phone's format took most of it (two of them, Compose's Material 3 and Foundation, nearly half), and all that comes of it is 25 MB. It's the same for every room with the same libraries.
  - **Kept ready:** `ANDROID_LICENCE=accepted pnpm sandbox:warm` builds the template once in a clean container and keeps three things in the volume every room can read: Gradle itself, the libraries, and what the build made of them (`apps/runner/scripts/warm.ts` and `warm-gradle.py`). 413 MB in all. A room uses the first two from there, so they don't count towards its disk, and copies the third into its own build cache, because Gradle insists on one it can write to.
  - **In the room** the `gradle` command does it by itself (`sandbox/image/gradle`): for a Gradle from 7.0 on, and only for what's exactly the same, as Gradle names each result after all that went into it. A project that says for itself whether builds are cached is left alone. `./gradlew` finds the kept Gradle too. Any other Gradle project gets the libraries it shares.
  - **Google's SDK isn't in it,** nor what a build makes out of the SDK: those results are recognised by the names in them and left out. Each room's owner still accepts the licence for that room, and whoever warms the server accepts it for that one build.
  - **Rooms keep working while it's warmed again:** libraries are only added, and files are put in place whole.
  - **Measured** in a room of 1.5 GB and one processor, the SDK's download included: 134 seconds, and 190 with other work on the computer. The best time before was 13 minutes. After a change, 86 and 88 seconds.
  - **Tests:** `android` in `apps/runner/test` 21/21 with the licence accepted, on a server that keeps it ready; `gradle_test.py` 27 and `warm_gradle_test.py` 8 (`pnpm test:python`); `warm-cache.test.ts` 6. Needs the new sandbox images. Not on Kubernetes, whose rooms have no such volume yet.
- ✅ **React Native apps in a room** (2026-12-29):
  - **The template,** React Native (Expo): a packing list with its rules apart from its screen, four tests that need no phone, dark and light (`packages/workspace-model/src/expo-template.ts`). **Start** shows its web version in the preview. On a server that keeps the templates' packages ready, that took 16 seconds in a new room, with installs off.
  - **An app for Android phones:** `npm run apk` has Expo make the `android` folder from `app.json`, and builds it. It's listed under **Built apps** like any other, to download or to scan. An app of your own builds the same way. The licence is asked for as in any Android project.
  - **What the room's `gradle` learned** (`sandbox/image/gradle`):
    - React Native builds with Java 17 and no other. Gradle would look for it at an address rooms can't reach, so the command adds it to the room's tools the first time. Gradle itself stays with the room's Java.
    - The C++ compiler's own tool counts the server's processors, not the room's: it started 26 compilers in a 2 GB room, which got nowhere for seven minutes. Projects with C++ now see as many processors as the room has.
    - React Native's bundler and the compiler run beside Gradle, so Java takes less there: a 2 GB room ran out of memory before. With less than 2 GB, it says so at once, and so does the Dev server tab.
  - **Downloads:** Maven Central sends requests for React Native's libraries on to `repo.reactnative.dev`, so that's on the list of registries ([ADR 0007](adr/0007-room-network.md)). It has those libraries alone, and refused an upload.
  - **Projects of your own:** an Expo project starts with its web script when it has what that needs, as a phone can't reach the room (`packages/contracts/src/detect-app.ts`). What C++, Kotlin and Expo leave behind (`.cxx`, `.kotlin`, `.expo`) stays in the sandbox (`sandbox/agent/src/rules.ts`).
  - **Measured** in a room of 2 GB and two processors: 20 minutes for the first build with every download (Google's compiler for C++ alone is a gigabyte), and 92 seconds after a change, with installs off. The app is 24 MB. Google's code shrinker is left out: it takes minutes more, and only an app that's published needs it.
  - **Tests:** `react-native` in `apps/runner/test` 8/8 with the licence accepted (a real build, twice), `expo` in `apps/web/test/templates` with packages downloaded and kept ready, `android` there 21/21 and `gradle` 15/15 after the change to the command, `android` in `apps/web/test` 31/31, `gradle_test.py` 32, and unit tests in contracts, the workspace model (the template's own tests among them) and the agent. Needs the new sandbox images. Not tried: the app on a real phone, and an iPhone build, which takes a Mac.
- ✅ **Quicker first builds of React Native and Flutter apps** (2027-01-01), kept ready on the server as the Android template's are:
  - **What:** `ANDROID_LICENCE=accepted pnpm sandbox:warm` builds all three templates' apps once. Gradle and the libraries are shared. What a build makes of them is kept apart for each kind of app (`builds/android`, `builds/react-native`, `builds/flutter`), as a room copies all of its own kind's. The three take about 2.3 GB.
  - **React Native, measured** in a room of 2 GB and two processors: 490 and 526 seconds for the first build with every download, where it was 20 minutes; 1,098 with much else going on. 101 of its 291 tasks come from what's kept. After a change, 162 seconds, and 536 on the busy computer, for the same tasks; it was 92 when first measured. With one processor, the first build didn't finish in the half hour a run may take.
  - **Flutter** gained downloads, not time: 912 seconds for the first app, as before.
  - **What's left** is mostly C++: 61 files of Expo's own, which Gradle doesn't keep.
  - **After this update, warm the templates again:** the Android template's build from before isn't in the new place, and its first build takes long until it is.
  - **Where:** `apps/runner/scripts/warm.ts` and `warm-gradle.py`, `apps/runner/src/warm-cache.ts`, and the room's `gradle` and `flutter` (`sandbox/image`). Needs the new sandbox images.
  - **Tests:** `react-native` 8/8, `flutter` 13/13, `gradle` 15/15 and `android` 21/21 in `apps/runner/test`, the sandbox's Python tests, and `warm-cache.test.ts`.
- ✅ **Fixed: files lost from a folder that's made again at once** (2027-01-01). Found by React Native's build, as Expo removes `android` and makes it again each time.
  - **What happened:** when a program removed a folder, the runner took the folder off its list of those in the sandbox, but not the folders that were in it. Its next push saw them as folders the room no longer has, and removed them from the sandbox, with whatever the program had put there meanwhile.
  - **Now** they go off the list together (`fromSandbox` in `apps/runner/src/doc-sync.ts`).
  - **Tests:** `doc-sync.test.ts`, and `aFolderMadeAgainKeepsItsFiles` in `apps/runner/test/runner.e2e.mjs` (30/30): a folder made again after eight different waits. Without the fix, it loses files.
- ✅ **Flutter apps in a room** (2026-12-31), with the whole SDK, as its owner asked:
  - **The template,** Flutter: glasses of water counted towards a goal, with its rules apart from its screen, seven tests, dark and light (`packages/workspace-model/src/flutter-template.ts`). Its `android`, `ios` and `web` folders are made by Flutter at the first start, so they fit the version the room gets.
  - **The room's `flutter` command** (`sandbox/image/flutter`): any of Flutter's commands work, and the first one gets the SDK.
    - It's Google's own release, every file of it, unpacked as it downloads and checked against the SHA-256 that Google publishes before any of it runs. A download that breaks off carries on where it stopped.
    - The version is the one the project names (`.fvmrc`, FVM's own file, or `pubspec.yaml`), else a recent one. `flutter upgrade` says to use `.fvmrc`, so everyone in the room has the same.
    - `dart` is put on the room's path too, unless it has one.
  - **The preview changes as someone types.** Flutter reloads when somebody presses `r` in its terminal, and in a room nobody is there to. So the command watches the app's files and tells Flutter once the typing pauses. The open page changes and keeps what was in it. A mistake leaves the last version up.
  - **An app for Android phones:** `flutter build apk`, with Gradle's settings, the SDK's licence and what's missing seen to by the room's `gradle`, as for the other two. In a room of less than 3 GB, what a first build downloads and makes of the build files comes in a Gradle of its own, which ends before the real one starts; the real one lets Flutter compile the app first, while Java is still small. Otherwise Java's 1.2 GB and the compiler's 900 MB meet, and 2 GB isn't enough.
  - **Memory:** 1.5 GB for running and testing, and 2 GB for building the app for phones. In 1 GB the web version took all of it and never answered. In 768 MB seven tests took nearly four minutes, and looking for mistakes ran out. So the command says so at once, and so do the **Dev server** and **Ports** tabs. A room from the template gets the server's larger size, if there is one.
  - **Kept ready on the server:** `pnpm sandbox:warm flutter` keeps the unpacked SDK in the volume that every room can read. A room copies it (Flutter writes in its own folder), which with making the app's folders takes about a minute instead of seven.
  - **Projects of your own** are recognised by their `pubspec.yaml`, and start as the template does. One made for phones alone gets a `web` folder first. Its `android` folder isn't offered as an app of its own (`packages/contracts/src/detect-app.ts`).
  - **Downloads:** `pub.dev` is on the list of registries, for Dart's and Flutter's packages ([ADR 0007](adr/0007-room-network.md)).
  - **Measured** in a room of 2 GB and one processor: seven minutes for the first start with its download, six of them the SDK; 15 minutes for the first app for phones, with every download (29 on a computer busy with other things), and never more than 1.44 GB of memory; 37 seconds after a change (four minutes on that one). The app is 15 MB.
  - **Disk:** the SDK, Google's Android SDK, Gradle and the packages come to about 8 GB in a room that builds for Android, most of it in the home folder.
  - **Tests:** `flutter` in `apps/runner/test` 13/13, with the licence accepted and a real app built twice, and in `apps/web/test` 13/13; `gradle` 15/15; unit tests for the command (`sandbox/image/tests/flutter_test.py`), the template and what the room is recognised by. Needs the new sandbox images. Not tried: the app on a real phone, an iPhone build, which takes a Mac, and Flutter on the Kubernetes driver. The browser suite isn't among GitHub's, as each run would download the SDK.
