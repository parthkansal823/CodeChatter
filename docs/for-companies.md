# CodeChatter for companies

What an organisation's owners and admins can control, and what the person running the server can. It starts with people and rules, then records, then the server itself.

## Your organisation

Everyone has a personal workspace. An organisation is a shared one: its rooms belong to it, not to whoever made them. Create one from the workspace menu, then invite people in **Settings → Members**, up to 20 at a time.

An organisation always keeps at least one owner. Owners and admins manage people, policies, webhooks and records. Members make rooms and work in them.

Being an owner or admin of the organisation is separate from being the owner of a room. A room's owners decide who's in it, within the organisation's rules.

## Policies

**Settings → Policies** sets rules for every room. They apply at once, to rooms already open too, and the page shows who a rule would affect before you save it.

| Rule | When it's on |
|---|---|
| **Require two-factor sign-in** | Only people with two-factor sign-in can open a room. |
| **Public rooms** | Rooms may be listed in Explore, where anyone signed in can look and copy. |
| **People from outside** | Invite links work for people who aren't members. |
| **AI** | Rooms may use the AI. When it's off, CodeChatter sends no code to a model, and [people's own agents](nod.md) can't enter. |
| **Package installs and online services** | Room owners may let a room reach package registries for an hour, and the services its automations call. |
| **AI tokens a month** | A budget for all rooms together. The AI stops at the limit and starts again next month (UTC). Owners and admins are told at 80%, and when it stops. |

Interview candidates come from outside by nature, so the first and third rules don't stop them opening their own interview.

A careful starting point: require two-factor sign-in, turn off public rooms, and set an AI budget.

## How long things are kept

**Settings → Policies → How long things are kept** deletes rooms' chat, and the audit log, once they're older than you choose: 30 days to 7 years. Both are kept until you set it.

- It starts a day after you save, then runs once a day. What's deleted can't be brought back, except from your server's own backups while those last.
- Interviews' chat is included. An interview's report and scorecards stay.
- Each clean-up is in the audit log, with how many messages and entries it deleted.

## Usage

**Settings → Usage** shows runs, time running, how long sandboxes were up and AI tokens for each day, and the rooms and people using the most. It covers the last 7, 30 or 90 days, and downloads as CSV.

**Sandboxes up** is what your servers spend on rooms: each room's sandbox adds the time it's on, whoever is in it. An idle one stops by itself (`SANDBOX_IDLE_MINUTES`).

Some AI figures are estimates, because not every model says how many tokens it used.

## Audit log

**Settings → Audit log** records what was done, by whom, when and from which address: rooms made and deleted, policies changed, package installs allowed, database backups downloaded, commits to GitHub and more. Filter it by person, action, room or date, and download up to 100,000 events as CSV.

To keep the log somewhere else as it happens, send it with a webhook.

## Webhooks

**Settings → Webhooks** sends events to your own systems, signed so you can check they're real. Choose some events, or everything. Failed deliveries are tried again, and the log shows each attempt. [Webhooks](webhooks.md) has the format and how to check a signature.

## Interviews

Interview rooms have a question paper, a timer, hidden tests, a scorecard for each interviewer, and an honest record of what happened. Candidates need no membership. [Interviews](interviews.md) covers what candidates are told and who sees what.

## When someone leaves

1. Remove them in **Settings → Members**. The organisation's rooms stay.
2. If they were a room's only owner, make someone else an owner first.
3. Check they're out of the rooms they shouldn't see. Leaving a room shuts out their [agents](nod.md) too.
4. An instance admin can sign them out everywhere, or ban the account, which also stops their agents.

People can also download their data or delete their account themselves. An account can't be deleted while it would leave a shared room or an organisation without an owner.

## How long things are kept

Rooms nobody opens any more aren't deleted by themselves yet. Chat and the audit log can be: see **How long things are kept** above.
|---|---|
| Rooms, files, chat, audit log | Until they're deleted |
| Interview recordings | 30 days, set with `INTERVIEW_RECORDING_RETENTION_DAYS` |
| AI calls in a room's Traces | 14 days, set with `AI_TRACES_DAYS` |
| Webhook delivery logs | 30 days, set with `WEBHOOK_DELIVERY_RETENTION_DAYS` |
| Nightly backups | 7 daily, 4 weekly and 6 monthly |

A retention time for rooms, chat and logs isn't available yet.

## Running the server

An **instance admin** looks after the whole installation, across organisations. The first one is made on the server, from an account that already exists:

```sh
pnpm --filter @codechatter/api admin:grant someone@example.com
```

`admin:revoke` takes it back. The **Instance admin** page then has every person, room and organisation, whether the services are healthy, and a log of what admins did. An admin can sign someone out everywhere, or ban an account for a time or for good. There's always at least one instance admin.

- [Deploying](deploy.md): one server, or Kubernetes, with backups and restoring
- [Settings](configuration.md): every one, and its default
- [Security](security.md): how rooms and data are kept apart
- [Metrics](metrics.md): what to watch, with a dashboard and alerts

## Not there yet

Said plainly, so you can plan:

- Single sign-on (SAML or OIDC) and SCIM. Today people sign in with an email and password, Google or GitHub.
- An AI key for each organisation. One key serves the whole installation.
- Exporting a whole organisation at once.
- Warnings before the AI budget runs out.
