# Security events

**Settings → Security** shows an organisation's owners and admins what's worth a look: sign-ins, members, settings, keys that got out, and what the AI read. Each event says what happened, who it's about, and what to do. A personal workspace doesn't have this page.

## The three levels

| Level | What it means | Who hears about it |
|---|---|---|
| **Look now** | It can't wait | Every owner and admin: in the inbox, and by email at once |
| **Worth a look** | Someone should check that it was meant | Every owner and admin: in the inbox |
| **Kept** | Everyday things, for when you're looking into something | Nobody. It's under **Everything** |

- Whoever did it isn't told in the inbox, as they know. They do get the email, because it may not have been them.
- The same thing by the same person is told again after an hour if it's **Look now**, and after a day if it's **Worth a look**. Every one of them is on the page.
- If someone has turned the email digest off, they still get the emails for **Look now**.

Press **Looked at it** when you've checked one, or **Add a note…** to say what came of it. It leaves the list, and stays under **Everything** with your name and note. **Undo** puts it back.

Events start on the day you install this version: older ones are only in the audit log. They're kept for as long as [the audit log](for-companies.md#audit-log).

## What's watched

### Look now

| What | Event |
|---|---|
| Too many wrong passwords for an owner's or admin's account | `account.locked` |
| An owner or admin turned off two-factor sign-in | `account.two-factor-off` |
| A key or password was written in a room's chat, by a person, an agent or an automation | `secret.shared` |
| Something that looks like a key was sent to GitHub: someone was warned and sent it anyway | `repo.commit`, `repo.publish`, `repo.gist` |
| Everything in the organisation was downloaded | `org.export` |
| Another organisation proved that it has one of your domains, or single sign-on was disconnected | `org.sso` |

### Worth a look

| What | Event |
|---|---|
| Too many wrong passwords for a member's account, or a member turned off two-factor sign-in | `account.locked`, `account.two-factor-off` |
| An owner or admin signed in from somewhere new | `account.new-device` |
| Someone was invited to run the organisation, joined to run it, or was made an owner or admin | `org.invite`, `org.member.accept`, `org.member.role`, `org.scim.role` |
| A policy was loosened: public rooms, people from outside, the AI, the internet, or two-factor sign-in no longer required | `org.policy` |
| Single sign-on, the company directory, the AI account or a webhook was changed | `org.sso`, `org.scim`, `org.ai`, `org.webhook` |
| Someone connected an agent that may run commands | `agent.connect` |
| A room was made public, a page was published to the web, or an API mock server was turned on | `room.update`, `page.publish`, `mock.on` |
| The AI read text that tells an AI what to do ([what that is](ai-security.md)) | `ai.steered` |
| Which services a room's automations reach was changed | `automation.internet.save` |
| Whoever runs the server banned one of your members | `account.ban` |

### Kept

A member signing in from somewhere new, new passwords (`account.password`), people joining and leaving (`org.member.join`, `org.member.leave`, `org.member.remove`, `org.scim.add`, `org.scim.remove`, `org.sso.connect`), the audit log or a database being downloaded (`org.audit.export`, `database.dump`, `database.export`, `duckdb.dump`, `duckdb.export`, `sqlite.dump`, `sqlite.export`), package installs allowed (`sandbox.installs.allow`), Google's Android SDK licence accepted for a room (`sandbox.android.accept`), a link to a room's Android app made (`sandbox.android.link`), a public room made (`room.create`), a room's new owner (`room.member.role`), a recording watched (`interview.recording.view`) and a checkpoint deleted (`checkpoint.delete`).

## What people are told about their own account

By email, whoever they are and whichever organisation they're in:

- a sign-in from somewhere new,
- too many wrong passwords (once a day at most),
- two-factor sign-in turned off,
- a new password.

The first two are in their inbox as well.

**Somewhere new** is a browser that hasn't signed in to this account before, and that's another kind of browser or on another network than they've used in the last six months. Their first sign-in isn't: there's nothing to compare it with.

## How it's set up

Beside the events is what a careful company would change first: two-factor sign-in for everyone, a second owner, public rooms, people from outside in its rooms, single sign-on, an audit log that goes back a year, and sending these events on to a tool somebody watches.

## On to your own tools

A webhook can send every one of these events to Splunk, Datadog, Elastic or another tool as it happens, in OCSF, the shape such tools know: **Settings → Webhooks**, and choose security events. When someone looks at an event here, it's closed there too. [Webhooks](webhooks.md#security-events-for-splunk-datadog-elastic-and-others) has each tool's address and header.

Who looked at which events, and their note, is in the audit log as `security.handled`; putting one back is `security.reopened`.

## What isn't written down

- A key that was found: only what kind it is, and where.
- What a text that steers an AI said: only the file and the line.
- A webhook's whole address, which is often a key by itself: only its host.
- For wrong passwords, a name for whoever tried: nobody knows it. The address they came from is there.

An organisation's log now has its members' own account events, with the address each came from. Tell your people so, if your country's rules ask for that.

## For developers

The list, its levels and its words are in `packages/contracts/src/security-events.ts`. An action that's written to the audit log and is on that list becomes a security event. A test checks that each one is on this page and has a name in the audit log.
