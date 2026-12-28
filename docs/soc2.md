# CodeChatter and SOC 2

SOC 2 is a report by an independent auditor on how an organisation looks after its customers' data. **CodeChatter isn't certified, and installing it doesn't make you so.** You run it on your own server, so your audit covers your organisation, with CodeChatter as one of the systems in it.

This page is for whoever prepares that audit. It says, for each of the auditor's criteria, what the product does and where to see it, and what's left for you to do. If your auditor uses other words for the same thing (ISO 27001, for one), the two columns still hold.

The numbers (CC6.1 and so on) are those of the AICPA's Trust Services Criteria. The descriptions are ours, and shorter: the auditor goes by the original.

- [What an auditor asks for](#what-an-auditor-asks-for), and where to get it
- [Security](#security), which every SOC 2 report covers
- [Availability](#availability), [confidentiality](#confidentiality), [processing integrity](#processing-integrity) and [privacy](#privacy), which are your choice
- [What isn't there](#what-isnt-there)
- [Through the year](#through-the-year)

## What an auditor asks for

| They ask | Where it is |
|---|---|
| Who has access, and with which role | **Settings → Members**. With a [company directory](scim.md), your identity provider has it, with its dates |
| That people who left were taken out in time | **Settings → Audit log**, action "Removed someone from the organisation", as CSV, beside your HR list |
| That two-factor sign-in is required | **Settings → Policies**, and `org.policy` in the audit log for since when |
| Who did what | **Settings → Audit log**: person, action, time and address, up to 100,000 events as CSV |
| That someone looks at what's suspicious | **Settings → Security**: each event has who looked at it, when, and their note. Those are in the audit log too |
| That alarms reach someone | The mails from the [monitoring](metrics.md), and your own log of what was done about each |
| That backups work | `dc logs backup`, Instance admin → Health, and your notes of each [restore drill](deploy.md#monthly-restore-drill) |
| How changes get in | The repository's history, and its Actions: every push has its tests and scans |
| That known problems in packages are dealt with | The `security` job in those Actions, on every push |
| How data is encrypted | [Security → Secrets](security.md#secrets), and [ADR 0013](adr/0013-encryption-at-rest.md) |

**First of all:** set how long the audit log is kept (**Settings → Policies → How long things are kept**) to at least the time your report covers, and a few months more. Unset, it's kept for good.

## Security

### CC1 to CC5: how you're run

These are about your organisation: who's responsible, how you weigh risks, what people are told, and whether anyone checks. No software does that for you. What helps:

| Criterion | In CodeChatter | Yours |
|---|---|---|
| CC1 People and responsibility | Roles that separate owners, admins and members | Who owns this system; background checks; a code of conduct |
| CC2 Telling people | The audit log and security events; alerts to owners and admins; candidates are told what an interview records ([interviews](interviews.md)) | Your security policy, training, and how people report a problem |
| CC3 Risks | [Security](security.md) says what the design assumes and what it doesn't protect against; [ai-security.md](ai-security.md) does the same for the AI, by OWASP's list | Your own list of risks, looked at every year. Start with the known gaps on those two pages |
| CC4 Checking | Scans and attacks on every push ([testing.md](testing.md)), and Settings → Security | Someone who looks at the results, and an outside penetration test |
| CC5 Rules put to work | [Policies](for-companies.md#policies) the server enforces: two-factor sign-in, outsiders, public rooms, the AI, the internet | Your written policies. Set CodeChatter's to match |

### CC6: who gets in

| Criterion | In CodeChatter | Yours |
|---|---|---|
| CC6.1 Access is limited | A session for every route unless marked public, and a test that goes through all of them. Passwords as argon2id, two-factor sign-in, [single sign-on](sso.md). Encryption at rest with a key for each room | Require single sign-on or two-factor sign-in. Keep `DATA_KEY` in a password manager, away from the backups. Protect the server's own logins |
| CC6.2 Joining and leaving | Invitations, a [company directory](scim.md) (SCIM), or your domain's addresses. Removing someone closes what they have open at once | Approve who joins. Remove people the day they leave, or let the directory do it |
| CC6.3 No more than needed | Roles in the organisation and in each room, checked by the server on every request. An organisation's owner can't open a private room they aren't in | Look through members and roles every quarter, and write down that you did |
| CC6.4 The building | – | Your hosting provider's own SOC 2 report covers it |
| CC6.5 Getting rid of it | Deleting a room deletes its files, chat and stored pictures. Backups still have them until those are gone: six months, unless you change it | Wipe or destroy disks you give back |
| CC6.6 Keeping outsiders out | Only Caddy faces the internet. Rooms' code can't reach the app, other rooms or the internet. Limits on sign-ins and requests, and an account locks after wrong passwords | A firewall that opens only [the ports needed](deploy.md#first-deploy). SSH by key. [gVisor](deploy.md#gvisor) if people you don't know run code |
| CC6.7 On the way | HTTPS only, with HSTS. Exports, downloads of databases and commits to GitHub are in the audit log | Encrypt the laptops that exports land on |
| CC6.8 Unwanted software | People's code runs in containers without rights, on a read-only system. Installs are off until a room's owner allows them, and an organisation can forbid them | Keep unapproved software off the server |

### CC7: noticing, and doing something about it

| Criterion | In CodeChatter | Yours |
|---|---|---|
| CC7.1 Known weaknesses | Packages, code, images and every old commit are scanned on every push; a serious finding stops the build | Update every month. Update the server's own system |
| CC7.2 Watching | [Security events](security-events.md), and [alerts](alerts.md) about the server, such as many accounts locked at once | Turn the [monitoring](metrics.md#on-a-server) on, with an `ALERT_EMAIL` somebody reads |
| CC7.3 Is it an incident? | Three levels, and what to do about each kind. They can go on to your own tool (Splunk, Datadog, Elastic) [as they happen](webhooks.md) | Decide who judges it, and within what time |
| CC7.4 Dealing with it | Take someone out of the organisation and all its rooms, or change a policy for every room; an instance admin can sign someone out everywhere or ban the account. Each works at once. [What to do about each event](security-events.md) and [each alert](alerts.md) | An incident plan with names and phone numbers, and who tells customers and authorities |
| CC7.5 Getting back | Nightly backups, checked as they're made, and a restore that doesn't touch the live database until it has worked | Practise a restore every month. Write down what each incident taught you |

### CC8 and CC9: changes, and what could go wrong

| Criterion | In CodeChatter | Yours |
|---|---|---|
| CC8.1 Changes | Every push runs types, unit tests, the whole app's end-to-end tests and the scans. Database changes are files in the repository, tried on an empty database first | On GitHub, protect `main`: a pull request, a second person's review and green checks before anything gets in. **The repository doesn't enforce that by itself** |
| CC9.1 Interruptions | Backups away from the server; edits kept while the database is away | How long you can be without it, and what people do meanwhile |
| CC9.2 Suppliers | Each is optional and off until you set it up: an AI provider, GitHub, Google, the services automations call. An organisation can use [its own AI account](for-companies.md#your-own-ai-account) | A list of those you use, with their own reports: hosting, mail, AI, storage |

## Availability

| Criterion | In CodeChatter | Yours |
|---|---|---|
| A1.1 Enough capacity | Limits for each room (memory, processors, disk, time) and for each organisation (AI tokens, sandbox hours). Dashboards, and alerts before the disk or memory is gone. A [load test](load-testing.md) | Look at the dashboards every quarter, and grow the server in time |
| A1.2 Backups and surroundings | Nightly, verified, with a copy away from the server | Turn that copy on (`BACKUP_S3_URL`). Power, cooling and the rest are your provider's |
| A1.3 Trying it out | [A drill](deploy.md#monthly-restore-drill) that restores into a database of its own | Do it every month, and keep a note of the date and the counts |

What's promised to your own customers (how much of the time it's up, how fast you answer) is yours to write. CodeChatter runs on one server; it doesn't take over by itself on a second one. [On Kubernetes](../infra/helm/codechatter/README.md) the cluster restarts what falls over.

## Confidentiality

| Criterion | In CodeChatter | Yours |
|---|---|---|
| C1.1 Knowing it and guarding it | Rooms are private until someone makes them public. Code, chat, interviews and keys are encrypted at rest. [No AI is shown a key or password](security.md#what-goes-to-an-ai-provider). Keys in code, chat and commits are pointed out | Tell people what may and may not go into a room. Encrypt the server's disk: running sandboxes' files are on it |
| C1.2 Getting rid of it | Chat, the audit log and unused rooms go after the time you set | Set those times. Have a rule for exports people have downloaded |

## Processing integrity

This one is for systems whose results others rely on, such as payments. For most, CodeChatter isn't in it. If you hire with [interviews](interviews.md), it may be:

| Criterion | In CodeChatter | Yours |
|---|---|---|
| PI1.1 to PI1.5 Complete, correct, on time | Hidden tests run the same way for everyone, in a container of their own that the candidate can't reach. Interviewers don't see each other's scorecards before writing theirs. What happened is recorded as it happened | A person decides, not the marks or the AI. Go through a new question's tests yourself first |

## Privacy

| Criterion | In CodeChatter | Yours |
|---|---|---|
| P1 and P2 Telling and asking | Candidates see what's recorded and agree before it starts | Your privacy notice. **Legal advice before recording candidates**, as the rules differ by country |
| P3 and P4 No more than needed, for no longer | Recordings go after 30 days, and the AI's traces after 14. Page speed and errors are counted without the person | Set how long chat and rooms are kept |
| P5 Seeing and correcting it | **Account security → Your data**: anyone downloads what's kept about them, or deletes their account | Answer the requests that come another way |
| P6 Giving it to others | Nobody, unless you set them up: see CC9.2 | Agreements with each (a DPA) |
| P7 Correct | People change their own name | – |
| P8 Complaints | – | Someone who answers |

## What isn't there

Better said now than found by the auditor:

- **A page for the server's own log.** What instance admins do, and accounts locked over all organisations, is kept in the database, and only a query shows it ([an example](alerts.md#codechatteraccountslocked)).
- **An audit log that can't be changed.** Whoever runs the server can change its database. Send events to a tool of yours [as they happen](webhooks.md): that copy is out of their reach.
- **An address to report security problems to.** Choose one, and publish it.
- **SAML.** Single sign-on is by OpenID Connect.
- **An outside penetration test.** The [review before launch](security.md#the-review-before-launch) was the project's own.

## Through the year

| When | What |
|---|---|
| Every day | Alerts and urgent security events, by whoever has the mailbox |
| Every week | Settings → Security: look at what's open, and leave a note |
| Every month | Update CodeChatter and the server. Restore a backup, and write down that you did |
| Every quarter | Go through members, roles, instance admins and webhooks. Look at the capacity |
| Every year | Your risks, your suppliers' reports, your incident plan (try it once), a penetration test |
