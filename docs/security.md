# Security

How CodeChatter keeps people, rooms and the server apart, and what it doesn't protect against yet. It's for whoever reviews or runs an installation. The reasoning is in the [decision records](adr/), and the tests named here check these claims against a running app.

## The main risk

Rooms run code that nobody has checked, so the design assumes a room's code is hostile. It must not reach the server, the app's data, other rooms or the internet.

## The sandbox

Each room runs in a container of its own (a pod, on Kubernetes) with:

- an unprivileged user, no capabilities, and no way to gain more (`no-new-privileges`);
- a read-only system. Only the project, the home folder and `/tmp` can be written;
- limits on memory, processors and processes. A fork bomb resets the room, not the server;
- a limit on what it keeps on the disk (10 GB unless you change it). A room over it stops, and opens only to be cleaned up: a terminal where files can be deleted and not written;
- none of the server's secrets.

Only the runner can reach Docker or the cluster, and only the API can reach the runner. On Kubernetes, an admission policy also keeps the runner to its rooms' namespaces.

### The kernel

**By default sandboxes share the host's kernel**, as Docker's containers do. A bug in the Linux kernel or the container runtime could let code out.

**With `SANDBOX_RUNTIME=runsc`** everything a room's code can be in runs behind [gVisor](https://gvisor.dev/docs/) instead: a kernel of its own, in a process with few rights, that answers the code's system calls. That's the sandbox, the room's databases (SQL can start programs), and the containers for an interview's hidden tests and "When did it break?". [Deploying](deploy.md#gvisor) has the steps and what it costs.

- It never falls back. If Docker or the cluster doesn't have the runtime, no sandbox starts, and the room says why.
- The package proxy stays on Docker's own runtime. Only our code runs in it.
- gVisor has no Landlock, which otherwise keeps terminals and runs out of the sandbox's own system folders. With it, they can look at those folders, which hold nothing secret, and still can't change them.

If you let strangers run code, turn it on, and give CodeChatter a machine of its own.

*Tests:* `isolation`, `runner`, `network` and `runtime`, in `apps/runner/test`. CI runs the sandbox's suites with gVisor too. *Decision:* [ADR 0011](adr/0011-gvisor.md).

## The network

A room's network reaches the room's own services, and nothing else: not the internet, the host, the app's database, cloud metadata addresses or other rooms.

A room's owner can open package registries for an hour. That goes through a proxy that accepts HTTPS to a fixed list of hosts, matches names exactly, and refuses names that resolve to private addresses. An organisation can forbid it for all its rooms.

A room's owner can also turn on services its automations call. They go through the same kind of proxy.

On Kubernetes the app's own parts are kept apart too. Each reaches only what it uses, and only whoever uses it reaches it: Postgres and Valkey answer the parts that keep data there and open no connection themselves, and the runner answers only the API. Rooms and the app never connect. It takes a cluster that enforces NetworkPolicies, and the chart's README has a command that shows whether yours does. Until you give the chart the addresses, the runner reaches ports 443 and 6443 anywhere, for the Kubernetes API, and the API 443 and 8443, for calls ([the list, and how to narrow it](../infra/helm/codechatter/README.md#the-apps-network)).

*Tests:* `network` and `egress`, and `scripts/test-helm.mjs` for the app's own parts. *Decision:* [ADR 0007](adr/0007-room-network.md).

## Signing in

- Passwords have at least 10 characters and are stored with argon2id. An email address has to be verified before the first sign-in.
- Two-factor sign-in uses an authenticator app. A code works once, and an organisation can require it.
- A session lasts 30 days, renewed as it's used. Sessions are kept on the server, so signing out ends one at once, along with the documents, chat, terminals, previews and call it had open. The person's other devices carry on.
- Someone taken out of a call, by signing out or by losing access, may have kept the call's token, which LiveKit takes for up to ten minutes. The API looks for them until then, and takes them out again within 15 seconds.
- An organisation can have its people sign in through its own identity provider, and ask its members for nothing else ([guide](sso.md)). Any organisation can connect any provider, so what one says counts only for addresses at a domain that organisation has proved in DNS. An account that has two-factor sign-in, and isn't a member's, is only connected by someone signed in to it. The provider's addresses have to be public and over https. *Decision:* [ADR 0014](adr/0014-single-sign-on.md).
- An organisation's directory can add its people and take them out ([guide](scim.md)). Its token is shown once and kept only as a hash, works for that one organisation, and reaches nothing else. It counts only for addresses at a proved domain. It can't take in an account with two-factor sign-in or an instance admin's unless its person joined by themselves, and can't take out an organisation's last owner. Someone it takes out is signed out everywhere at once. *Decision:* [ADR 0015](adr/0015-company-directory.md).
- An organisation can let anyone with an address at a domain it has proved join as a member ([guide](sso.md#let-people-join-without-an-invitation)). It's off until an owner turns it on. An address confirmed long ago may belong to someone else by now, so unless the account is under an hour old, a link sent to the address has to be opened first, by the person who asked. It works once, for an hour, and only its hash is kept. Everything is checked again when it's opened. Nobody who left, was removed, or was taken out by the directory comes back this way. *Tests:* `join-by-domain`, in `apps/api/test`.
- Cookies are Secure in production, and the API won't start in production without HTTPS.
- Guessing at one account stops after 10 wrong passwords in 15 minutes, from however many addresses they come. The account's owner isn't kept out: a browser that has signed in to it before is counted separately, and a new password from the link in their mail lets them in at once. Two-factor codes have the same limit.
- Sign-in, sign-up, password reset, verification mails and two-factor codes all have rate limits: for example, 10 sign-in attempts a minute from one address. The API as a whole has one for each person and each address.

## Who can do what

Every API route needs a session unless it's marked public in the code, so a new route starts closed. A test goes through every route the API has and checks that nobody gets in without a session, from outside the room or organisation, or past what a viewer may do.

Room roles give a fixed set of actions, defined once in `packages/contracts/src/permissions.ts`. The API checks them on every request, and the live-document server checks them when someone opens a document. When a role changes or someone is removed, what they had open closes.

Organisation policies (two-factor, outsiders, public rooms, AI, internet) are enforced in the same places.

A link to an Android app that a build made in a room, for getting it onto a phone, works without signing in too. It has a random 192-bit part, lasts 15 minutes, and gives that one file. Only its hash is kept, and the log leaves it out. It closes at once when whoever made it may no longer run code in the room, or is banned, and when the room is archived or its organisation stops allowing public rooms or people from outside. Interviews and demo rooms have none. Making one goes in the audit log (`sandbox.android.link`).

A page in Docs can be published to the web by anyone who can edit the room. Its link has a random 128-bit part, and whoever has the link can read the page without signing in. If someone gives it an address of its own, whoever guesses that address can too. It starts with the organisation's own name or the room's code, so nobody else can have a page that looks like theirs, and an address that's nobody's answers like one whose page isn't published.
- They get the page's words, links, code and pictures. Comments, people's names, the names of files that aren't on it, and other pages don't come with it. What looks like a key is taken out, inside a drawing (an SVG file) too, but not from a photo or a screenshot.
- Only the pictures on the page can be opened with the link, and no other file of the room.
- The link closes when the page is taken back or put in the trash, when the room is archived, and when the organisation turns off public rooms or people from outside. Interviews' rooms and demo guests' rooms have no public pages.
- A wrong link and a closed one get the same answer. One address can try 300 a minute. The link's random part isn't written to the API's log.

API Studio's mock server gives a room's saved example responses at an address with a random 128-bit part, to any program that has it, without signing in. Anyone who can edit the room can turn it on.
- It sends those examples and nothing else of the room. What looks like a key is taken out. A call that no example answers is told which addresses there are, with the pieces that are a key by themselves hidden.
- The address is on the app's own site, so nothing it sends can act as one of our pages: pages, scripts and stylesheets go as plain text, every answer has a `Content-Security-Policy` that runs and loads nothing, and cookies, redirects and headers that change what a browser does are left out. It reads no cookie and no body, which is why a page on any site may read its answers.
- What one call can cost has an end: 400,000 characters for a saved example, a million once it's filled in, and 2,000 requests with 20 examples each. One address can make 300 calls a minute, 60 of them with a wrong address, and a room answers 1,500. Answers can be made to wait, up to ten seconds: 60 at once in a room, and 400 or 32 MB in all, and one whose caller has gone stops waiting.
- It closes when it's turned off, when the room is archived, and when the organisation turns off public rooms or people from outside. Interviews' rooms and demo guests' rooms have none. Turning it on and off goes in the audit log (`mock.on`, `mock.off`).

What API Studio sends (requests, what their scripts send, forms with files, event streams and WebSockets) goes through the API, and only for people who may run code in the room. It reaches the room's own servers and public addresses. Private addresses, the server's own network and cloud metadata are refused, also when a name points at them. Streams and WebSockets have limits on their size, their time and how many are open, and close when the person leaves, signs out or may no longer run code.

A request that signs in with OAuth 2.0 says only how to get a token. The token is the person's own: it stays in their tab's session storage and goes nowhere but to the request's address. It's never in the shared request, the history, a script's log or the code to copy. People sign in on the provider's page, in a window that has no hold on ours, with a one-time `state` and PKCE. Only an `http` or `https` address is opened, and its host is shown first, as anyone who can edit the request can change it.

A person's own `Authorization` header goes on to the server in the sandbox. Between the API and the runner it travels under another name, so it can't be taken for the service token there. So a password or a sign-in proxy put in front of CodeChatter mustn't cover the preview addresses: a browser sends the same header for it, and whoever runs code in the room could read it.

*Tests:* `route-access`, `api-studio-live`, `published` and `app-links`, in `apps/api/test`, `api-studio-oauth`, in `apps/web/test`, and `room-people` and `policies`, in `apps/collab/test`.

## In the browser

- Every page has a Content-Security-Policy with a new nonce for each response. Injected scripts don't run.
- On the pages people sign in with, the form can't be sent before the page's script has loaded. The browser would send it itself, and a password in the address goes into the history and the servers' logs. Every other form outside a room goes by POST, which the linter checks.
- An app's preview is on an address of its own, so its pages can't read your session. What it asks for only ever reaches the dev server it names: a path that climbs out ("/../../terminal") is refused, by the API and again by the runner. Nor can one room's page use another room's preview with your cookie.
- Someone who may look at a room but not run code in it can open what the room's own programs listen on, and nothing else in its sandbox: not a debugger, nor what CodeChatter runs there for automations and tools.
- A request that changes something has to come from one of the app's own pages. One from another website is refused, even with your session's cookie on it.
- A picture in an AI's answer is shown as a link and never loaded by itself. Its address could otherwise carry what's in the room to someone else, if a file the AI read told it to write one. A link with an address long enough for that isn't one that can be followed, and every other says where it goes.
- An HTML file's preview runs in a sandboxed frame with no access to the app.
- Uploaded files are served so that they can't run as a page.

*Decisions:* [ADR 0009](adr/0009-binary-files.md) and [ADR 0010](adr/0010-content-security-policy.md).

## Secrets

| What | How it's kept |
|---|---|
| Rooms' files (`.env` too), pages and boards, every edit, checkpoints, imported files, chat, notifications, and what the AI was asked | Encrypted in the database with AES-256-GCM. Each room has keys of its own, worked out from `DATA_KEY`, which is never in the database |
| Interviews: the question bank with its right answers and hidden tests, candidates' answers, what their code printed, interviewers' notes, and the AI's review | Encrypted the same way. Titles, names, marks and recommendations stay readable |
| Images, PDFs and other binary files, and interview recordings | Encrypted the same way before they reach the object store. Only the API has the store's keys: the runner asks it for a room's files |
| GitHub tokens, organisations' own AI keys, automations' connections and variables, webhooks' signing secrets, addresses and the headers they sign in with | Encrypted the same way |
| Room database passwords | Never stored: worked out from `SERVICE_SECRET` and the room |
| Tokens between services | Signed with `SERVICE_SECRET`, for one receiver, valid for about a minute |
| Your settings | `.env` files, which Git ignores and images never contain |

So a stolen backup, or a copy of the database or the object store, shows who uses the app and what their rooms are called, but not their code, chat, interviews or keys. The key's own rules:
- In production the app doesn't start without one, or with the wrong one.
- It can be changed while the app runs: [how](deploy.md#the-data-key).
- If it's lost, so is everything it encrypted.

**Not encrypted by the app:** names and emails, who did what and when, interviews' marks, and the files in a running sandbox (on the server's disk). Encrypt that disk for the last. [ADR 0013](adr/0013-encryption-at-rest.md) has the reasons.

**The room says so when one is about to get out:**
- A key written in code is marked in the editor and in Problems, whether by its shape or because the room's `.env` has it. **Move to .env** puts it there and has the code read it from there, in twenty languages. In code that goes to a page's visitors it says that no key can be kept there.
- A chat message or a comment with a key in it is asked about before it's sent.
- Making a room public lists the files with keys in them first, by name.
- A commit, a new repository and a gist are looked through before they go to GitHub. New `.env` and key files, and what `.gitignore` names, are left out of commits and new repositories.

These are warnings: the person decides. Two things they don't cover: visitors to a public room can open every file in it, `.env` too, and chat that's already sent isn't looked through.

*Tests:* `vault`, in `apps/api/test`, reads every table and stored file as someone with a copy would. `blobs`, there and in `apps/runner/test`. `secret-warnings`, in `apps/web/test`.

**If a secret leaks,** replace it and restart:
- `BETTER_AUTH_SECRET`: everyone is signed out, and has to set up two-factor sign-in again.
- `SERVICE_SECRET`: room database passwords change.
- `DATA_KEY`: change it as above. Whoever has the old key and an old copy of the database can still read that copy, so change the secrets that were in rooms too.

## What goes to an AI provider

What an AI could be made to do by a file it reads, and what stands in the way, has [a page of its own](ai-security.md).

Nothing, unless an AI provider is set up: the server's, or an organisation's own account for its rooms, which is then the only one they use. Then questions go to it with the code they need: open files, and what the person attached.

**Keys and passwords don't go,** whichever way the AI is asked: the panel and its agent, suggestions while typing, the Prompt Playground, interview reviews, Werk, automations, and code in the sandbox that calls the model. People's own agents over MCP don't see them either.
- The server hides every value in the room's `.env` and key files that could be a secret, and what its automations sign in with, wherever it turns up: in code, in a program's output, in a question. It hides what looks like a key anywhere else.
- The AI sees a mark such as `HIDDEN_SECRET_3F9A21BC` instead. When it rewrites a file, the server puts back the secrets that file already had. A mark anywhere else stays a mark.
- If the room's files can't be checked, nothing is sent. It can't be turned off.
- It can't see into pictures, or recognise a secret that has no known shape, no telling name beside it and isn't in `.env`. [ADR 0012](adr/0012-secrets-and-ai.md) has the whole list.

**The AI panel's agent** asks before each step unless the person lets it go further: to read and run files, or to change them too. The choice is each person's, for one tab.
- It carries out its steps from their browser, with their rights in the room and no more. What it runs is held in by the sandbox, like any other run.
- Whatever they chose, it asks before it reads or changes a file that holds secrets by its name (`.env`, keys), changes what starts by itself (`room.json`, automations, GitHub's workflows) or what gives agents their orders (`AGENTS.md`), changes a file someone else has open, takes out much of one, or adds an address nobody mentioned. Once it has read something written to steer an AI, it asks before every step but reading. What a program prints goes to the provider too, without the room's secrets.
- It stops after 12 answers in a row that nobody had a hand in, or when the same error comes back three times.
- An organisation can keep it from changing files without asking (Settings → Policies). That's a rule for the app's own agent, not a wall: someone who may edit a file can always do so.

**Werk** (Apps → Werk) reads whichever of the room's files its task needs, and they go to the same provider, without their secrets. When it's told to make changes it runs commands without asking, with what a terminal in that room has and no more; its network and its limits are the sandbox's.

**People's own agents** (Settings → Agents, [the guide](nod.md)) work through a token each person makes. What an agent reads goes to it and to the model its person chose, which CodeChatter has no say in.
- A token does no more than its person may, in the rooms and up to the level they chose, and it's checked again on every call. It can't sign in, or change settings, members or roles.
- Only its SHA-256 is kept. It stops when it's removed, when its date comes, or when the person is banned. A new password doesn't stop it.
- Agents are kept out of interview rooms, and out of every room of an organisation that has the AI off.
- The same tokens open [the REST API](api.md) (`/api/v1`), through the same checks. Its `cc` tool keeps its token in the person's home folder, readable only by them, and sends it only to the server it's for. File names in a room are chosen by the people there, so `cc` writes none outside its folder or into git's own.
- The audit log has each agent connected and removed, and each change it makes in a room.

For code that can't leave your server, use Ollama on your own machine, or turn the AI off in the organisation's policies.

## Records

An organisation's audit log says who did what, when and from which address, and [security events](security-events.md) picks out what someone should look at, and tells its owners and admins. Instance admins' actions have a log of their own. [CodeChatter for companies](for-companies.md) says how long things are kept, and how people download or delete their data.

## Known gaps

- gVisor is off until you [turn it on](deploy.md#gvisor), so sandboxes share the host's kernel by default.
- On Docker a room's disk use is counted every 20 seconds or so, not held to a size as on Kubernetes, so a program can go over for a moment, and one that hides its files (a folder nobody may open, a deleted file still open) isn't counted in full. What a room's databases take isn't counted either. The server's own guard is behind all of these: when the disk is nearly full nothing starts, and whoever is writing to it stops.
- Without its [directory](scim.md) connected, someone shut out only at their organisation's identity provider stays in until their sign-in ends, 12 hours at the shortest. Removing them from the organisation takes effect at once.
- An outside security review hasn't been done. [One from the inside](#the-review-before-launch) has.
- While someone is guessing at your account, signing in with a password from a browser you've never used for it is refused as well. Set a new password from the link in your mail, or use Google or GitHub if you've connected them.
- On Kubernetes, previews are by default under the app's own domain (`preview.<host>`), where a page can set cookies that the app also gets. Give them a domain of their own with `previewOrigin`.

## The review before launch

On 27 December 2026, every way into the app was read as an attacker would, and what looked doubtful was tried on a running one. These were found and fixed:

| What could happen | Who could do it | Now |
|---|---|---|
| One WebSocket request with a broken address, or one dropped at the wrong moment, stopped the API for everyone | Anyone, without signing in | It only closes that connection. The runner had the same problem and is fixed too |
| Someone who may only look at a room could open a terminal in its sandbox, or delete the sandbox, through a preview's address | Anyone with a room open, a public one included, where previews are on | Refused by the API and by the runner |
| A message over the size limit on a terminal, debugger or language server stopped the API | Anyone signed in | It closes that person's connection |
| A file could get the AI to put a picture in its answer, and loading it sent what was in the room elsewhere | Whoever can put a file in a room | Pictures in answers are links |
| A page on the app's own domain that isn't the app could make some changes as you | Whoever controls such a page | Refused |
| Asking for a new password was limited to 3 a minute, not to 5 in ten minutes as meant | Anyone | 5 in ten minutes |

It covered the API's public routes and WebSockets, live documents, the runner, previews, requests to addresses people type, notebooks, Markdown and files in the browser, sign-in, webhooks, agents' tokens, the production Compose and Helm files, and the packages' published problems. It didn't cover breaking out of a sandbox on a real Linux server, being flooded from many addresses, or LiveKit, draw.io and the other programs we use as they come.

The packages with published problems were updated straight after. None rated high is left, and CI fails if one appears.

*Tests:* `upgrades`, `preview-paths`, `route-access` and `api-limits`, in `apps/api/test`.

## The check of the whole code

On 29 December 2026 all of the code was read again, with every scanner we have beside it. Each of these was shown to happen first, then fixed with a test that failed before:

| What could happen | Who could do it | Now |
|---|---|---|
| The keys an automation uses could be read from its worker, and code run through an open debugger or a notebook's kernel, by way of a preview's address | Anyone who may look at a room, a public one included, where previews are on | They only reach what the room's own programs listen on. The worker answers its own run alone |
| One odd answer from a program in a room stopped the runner, and with it every room's runs and terminals | Anyone who may run code in a room | A page says that the answer can't be shown |
| Something that isn't a notebook, written into a room's files by a program of someone's own, stopped the runner, and again each time the room was opened | Anyone who may edit a room | It's shown as a notebook that can't be read |
| A small compressed page, or one with thousands of tags left open, filled the API's memory or kept it busy for seconds. So did some answers from a room's database | Anyone who may run code in a room | Pages are unpacked up to 10 MB, and everything is read once from start to end |
| A candidate could read the room's checkpoints from before the interview, with what the interviewers had tried and taken out | An interview's candidate | Their History starts when the interview does |
| Results of candidates could be read and deleted | Whoever made an assessment, after leaving the organisation | Only while they're a member |
| An interview's candidate could keep editing after it ended | A candidate who opened the link again at the very moment | Ending and joining take turns |
| A link to our sign-in page could send you to another site straight afterwards | Whoever sent you the link | It only goes to this site's own pages |
| This server could be made to email any number of strangers | Anyone with an account, by scheduling interviews. A guest of the demo too | 1,000 invitations a day for each person, and none for guests |
| An AI's answer could keep the API busy for seconds | An organisation, with an AI server of its own | An answer is read once from start to end |
| Another room's page could use a room's preview as you | Whoever controls such a page, if you had both open | Refused |
| One odd message stopped the server that holds everyone's open files | Anyone signed in who may open a public room | The message is refused |
| Thousands of files of one name, or a program writing 1,500 files at once, kept the runner from answering any room for a minute | Anyone who may edit a room, without meaning to | Files are found by an index, however many there are |
| Someone whose rights or sign-in were taken away while a page of theirs was connecting stayed connected until they closed it | The person being removed | They're checked once more when they've connected |
| An automation turned off or removed while it was starting could turn itself on again, with the room's connections | Nobody had to mean it | Only what changed is written, and only if it's still there |
| A sandbox that didn't answer held up the schedules of every other room | Anyone with an automation | Rooms don't wait for each other |
| A stranger could keep waking a room's sandbox with addresses they made up | Anyone who knows the room's code | A waiting run's address carries a mark that the server checks first |
| Files in a room's sandbox outside its project, such as what automations had been sent, could be read through the preview of a data file | Anyone who may look at a room, a public one included | Looking is kept to the project's files. The query console isn't, and it needs the right to use the terminal |
| One connection could make any number of demo guests and interview guests, and look up any number of sign-in domains | Anyone whose provider gives them IPv6 | They're counted for the whole network, not for each of its addresses |
| An interview's room could be made public, and a candidate's work read by anyone signed in | Its interviewers, by mistake | It stays private. The database refuses anything else |
| On a developer's own computer, the test database and the mail in it could be opened from the same Wi-Fi | Anyone on that network | They listen on that computer alone |
| One large request could stop the API for seconds, or fill its memory, before anyone asked who had sent it. So could messages to the server that holds the open files | Anyone, without signing in | Past 1 MB, both read only from people who are signed in, a few at a time |
| Asking for a file's contents over and over kept the server that holds the open files busy, and filled its memory | Anyone signed in who may open a public room | There's an end to what waits for one person, and to how much of the server's time they take |
| A text made for it kept the filter that hides keys from the AI busy for minutes | Anyone who may use the AI, or run code that does | It goes through once. After two seconds it gives up, and nothing is sent to the AI |
| One page, exported, kept the server busy for minutes | Anyone who may write a page | It goes through once |
| A public room's chat could be filled as fast as someone could send | Anyone signed in | Messages and runs count with a person's other requests, and one from GitHub has lines of 500 letters at most |
| What a program sent to a browser that had stopped reading, or was sent faster than it read, filled the memory of servers that every room shares | Anyone who may open a terminal or run code in a room | The program, or whoever is typing, waits, as in any terminal. Someone who shares a debugger or a language server and has stopped reading is let go, and can open it again |
| Someone whose rights had been taken away could still type into an open terminal for up to 30 seconds | The person being removed | Nothing gets through once it's being closed |
| The AI's agent could make the code send something to a new address without asking first, if that address already stood in one of the file's comments | Whoever wrote the comment | It asks |
| A page could put the error screen in the place of the whole room, for everyone who previewed it | Whoever wrote the page, or a repository someone imported | What a page says of itself is checked first, and an odd message is left out |

*Tests:* `preview-doors`, `table-previews` and `look-only` in `apps/runner/test`, `interview-access` in `apps/api/test`, `interviews` in `apps/collab/test`, and unit tests beside the code.

## Checked on every push

Scanners read the code, its packages and every commit; others attack the running app, make up requests, and have many people use it at once. What each is and how to run it: [testing.md](testing.md). Their first runs, on 28 December 2026, found these, all fixed:

| What could happen | Who could do it | Now |
|---|---|---|
| One pattern for which files start a flow could keep the API busy for seconds, for everyone | Anyone who may edit a room | A name is followed through the pattern once, however it's written |
| Two folders moved into each other at the same moment vanished from the room | Two people editing | Both stay |
| A flow turned on several times at once ran several times for each event, past the room's limits | Anyone who may edit a room | The database checks the limit as it saves |
| A request too big, or in an odd encoding, was an error of ours (500) and filled the log with them | Anyone, without signing in | It's refused with the reason |
| Reached without the web server in front of it, the API didn't tell browsers to take an answer only as what it says it is | Nobody in the set-ups described here | The API says so itself |
| A field called `__proto__` in an automation's Edit fields step changed every object in that step | Whoever sends the flow something, in the room's own sandbox | Refused |

No key of ours is in any commit, and no injection worked.

## Before you open it to people

1. Generate new secrets, and use none from development.
2. Serve it over HTTPS on a domain of its own.
3. Keep Postgres, Valkey, the runner and the Docker socket off the internet. The production Compose file does. It and the chart also run our own services with a read-only system, no capabilities and no way to gain more.
4. Turn on backups away from the server, and practise a [restore](deploy.md#monthly-restore-drill).
5. Give yourself instance admin, with two-factor sign-in.
6. Turn on the [monitoring](metrics.md#on-a-server), so that a missed backup, a full disk or somebody guessing passwords reaches you.

## Found a problem?

Tell whoever runs the installation privately, with the steps to show it. Please don't open a public issue for a security problem.
