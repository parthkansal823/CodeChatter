# CodeChatter v2: the pathway

A real-time collaborative IDE. People code together in the same files, run code in a private sandbox, talk, draw, and get help from AI.

This page is the path from start to launch: the stages in the order they're built, each with its goal and one line per piece.
- **What's left**, in the order it'll be done, and who's doing it: [pending.md](pending.md)
- **How each piece was built and tested:** [roadmap-details.md](roadmap-details.md), by the § numbers given here

**Legend:** ✅ done and tested · 🟡 partly done or in progress · ⬜ not started

Both this page and pending.md are updated after every finished piece.

## Where we are (2027-01-01)

The app works end to end: people edit, run, debug, talk, draw and use the AI together in a room, companies can manage their teams, and interviews run live or unattended. The first version (v1) is retired. What's left before launch is the owner's: hosting.

**Happening now**
- **A check of the whole code** for mistakes and ways round the rules, by hand and with every tool the project has. Each one found is fixed, with a test that failed before.
- **Small pieces from [pending.md](pending.md),** one after another.

**Next, in this order**
1. **Phone apps in a room:** an emulator beside the code, on servers that can run one.
2. The other improvements in [pending.md](pending.md), one at a time.
3. At the very end, a video explaining every feature (step 12).

**Waiting for the owner**
- Choosing hosting, and legal advice before real candidates are recorded.

**Finished lately**

| When | What |
|---|---|
| 1 Jan | Find a package and add it with one click, from the Dependencies tool. It says what to know first: a name that's nearly another's, known problems, a version out since yesterday. One that's reported as harmful can't be added ([guide](user-guide.md#packages)) |
| 1 Jan | Fixed: programs in a room counted all the server's processors. Installing Ruby's gems in a room with one started a compiler for each of the server's, and took far longer for it |
| 1 Jan | A page of Docs and an interview's report can be printed or saved as a PDF, on white paper whichever theme you use ([Docs](user-guide.md), [reports](interviews.md#the-report)) |
| 1 Jan | Fixed: opening a page of Docs added an empty line to it, each time, since 19 November. Lines it has added are still there: delete them as any other |
| 1 Jan | `cc` and the REST API take pictures, PDFs, fonts and other files that aren't text, both ways ([guide](api.md#pictures-and-other-files-that-arent-text)) |
| 1 Jan | "When did it break?" in one click, beside a Run or a test that has failed: it finds the edit by itself ([guide](user-guide.md)) |
| 1 Jan | Fixed: Run tests refused inputs over 128 KB, and could call a long answer, or one in Hindi, wrong when it was right |
| 1 Jan | Two new templates: Ruby on Rails, with a database and tests, and ASP.NET Core on .NET 10. Rails and other Ruby projects of your own install now too: the sandbox lacked what building their gems takes |
| 1 Jan | A React Native app's first build takes about 9 minutes instead of 20, on a server that keeps its libraries ready ([how](deploy.md)) |
| 1 Jan | Fixed: a program that removes a folder and makes it again at once, as a build does, could lose files it had just put there |
| 1 Jan | `cc run` shows a command's output as it prints, and Ctrl+C stops it in the room too. The REST API does the same with `"live": true` |
| 1 Jan | The AI's agent stops to ask when one task has used as many tokens as you let it, and shows how many it has used |
| 1 Jan | The mock server in API Studio: several examples for a request, such as an error beside the good answer, and answers that wait, to see a page's loading state |
| 1 Jan | A repository's pictures, fonts and other files that aren't text come into the room with its code, and go back to GitHub with a commit. A changed picture is shown beside GitHub's |
| 31 Dec | A pipeline can run its tests over several versions of a language, such as Python 3.10, 3.12 and 3.13, each with its own output, without changing the room's own ([pipelines](pipelines.md#several-versions-of-a-language)). That was the last piece of Pipelines |
| 31 Dec | Our own servers run locked down in the production Compose file, as in the Helm chart: a system they can't write to and no special rights |
| 31 Dec | Deleted files: Undo, a list to put them back from for 30 days, and then they go for good, so a room doesn't get slower with everything ever deleted in it. And edits are saved once in the database, not twice |
| 31 Dec | A mock server in API Studio: each saved request can have an example response, and one switch gives them all an address, so a frontend can be started before its backend |
| 31 Dec | The check of the whole code, seventh part: output nobody reads no longer fills the servers' memory, one large download doesn't hold up the rest of a room, and a slow one arrives whole ([the list](security.md#the-check-of-the-whole-code)) |
| 31 Dec | The check of the whole code, sixth part: a page in the preview can't take the room's screen down any more, and the room's browser reads pages with odd forms and cookies ([the list](security.md#the-check-of-the-whole-code)) |
| 31 Dec | API Studio signs in with OAuth 2.0: a program's own token, or each person's, got in a window of their browser and kept in their tab. And a server in the room gets the `Authorization` header it's sent, from API Studio and from a page in the preview, so apps that sign in with a token work there |
| 31 Dec | The check of the whole code, fifth part: no large request, message, text or page can keep the servers from everybody else any more, and one person has a share of them ([the list](security.md#the-check-of-the-whole-code)) |
| 31 Dec | Flutter apps, with the whole SDK: a template and projects of your own, whose web version changes in the preview as you type and keeps what was in it, and which the room builds into an app for Android phones |
| 31 Dec | The check of the whole code, fourth part: looking at a room's data no longer reaches files outside its project, and guests are counted for each network ([the list](security.md#the-check-of-the-whole-code)) |
| 31 Dec | A message that an automation or someone's own agent posts in the chat notifies whoever it names |
| 31 Dec | Your own favourite automations, first in the list; the instance admin's log as a CSV; the "New to rooms?" card, put away once for all your devices; and each app's page with its icon in its group's colour |
| 29 Dec | The check of the whole code, third part: no message, and no number of files, can stop a server for everyone, someone who's removed while their page is connecting is out at once, an automation turned off while it starts stays off, and a slow sandbox no longer holds up other rooms' schedules ([the list](security.md#the-check-of-the-whole-code)) |
| 29 Dec | The check of the whole code, second part: a candidate can't look back at how their interview was prepared, someone who has left an organisation can't open its candidates' results, and a sign-in link can't send you to another site ([the list](security.md#the-check-of-the-whole-code)) |
| 29 Dec | A page published to the web can have an address of your choosing, such as `/p/acme/team-handbook`, beside its long link |
| 29 Dec | An automation's AI agent points out text in what it reads that tells an AI what to do, and the step can be set to stop there |
| 29 Dec | The check of the whole code, first part: a preview's address no longer reaches debuggers, kernels or an automation's keys, and no room can stop the runner or keep the API busy with an odd answer ([the list](security.md#the-check-of-the-whole-code)) |
| 29 Dec | Code tours: Undo for a removed stop or tour, a stop put on other lines when its own are gone, and tours in and out as files, also for VS Code's CodeTour |
| 29 Dec | Formulas in the AI's answers are drawn, in the AI panel, Werk and the Prompt Playground |
| 29 Dec | Part of a page pasted into another room brings its pictures along, if you can see the room it's from |
| 29 Dec | API Studio's saved requests go out as Postman's files: everything, or one folder. An organisation's export has them too |
| 29 Dec | Do not disturb on a schedule: choose the days and times, such as every night from 22:00 to 08:00, and it begins and ends by itself |
| 29 Dec | Instance admins have a log of the server's own: what admins did, what happened to accounts, and which addresses locked accounts by guessing passwords. It has filters, and nothing of what organisations do in their rooms |
| 29 Dec | React Native apps: a template with Expo whose web version runs in the preview, and which the room builds into an app for Android phones. Projects of your own build the same way |
| 29 Dec | The first build of an Android app takes two to three minutes in a room, where it took a quarter of an hour: the server keeps the template's libraries ready, already in a phone's format ([how](deploy.md#first-deploy)) |
| 28 Dec | Turn a frame of a design into code: the AI writes a React component or a web page from what's drawn, beside the design's picture, to change and save as a file |
| 28 Dec | On Kubernetes, each part of the app reaches only what it uses: the databases connect to nothing, and rooms and the app never meet. The chart also has a token for your own Prometheus ([how](../infra/helm/codechatter/README.md#the-apps-network)) |
| 28 Dec | On a slow connection, what someone types on the sign-in pages before the page is ready is kept, and can no longer end up in the page's address, a password among it |
| 28 Dec | An Android app built in a room is listed there, to download or to get onto a phone by scanning a code. The link lasts 15 minutes |
| 28 Dec | A program that prints nothing for five minutes keeps running. It used to be stopped, a web server nobody visited too, and the page went on showing it as running |
| 28 Dec | A room's owner can pick a larger sandbox, on a server that offers one, for work that needs more memory. Rooms made from the Android template get it by themselves |
| 28 Dec | Android apps build in a room: a Kotlin and Jetpack Compose template with tests, and Google's SDK, downloaded once the room's owner has read and accepted its licence |
| 28 Dec | Stopping the debugger ends everything the program started, in every language; before, some of it could stay running in the room. C and C++ programs get the room's `.env` in it, as they do from Run |
| 28 Dec | Gradle projects (Java, Kotlin) build in a room, in the version they ask for and in the usual 768 MB, where a build used to never end. Scala's sbt downloads its packages too |
| 28 Dec | The Flow keeps the models it trains, and uses them on new rows, saying how sure it is of each |
| 28 Dec | An AI agent as a step in Automations: it does a task by itself with the tools you give it (other flows, data tables, files, sums), remembers a conversation, and answers in a set shape. Agents imported from n8n become it |
| 28 Dec | Search by meaning in the room's PostgreSQL: rows are found by what their text says, in any words, and the room's own code can use the same column |
| 28 Dec | A call to the AI becomes a test in Evals: what went wrong once is checked from then on. Evals also send the model exactly what's written now, whatever is in it |
| 28 Dec | Three templates that start as a working AI project, on the room's own AI: chat with your documents, an agent that asks before it changes a file, and an MCP server |
| 28 Dec | Your status: Available, Busy, Away or Do not disturb, with a few words and an end. It's on your picture for everyone you share a room with, Away comes by itself, and Do not disturb stops pop-ups and holds the email about what you missed |
| 28 Dec | The debugger starts an app by its npm script, and breakpoints work in every process the script starts. It also runs a file with `tsx` or another program, and stops in TypeScript that's compiled first |
| 28 Dec | Pictures and files that nothing in their room has used for 30 days are deleted from the store. What History could bring back stays |
| 28 Dec | A page for a SOC 2 audit: for each criterion what the product does, what's the company's to do, and where an auditor finds it ([soc2.md](soc2.md)) |
| 28 Dec | The server watches itself: mail, Slack or Discord when a service is down, the disk is full, a backup is missing or somebody is guessing passwords, with what to do about each ([alerts.md](alerts.md)), and dashboards ([metrics.md](metrics.md)) |
| 28 Dec | What's typed while the database is away is saved once it's back. Before, it was lost if the document closed first |
| 28 Dec | Security events go on to a company's own security tool (Splunk, Datadog, Elastic) as they happen, in OCSF, the shape those tools know ([webhooks.md](webhooks.md)) |
| 28 Dec | Settings, Security: an organisation's owners and admins see what's worth a look (wrong passwords, new devices, keys that got out, loosened rules), are told about it, and get an email at once for what can't wait. Everyone hears about sign-ins and changes to their own account ([security-events.md](security-events.md)) |
| 28 Dec | A file that tells the AI what to do is pointed out, and the agent then asks before each step. What's in a file can't pass for the person's words, and an answer's links can't carry the room's code out ([ai-security.md](ai-security.md)) |
| 28 Dec | Eleven more tools check the project: made-up inputs, scans of the code, its packages and every commit, attacks on the running app, many people at once, and checks of the tests themselves. They found 16 mistakes, all fixed ([testing.md](testing.md)) |
| 28 Dec | Docs has diagrams (Mermaid), formulas, pictures and code that runs in the sandbox, and pages come in and go out as Markdown |
| 28 Dec | Formulas are drawn everywhere they're written: Docs, a README's preview, interview questions and notebooks |
| 28 Dec | Git in the sandbox works with repositories in folders too: a room with `web/` and `api/` as two repositories has each one's changes, branches and history |
| 28 Dec | A script in API Studio can send requests of its own (`pm.sendRequest`), to fetch a token first, say; the console lists each one |
| 28 Dec | A page in Docs can be published to the web: anyone with its link reads it as it is then, with keys hidden. Before, the link didn't open |
| 27 Dec | People with an address at a company's own domain can join its organisation without an invitation, if its owner lets them |
| 27 Dec | API Studio sends forms with files, connects to WebSockets, and shows server-sent events as they come |
| 27 Dec | Automations and pipelines that start when files change no longer miss changes after a reload; and with gVisor, databases and runs come back at once |
| 27 Dec | Demo guests and a fresh database's seed work again: single sign-on had broken both for some hours |
| 27 Dec | An organisation's export has everything made in its rooms: pages, whiteboards, designs, diagrams, tasks, comments, tours, saved requests and prompts |
| 27 Dec | Pipelines keep the files a run makes, to download; stages can run only when something's so; and CI or a script can run one with `cc pipeline` |
| 27 Dec | SCIM: a company's directory (Okta, Entra ID) adds its people here and takes them out at once, and one of its groups can be the admins |
| 27 Dec | Someone who leaves an organisation, or is taken out of it, is out of its rooms at once, and a room only they owned gets a new owner |
| 27 Dec | Pipelines: a room's checks, tests and builds, stage by stage, by hand, on a schedule, after a commit, when files change or from the chat |
| 27 Dec | Single sign-on: an organisation's people sign in with its own accounts (Okta, Entra ID, Google Workspace, Keycloak), and it can ask for nothing else |
| 27 Dec | A room can't fill the server's disk: past its limit it stops, and opens only to be cleaned up |
| 27 Dec | Signing out a device, from there or another, ends its video call and its previews too |
| 27 Dec | Interviews' questions, answers, test runs and notes are encrypted too, and webhooks' addresses |
| 27 Dec | Images, files and interview recordings are encrypted in the object store, and the sandbox runner no longer has its keys |
| 27 Dec | A key written in code, chat, a comment or a room going public is pointed out before it gets out, and moves to `.env` in one click |
| 27 Dec | Code, chat and keys are encrypted in the database: a stolen copy or backup can't be read, and the key can be changed while the app runs |
| 27 Dec | No AI is shown a key or password: each is swapped for a mark on the way out, and put back when the AI edits its file |
| 27 Dec | The AI's agent can work by itself: read, run and change files without asking, fix what fails, and stop when it's going round in circles |
| 27 Dec | The cutover from v1: its code is gone from the repository (git's history has it), and v2 starts fresh |
| 27 Dec | Guessing at one account's password stops after ten, from however many addresses, without keeping its owner out |
| 27 Dec | Packages with published security problems updated: none rated high is left |
| 27 Dec | The security review before launch: every way in tried as an attacker would, six problems fixed |
| 27 Dec | gVisor: a server can run rooms' code behind a kernel of its own, on Docker or Kubernetes |
| 27 Dec | "Why is this code here?": who wrote a line, when, whether an AI did, and what was said in chat around then |
| 27 Dec | An organisation can have rooms nobody uses deleted, after telling their owners |
| 27 Dec | "When did it break?": the edit after which a command stopped working, whose it was and what it changed |
| 27 Dec | Exporting an organisation as one zip, for its owners |
| 27 Dec | An organisation's own AI account: its provider, model and key for its rooms |
| 27 Dec | A new sandbox no longer hangs when Docker loses its connection |
| 26 Dec | A monthly limit on an organisation's sandbox hours |

### Every step at a glance

| Step | State | What's left |
|---|---|---|
| 1 · Foundations and live editor | ✅ | |
| 2 · Sandbox: run, terminal, preview | ✅ | |
| 3 · A full IDE | 🟡 | An Android emulator, extensions from Open VSX, more for Kubernetes |
| 4 · AI copilot and agent | 🟡 | The agent's own typeface; a model for searching in an organisation's own AI account |
| 5 · Workspace suite | 🟡 | Chat channels and threads; more in Docs, API studio and the canvas |
| 6 · Collaboration tools | ✅ | |
| 7 · Pro editing | ✅ | Pushing from the sandbox's git |
| 8 · Teams and admin | ✅ | SAML, plans and billing, if they're wanted |
| 9 · Automations and platform | 🟡 | Forms, OAuth for services; browser sign-in for MCP |
| 10 · Hardening and launch | 🟡 | Deploying, when the owner chooses where; traces |
| 11 · Interviews and assessments | ✅ | |
| 12 · Recruiter kit | 🟡 | A GIF and the video |
| 13 · Advanced features | 🟡 | Suggestion mode, room branches, an AI team, classroom mode |

---

## Step 1 · Foundations and live editor ✅

*Goal: one shared editor that several people type in at once, with accounts and rooms.* Details: §1.

- ✅ Monorepo (pnpm, Turborepo), TypeScript throughout; local infrastructure with one command (Postgres, Valkey, Mailpit, S3, Caddy)
- ✅ Database schema and migrations (Drizzle)
- ✅ Better Auth: email and password with verification, password reset, two-factor sign-in step; Google and GitHub sign-in; real email
- ✅ NestJS API: rooms, members, invite links, audit events, Problem+JSON errors, health checks
- ✅ Hocuspocus (Yjs) with Postgres persistence and Valkey scale-out; the room's file tree in Yjs
- ✅ Next.js app: black, white and orange design, light and dark; landing page with a live typing demo
- ✅ A friendlier look: layered surfaces, colours that tell kinds of thing apart, code in colour, a first-time guide in rooms, empty states that say what to do, and a room that fits a phone
- ✅ Dashboard, rooms from templates, join by code or link; the room IDE; room chat
- ✅ Works from a phone on the same Wi-Fi; production Docker images and compose with HTTPS, and the AI's settings

## Step 2 · Sandbox: run, terminal, preview ✅

*Goal: run real code safely, together.* Details: §2.

- ✅ A sandbox container per room, with a file-sync agent inside, and a runner service
- ✅ Run button with shared output and input, limits, and the latest edits always used
- ✅ Shared terminals; static and dev-server previews; ports and resources panel
- ✅ Competitive-programming helper (samples, ✓/✗ diffs); Python notebooks
- ✅ Network switch for package installs (owner only, audited, times out)
- ✅ Tools plug-in point; room documents; rooms can't read each other's files
- ✅ Runner and browser end-to-end tests in their own room (E2ETST)

## Step 3 · A full IDE 🟡

*Goal: what VS Code users expect, in the browser.* Details: §14.

- 🟡 **Editor at VS Code level** (§14 A):
  - ✅ command palette, command centre, Quick Open, breadcrumbs, Outline
  - ✅ multi-cursor, folding, sticky scroll, format on save, snippets, Emmet
  - ✅ split and grid editors, compare files, Markdown preview, Zen mode
  - ✅ file previews, including images, PDFs, fonts, audio and video
  - ✅ IntelliSense for Python, C/C++, Go, Java (TypeScript in the browser); Problems and Check all files
  - ✅ formatters; a shared debugger for Python, C/C++, Go, JavaScript/TypeScript and Java
  - ✅ personal settings synced to your account, Vim and Emacs keys, themes, tasks and `launch.json`
  - ✅ npm scripts in the debugger, with every process they start
  - ⬜ one shared Java language server, extensions from Open VSX
- ✅ **Every language** (§14 B): 26 languages in the full image, 20 more fetched the first time a room needs them, any other by a command of the room's own; frameworks recognised from their files
- ✅ **Room network** and **Docker housekeeping**: isolation, package installs, cleanup
- ✅ **One-click databases** (§14 D): Postgres, MySQL, MariaDB, MongoDB, Redis; SQLite and DuckDB files; rows to sort, filter, follow and edit, a query editor that knows the tables, queries from the AI, a diagram
- 🟡 **Frameworks** (§14 C): `room.json`, the Dev server tab, over 30 templates, those of 20 web frameworks starting in one click, warmed caches
- 🟡 **Phone apps:** Kotlin, React Native and Flutter apps built in the room, once its owner has accepted Google's licence for the Android SDK, and put on a phone by scanning a code. An emulator ⬜
- 🟡 **Kubernetes** (§14 F): the playground, the panel, a Kubernetes-aware editor, the Helm chart, a Kubernetes runner driver and a free demo
- ✅ **GitHub** (§14 E): sign in, import, source control, pull requests, webhooks, export
- ✅ **Deleted files:** Undo, put back for 30 days, or deleted for good
- ✅ **A tidier room** (§1): the apps under one Apps list, pinned ones in the bar, and a shorter title bar
- ✅ **The room's browser** (§2): a dev server's page beside the code, with DevTools (Console, Network, Elements, Performance, SEO, storage), click to code for React, Vue, Svelte and plain HTML, and Google's Lighthouse

## Step 4 · AI copilot and agent 🟡

*Goal: help that understands the room.* Details: §4.

- ✅ Provider router: Ollama (local, free), Claude, any OpenAI-compatible server; an organisation's own provider and key for its rooms
- ✅ AI panel: streamed answers with context chips and images. Modes: assistant, explain error, tutor, mock interviewer, complexity, screenshot to code, edit, agent, room summary (which can be posted to the chat), project review
- ✅ Inline completions; AI edit with review; Explain this error and Fix
- ✅ The agent plans and proposes steps that wait for approve or skip, or carries them out by itself as far as you let it: it fixes what fails, and asks before what matters
- ✅ Text in a room that tells an AI what to do: it can't pass for the person's words, it's pointed out, and nothing it asks for happens without a yes ([ai-security.md](ai-security.md))
- ✅ AI diagram: a Mermaid diagram drawn from the open file, a selection or a description
- ✅ The AI works out how a project starts, and fills in the Dev server's form for you to check
- ⬜ The agent's own typeface
- ✅ Usage: token counts, per-person limits, and an organisation's monthly budget

## Step 5 · Workspace suite 🟡

*Goal: Notion, Obsidian, Postman, Figma and Slack features inside the room.* Details: §13.

- 🟡 **Docs** (like Notion): block editor with toggles, blocks moved by dragging or the keyboard, diagrams, formulas, pictures and code that runs, page tree, templates, comments, history. A page can be printed or saved as a PDF, and published to the web for anyone with its link to read
- 🟡 **Knowledge base** (like Obsidian): links, graph view, organising, code links
- 🟡 **API studio** (like Postman): collections, request builder, environments, tests, scripts before sending and after the response (Postman's `pm`, with `pm.sendRequest`), OAuth 2.0, a cookie jar on each person's device, a mock server, forms with files, WebSockets and server-sent events, cURL, OpenAPI and Postman import, snippets with axios
- 🟡 **Design canvas** (like Figma): multiplayer vectors, layers, groups, components, shared colour and text styles, auto layout, export, CSS handoff, code from a frame
- 🟡 **Diagrams** (draw.io): edited together live, in the app's look, with export. Production hosting ⬜
- 🟡 **Messaging** (like Slack): room chat unread tracking and search ✅, each person's status with Do not disturb, also on a schedule ✅; channels, threads, huddles and bots remain
- ⬜ **Across the suite:** one command bar, one permissions model, AI everywhere

## Step 6 · Collaboration tools ✅

*Goal: what makes it a room, not just an editor.* Details: §5.

- ✅ Whiteboard; Mermaid flowcharts with a live preview; shared and private notes with a focus timer
- ✅ Video and voice (LiveKit), with screen sharing, and TURN over TLS on port 443 for networks that only allow HTTPS
- ✅ GitHub import, commit, push and pull requests
- ✅ Files: upload, folder upload, zip import and export, and **binary files** in S3 (images, PDFs, fonts, data)
- ✅ Notifications: inbox, email digest, room activity
- ✅ Public rooms: explore, read-only visits, fork

## Step 7 · Pro editing ✅

*Goal: the tools professionals rely on.* Details: §6.

- ✅ Language servers in the sandbox; time travel (checkpoints and restore); inline comment threads
- ✅ Search and replace; split and diff editors; follow and present mode; palette and shortcuts
- ✅ Secret scanning before a push
- ✅ Source control: the GitHub API way, and **real git in the sandbox** (stage, commit, branches, history, for the room's repository and any in its folders; push to a remote ⬜)

## Step 8 · Teams and admin ✅

*Goal: what an organisation needs.* Details: §8.

- ✅ Organisations: teams, members, invitations
- ✅ Managing a room's people: approve, decline, remove, change roles, leave, and an invite link from Share; more than one owner, and handing a room over. Rights changing closes what the person has open
- ✅ Settings: profile, password, two-factor (each code works once), active sessions; and preferences: the theme, the editor's settings, the email digest, and the ways to sign in
- ✅ Audit log with filters and CSV export
- ✅ Security events: what's worth a look, with what to do about it, told to the owners and admins, and by email at once for what can't wait
- ✅ Policies: an organisation requires two-factor sign-in, or turns off guests, public rooms, the AI, or the internet, for all its rooms
- ✅ Room roles for interviews (interviewer, candidate)
- ✅ An organisation's export, for its owners: one zip with its members, rules, usage and audit log, and the rooms they can open: files, chat, pages, drawings, tasks and the rest. The others are listed by name only
- ✅ Rooms nobody uses deleted after a time the organisation sets, off unless it's chosen: owners are told 14 days before, and opening a room keeps it
- ✅ Single sign-on with OpenID Connect: a domain proved by DNS, members who sign in this way only, and sign-ins that end on time
- ✅ Joining without an invitation, for people with an address at the organisation's proved domain, when an owner allows it
- ✅ Leaving an organisation takes someone out of its rooms too, closes what they have open there, and gives a room only they owned to the longest-standing owner
- ✅ SCIM: people added and taken out by the company's identity provider, and its group for the organisation's admins
- ✅ Instance admin: users (ban, sign out everywhere, admin or not), every room, the services' health, and the server's own log
- ✅ Usage: runs, time running, sandbox hours and AI tokens by day, room and person, as CSV too, with a monthly AI budget and a monthly limit on sandbox hours: both warn the admins at 80%, then the AI pauses, and stopped sandboxes don't start

## Step 9 · Automations and platform 🟡

*Goal: CodeChatter as a platform others build on.* Details: §9.

- ✅ Outgoing webhooks: signed, retried, with a delivery log, leases and retention
- ✅ Dependency alerts from OSV, in a side tool, and packages added and updated from it with one click
- 🟡 **Automations** on Activepieces' real engine (MIT), in each room's sandbox, with an n8n-like chart lit up by real runs:
  - ✅ the editor: adding a step anywhere, undo, data mapping, routers, notes on the chart, several steps at once
  - ✅ starting a flow: a webhook, a schedule, something happening in the room (a file, a failed test, a commit, a chat command), or a service's new items
  - ✅ steps: n8n's built-in ones for data, files, data tables, AI steps, waiting for a time or an approval, and CodeChatter's own (run a command, ask the room's AI, post to the chat)
  - ✅ trying things: one step on its own, pinned data, running from a chosen step, carrying a failed run on
  - ✅ running for real: with nobody in the room, error flows, flows calling flows, timeouts, versions, tags, and Insights
  - ✅ connections and variables, sealed; the internet only for the services the owner turns on
  - ✅ 196 examples for coding (93 run here), and importing n8n's workflows
  - ✅ an AI agent step: other flows, data tables, files and sums as its tools, with memory and an answer in a set shape
  - ⬜ forms, signing in to services with OAuth, services calling in, more services' pieces
- ✅ Public REST API and the `cc` tool: a room's files in a folder of your own, kept the same both ways, and its commands from a terminal or CI
- ✅ Pipelines, Jenkins-style: stages and side-by-side steps in a file, live output, a question before a stage, starting by themselves, and told when they fail
- ✅ Files kept from a pipeline's run, stages with conditions, and pipelines run from CI with `cc`
- ⬜ Browser sign-in for the MCP server

## Step 10 · Hardening and launch 🟡 ← now

*Goal: safe, observable and tested enough to run for real.* Details: §10.

- ✅ Load test: 500 live connections, p95 under 150 ms, across several processes
- 🟡 Operations: Prometheus metrics, Grafana, nightly backups, and alerts that reach someone ✅; traces ⬜
- ✅ GitHub Actions CI: lint, types, tests, image builds, vulnerability scan (green on GitHub)
- 🟡 End-to-end tests in CI: over 200 suites, on three machines side by side, with the security checks and rooms on gVisor beside them. Each run is read after a push, and what it finds is fixed before anything else is called done
- ✅ Testing and security checks: made-up inputs, API fuzzing, scans of code, packages and every commit, attacks on the running app, load with the data counted, and mutation tests ([how to run them](testing.md))
- ✅ Browser security: a nonce-based security policy, previews in a sandboxed frame, access that really ends when a room goes private or is deleted
- ✅ Accessibility: no axe violations across the app; Lighthouse 90+ on the marketing page
- ✅ Limits on the whole API, per person and per address; a test that tries every API route as a stranger, an outsider and a viewer
- ✅ Documentation for using, running, securing and building it, checked against the code (`docs/README.md`)
- ✅ Disk space: a limit for each room, and a guard for the server's own disk
- ✅ Sandbox security: rooms' code can run behind gVisor (`SANDBOX_RUNTIME`, off until a server has it)
- ✅ No AI is shown a room's keys and passwords, whichever way it's asked ([why and how](adr/0012-secrets-and-ai.md))
- ✅ Code, chat, interviews and keys encrypted in the database, and files and recordings in the object store, with keys of its own for each room ([why and how](adr/0013-encryption-at-rest.md))
- ✅ Warnings as a key is about to get out, with "Move to .env"; programs get the room's `.env`; `.env` and ignored files stay out of GitHub commits
- ✅ A security review of every way in, with what it found fixed and tested ([what and how](security.md#the-review-before-launch))
- ✅ Packages with published security problems updated (`ws`, `engine.io`, `nodemailer` and ten more)
- ✅ Wrong passwords limited for each account, as well as for each address
- ✅ Signing out ends everything that device had open: documents, chat, terminals, previews and its call
- ✅ Cutover from v1: `client/` and `server/` are gone, and nothing had to be moved

## Step 11 · Interviews and assessments ✅

*Goal: a complete hiring flow, live or unattended.* Details: §7 and `docs/interviews.md`.

- ✅ Question bank with visible and hidden tests
- ✅ Scheduling, interviewer and candidate roles, a single-use candidate link
- ✅ Server-side timer that really takes the candidate's rights away
- ✅ Hidden tests in a throwaway container; private rubric, and a scorecard for each interviewer, unseen by the others until they've given theirs
- ✅ Replay, and a report
- ✅ Live interviews on video: questions asked on the spot, from the bank or written by hand; the interviewer decides about the AI, and marks there and then
- ✅ Assessments: many candidates at once, a random paper for each, a window to start in, a results table, and an email reminder to those who haven't started before it closes
- ✅ Multiple choice marked by the server, short answers, and system design in the room's Diagrams and Board
- ✅ A record of anything unusual (leaving the tab, pasting, a second device, the page going quiet), and comparing candidates' code
- ✅ Recording assessments, webcam and screen, with consent, audited viewing and automatic deletion
- ✅ The AI's review: what to check, questions only the author could answer, and stills if they were told. It never decides

## Step 12 · Recruiter kit 🟡

*Goal: easy to show off.* Details: §3.

- ✅ "Try the demo" (one-click guest rooms); showcase mode for free hosting; the demo video script
- 🟡 README: written for v2 ✅; a GIF and a 2-minute video ⬜ (the owner records them)

## Step 13 · Advanced features 🟡

*Goal: what most IDEs don't have.* Details: §11.

- ✅ "When did it break?": a command that fails now, or a failed Run or test in one click, is tried on the room's earlier versions until the edit that broke it is found, with no commits needed
- ✅ "Why is this code here?": right-click a line for its story: who wrote which part and when, what was said in chat around then, which part an AI wrote, the comments on it, and the file as it was before
- ✅ Multiplayer debugger; Problems panel, database playground and HTTP client (done in steps 3 and 5)
- ✅ Code analysis with real tools (scc, lizard, gitleaks, bandit, the project's checkers), and the AI's project review written from their results
- ✅ Prompt Playground: a prompt written together, tried on several models and settings side by side, with tokens and speed, and its runs kept
- ✅ AI gateway: code in a room's sandbox calls its model through OpenAI's format, with real SDKs, no key in the room and no network
- ✅ A model for each job: a small, quick one for completions, a larger, better one for work nobody waits on (automations' AI steps), `AI_MODEL` for the rest
- ✅ Evals with promptfoo: a prompt's test cases, checked on every column, with a pass rate and what changed from the last run
- ✅ Ask the codebase: answers from a search of the room's files, by meaning and by words, citing each place and showing what it read
- ✅ The MCP tool: an MCP server's tools, resources and prompts, listed and tried through the official MCP Inspector
- ✅ Werk: n8n's open-source agent works through a task by itself in the room's sandbox, only looking or making changes, each step shown as it happens
- ✅ Your own agent: n8n's Nod, or another MCP client, works in your rooms with a token that says where and how much it may do
- ✅ From a trace to a test: a call that went wrong becomes a test case in Evals, in the prompt it fits or one of its own
- ✅ Traces: every AI call from a room with its tokens and time, what was said for those allowed to read it, and sent on to tools like Jaeger, Langfuse or Phoenix
- ✅ Explain this data: on a query's results or a pandas table, DuckDB works out the numbers and the AI explains them
- ✅ A lakehouse as Databricks does it: Spark, Delta Lake and MLflow in notebooks, and a tool showing tables, every version, and runs
- ✅ A visual Flow as Dataiku does it: datasets and recipes on a chart, on real dbt and DuckDB, with data checks and a profile of each dataset
- ✅ AutoML recipes in the Flow: FLAML tries models and keeps the best, scored on rows it never saw, and logged to MLflow on the full image
- ✅ Using a trained model on new rows: the model an AutoML recipe kept, on any dataset with the same columns, with how sure it is of each row
- ✅ A layout for researchers: a paper in real LaTeX with its PDF beside it, references by DOI or arXiv id, notebooks and data
- ⬜ Suggestion mode, room branches, authorship shown beside every line, session replay, smarter calls
- ✅ Finding a package and adding it with one click, told first what's wrong with it
- ⬜ Test explorer, profiler, room secrets, deploy previews
- ✅ A terminal command in your own words: the AI suggests one, says what it does and what it could harm, and you run it or not
- ⬜ AI team, generated tests and docs, AI code review of a change
- ⬜ Classroom and contest modes
- ✅ Your data: everything kept about you as a file, and deleting your account; how long an organisation keeps chat and its audit log
- ⬜ Plans and billing, a plugin SDK
- ⬜ Hindi interface, mobile layout, embeddable rooms; installs as an app ✅, editing offline ⬜

## Ideas you picked (§12)

They're scheduled beside the step they need.
- **Built:**
  - resource monitor, ports panel, competitive-programming helper, every language, service add-ons;
  - tutor, mock interviewer, complexity and screenshot-to-code AI modes;
  - Markdown preview, Vim keys and Zen mode;
  - a task board, with TODO and FIXME comments as cards;
  - code tours: stops at lines of the room's code, with notes, played by each person on their own.
- **Still open** (in pending.md): in-browser runner, public profile, visualizer, a VS Code extension, interface languages.
