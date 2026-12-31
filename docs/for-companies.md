# CodeChatter for companies

What an organisation's owners and admins can control, and what the person running the server can. It starts with people and rules, then records, then the server itself.

## Your organisation

Everyone has a personal workspace. An organisation is a shared one: its rooms belong to it, not to whoever made them. Create one from the workspace menu, then invite people in **Settings → Members**, up to 20 at a time.

An organisation always keeps at least one owner. Owners and admins manage people, policies, webhooks and records. Members make rooms and work in them.

Being an owner or admin of the organisation is separate from being the owner of a room. A room's owners decide who's in it, within the organisation's rules.

## Joining with a company address

People with an address at your domain can join by themselves, without an invitation. Prove the domain in **Settings → Single sign-on**, then turn on **Let people here join without an invitation**. You don't need single sign-on for it.

They see your organisation on their Rooms page and confirm their address from an email. They come in as members. Someone who left, or was removed, needs an invitation to come back. [How it works](sso.md#let-people-join-without-an-invitation).

## Single sign-on

**Settings → Single sign-on** lets people sign in with your company's own accounts: Okta, Microsoft Entra ID, Google Workspace, Keycloak, or anything else with OpenID Connect. [Setting it up](sso.md) takes a record in your domain's DNS and an application at your provider.

- Someone new gets an account and becomes a member the first time they come in. There's nobody to invite.
- You can ask members to sign in this way only. Then passwords, Google and GitHub stop working for them. Owners can always use another way, so a broken provider locks nobody out for good.
- A sign-in ends after the time you choose, 12 hours at the shortest, however much it's used. So someone whose account you've shut at your provider is out by then. To shut them out at once, connect your company directory (next), or remove them in **Settings → Members** too.

### Your company directory (SCIM)

Your identity provider can also add people here and take them out by itself. [Connecting it](scim.md) takes an address and a token, once your domain is proved.

- Someone assigned to CodeChatter there is a member here before they first sign in.
- Someone taken off there is out of the organisation as soon as the provider says so: signed out, and out of its rooms. Their account and what they made stay.
- One of its groups can decide who the organisation's admins are.

## Policies

**Settings → Policies** sets rules for every room. They apply at once, to rooms already open too, and the page shows who a rule would affect before you save it.

| Rule | When it's on |
|---|---|
| **Require two-factor sign-in** | Only people with two-factor sign-in can open a room. |
| **Public rooms** | Rooms may be listed in Explore, where anyone signed in can look and copy. Pages in Docs may be published, for anyone with their link to read, API Studio's saved examples may be served at an address (a mock server), and an Android app built in a room may be fetched by a phone with a link that lasts 15 minutes. |
| **People from outside** | Invite links work for people who aren't members. When it's off, published pages, mock servers and links to apps are closed too. |
| **AI** | Rooms may use the AI. When it's off, CodeChatter sends no code to a model, and [people's own agents](nod.md) can't enter. |
| **The AI changing files without asking** | People can let the AI's agent change files by itself while it works on a task. When it's off, each change waits until they've looked at it. |
| **Package installs and online services** | Room owners may let a room reach package registries for an hour, and the services its automations call. |
| **AI tokens a month** | A budget for all rooms together. The AI stops at the limit and starts again next month (UTC). Owners and admins are told at 80%, and when it stops. |
| **Sandbox hours a month** | A limit on how long all rooms' sandboxes are up, added together. Owners and admins are told at 80%, and when the hours are used up. |

Interview candidates come from outside by nature, so the first and third rules don't stop them opening their own interview.

When the sandbox hours are used up, nobody's work stops half way: a sandbox that's on carries on until it's idle. One that has stopped can't start again until next month (UTC), so Run, the terminal, the dev server and databases say why instead. People can still open rooms, edit, chat and call. Interview sandboxes always start, and their hours count like any other. To let the rest start again sooner, raise the limit.

The hours are counted every few minutes, so a month can end a little over its limit.

A careful starting point: require two-factor sign-in, turn off public rooms, and set an AI budget and a limit on sandbox hours.

## Your own AI account

Your rooms use the AI that whoever runs the server set up, on their bill. In **Settings → AI account**, an owner or admin can use your own instead: Anthropic, OpenAI, or any provider with OpenAI's API (Groq, OpenRouter, Mistral, a model server of yours).

- Keys and passwords in your rooms' code never go to it, whoever's account it is ([how](security.md#what-goes-to-an-ai-provider)). For a security review, [Security of the AI](ai-security.md) goes through OWASP's ten risks.
- Everything that uses the AI in your rooms changes with it, from the next question: the AI panel, suggestions, interview reviews, automations and code that calls the model. Your code then goes to your provider and nowhere else.
- **Test it** asks the model one short question, before you save or after.
- The key is [encrypted](security.md#secrets) and never shown again, only its last four characters. A saved key is never sent to another provider's address: changing the provider asks for its key.
- The rules above still count: the AI can be off, and the month's tokens are counted the same way.
- Ask the codebase searches by words, not by meaning, as the account has no model for that.
- A provider's address has to be on the public internet, over https. For one inside your own network, whoever runs the server names it in `AI_ORG_PRIVATE_HOSTS` ([settings](configuration.md)).
- Going back to the server's AI deletes the key. Each change is in the audit log, without the key.

## Usage

**Settings → Usage** shows runs, time running, how long sandboxes were up and AI tokens for each day, and the rooms and people using the most. It covers the last 7, 30 or 90 days, and downloads as CSV.

**Sandboxes up** is what your servers spend on rooms: each room's sandbox adds the time it's on, whoever is in it. An idle one stops by itself (`SANDBOX_IDLE_MINUTES`). The page shows the month's hours beside the limit, if you've set one.

Some AI figures are estimates, because not every model says how many tokens it used.

## Audit log

**Settings → Audit log** records what was done, by whom, when and from which address: rooms made and deleted, policies changed, package installs allowed, database backups downloaded, commits to GitHub and more. Filter it by person, action, room or date, and download up to 100,000 events as CSV.

To keep the log somewhere else as it happens, send it with a webhook. Security events can go straight to the tool your security team watches (Splunk, Datadog, Elastic and others), in OCSF: [Webhooks](webhooks.md#security-events-for-splunk-datadog-elastic-and-others).

## Security

**Settings → Security** picks out what's worth a look: wrong passwords, sign-ins from somewhere new, new owners and admins, loosened policies, keys written in a chat or sent to GitHub, text that tells the AI what to do, and big downloads. Each says what to do about it. Owners and admins hear about them in their inbox, and get an email at once for what can't wait. [Security events](security-events.md) has the whole list.

## Webhooks

**Settings → Webhooks** sends events to your own systems, signed so you can check they're real. Choose some events, or everything. Failed deliveries are tried again, and the log shows each attempt. [Webhooks](webhooks.md) has the format and how to check a signature.

## Taking everything out

**Settings → Export** gives an organisation's owners one zip of what it has. Admins can't make one. It has:

- the organisation: members and roles, policies, webhooks, which AI account it uses, its single sign-on, its company directory's people and groups, and what it used each month
- the whole audit log, as CSV
- for each room the owner can open: its files, chat, settings and members, and an interview's questions, answers, runs and the scorecards they may see
- what was made in those rooms, as files that open anywhere: pages and shared notes as Markdown (with the comments beside them), whiteboards and designs as SVG, diagrams for draw.io, the task board as CSV, and comments on code, code tours, saved API requests and prompts as JSON
- `README.txt`, which says what each file is and lists what was left out, and why

**It doesn't open private rooms.** Owning the organisation doesn't let you into a private room, and neither does the export. A room you can't open is there by name, code, kind and dates only. To have it in full, ask one of its owners to let you in, then export again. The policies count too: where they require two-factor sign-in, turn it on first.

Also left out:

- Keys and secrets: the AI key, single sign-on's client secret, the company directory's token, webhooks' secrets, headers and full addresses (only the server is named), invite links, secret variables of saved API requests (their names are there), and what automations sign in with.
- Interviews' recordings, hidden tests, right answers, integrity records and AI reviews, and the question bank.
- Private notes, which are only their writer's, rooms' history and AI traces, and what's in a bin.
- What's only in a sandbox, such as databases and git history. The export doesn't start sandboxes.

It downloads as it's made, room by room, so it can take many minutes for hundreds of rooms. The page shows which room it's at. A room that can't be read doesn't stop it: the rest comes, and the page and `README.txt` say what's missing. A download that's cut short can't be opened, so start it again. One person can make five an hour.

Each export is in the audit log, and goes to webhooks as `org.export`. The zip has people's messages, email addresses and code, so keep it somewhere private.

## Interviews

Interview rooms have a question paper, a timer, hidden tests, a scorecard for each interviewer, and an honest record of what happened. Candidates need no membership. [Interviews](interviews.md) covers what candidates are told and who sees what.

## When someone leaves

1. Remove them in **Settings → Members**. They're out of every one of the organisation's rooms at once: what they have open there closes, and their [agents](nod.md) can't reach them either.
2. The rooms stay. Any that only they owned go to the owner who has been in the organisation longest, who is told, and so do interviews that only they ran. To choose someone else, hand the room over before you remove them.
3. If they come back later, they have the rooms they had, except any they'd been taken out of.
4. To let them into one room from outside, such as for a handover, let them back in that room and give them its link.
5. An instance admin can also sign them out everywhere, or ban the account.

People can also download their data or delete their account themselves. An account can't be deleted while it would leave a shared room or an organisation without an owner.

## How long things are kept

| What | Kept |
|---|---|
| Rooms and their files | Until they're deleted, or until they've gone unused for as long as you set |
| Rooms' chat, the audit log | Until they're deleted, or as long as you set |
| Interview recordings | 30 days, set with `INTERVIEW_RECORDING_RETENTION_DAYS` |
| AI calls in a room's Traces | 14 days, set with `AI_TRACES_DAYS` |
| Pictures and other binary files that nothing in their room uses any more, History included | 30 days, set with `UNUSED_FILES_DAYS` |
| Webhook delivery logs | 30 days, set with `WEBHOOK_DELIVERY_RETENTION_DAYS` |
| Nightly backups | 7 daily, 4 weekly and 6 monthly |

**Settings → Policies → How long things are kept** deletes chat, and the audit log, once they're older than you choose: 30 days to 7 years.

**Unused rooms** can go too, once nobody has opened them for 90 days to 2 years. It's off unless you choose it.

- A room's owners are told 14 days before, in their inbox, and by email if they leave it unread. If the room has no owner left, the organisation's owners and admins are told. Opening the room keeps it.
- What counts as use is opening it, writing in its chat, editing its files, or an agent or `cc` working in it. Seeing it in a list doesn't.
- Interviews are never deleted this way, nor rooms with automations or pipelines that start by themselves.
- The page says how many rooms have been unused that long before you save. At most 200 are deleted in a day, and each one is in the audit log by name.
- To keep a copy first, use **Settings → Export**.

For all three:

- It starts a day after you save, then runs once a day. What's deleted can't be brought back, except from your server's own backups while those last.
- Interviews' chat is included. An interview's report and scorecards stay.
- Each clean-up is in the audit log, with how many messages and entries it deleted.

## Running the server

An **instance admin** looks after the whole installation, across organisations. The first one is made on the server, from an account that already exists:

```sh
pnpm --filter @codechatter/api admin:grant someone@example.com
```

`admin:revoke` takes it back. The **Instance admin** page then has every person and room, and whether the services, the backups and the mail are healthy. What admins do there is recorded: **Log** shows it (and **Download CSV** gives it as a file), with accounts that were locked and from which addresses. It has nothing of what people do in their organisations' rooms, which each organisation's own audit log has. An admin can sign someone out everywhere, or ban an account for a time or for good. There's always at least one instance admin.

- [Deploying](deploy.md): one server, or Kubernetes, with backups and restoring
- [Settings](configuration.md): every one, and its default
- [SOC 2](soc2.md): for an audit, what the product does and what's yours to do. It isn't a certificate
- [Security](security.md): how rooms and data are kept apart, and what's encrypted. Code, chat, interviews and keys are, in the database and its backups, with a key only the server has.
- [Monitoring](metrics.md): alerts by mail, Slack or Discord when something is wrong with the server, with [what to do about each](alerts.md), and dashboards

## Not there yet

Said plainly, so you can plan:

- SAML. Single sign-on works with OpenID Connect.
