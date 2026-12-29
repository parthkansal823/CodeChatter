# What to do about an alert

The [monitoring](metrics.md) writes to `ALERT_EMAIL` when something is wrong with the server. Each alert has its part here, under its name. **Urgent** ones come within seconds, and again every three hours while they last; the others once a day. When it's over, you're told that too.

`dc` is the alias from [Deploying](deploy.md#first-deploy). Grafana's **CodeChatter health** shows most of this as it happens, and **Instance admin → Health** in the app has the short version.

Whatever it is, start with these:

```sh
dc ps                          # what's running, restarting or unhealthy
dc logs --since 15m api        # or collab, runner, postgres, caddy
df -h; free -h                 # disk and memory
```

If an update came just before the trouble, [go back a version](#going-back-a-version).

## The app is down, or work could be lost

### CodeChatterServiceDown

**Urgent.** The API, collab or the runner hasn't answered for two minutes. Without the API nobody can sign in; without collab nobody can type; without the runner nothing runs, and typing still works.

1. `dc ps`: is it restarting, or gone? `dc logs --tail 100 <service>` says why, usually in its last lines.
2. A setting that's missing or wrong stops a service as it starts, and its log names the setting ([configuration.md](configuration.md)).
3. If it's there but doesn't answer: `dc restart <service>`. Before restarting **collab**, see that [CodeChatterEditsNotSaved](#codechattereditsnotsaved) isn't firing too.
4. If all three are down at once, look at the server itself: memory, disk, Docker.

### CodeChatterDatabaseDown

**Urgent.** The API can't reach the database (`database`) or Valkey (`valkey`).

1. `dc ps postgres valkey` and `dc logs --tail 100 postgres`.
2. "No space left on device" in the log: make room first ([Disk space](deploy.md#disk-space)), then `dc up -d postgres`.
3. "Too many clients": something holds its connections. `dc restart api` lets go of the API's.
4. Don't delete the database's volume to make it start. If its files are broken, [restore a backup](deploy.md#restore-the-live-database).

What people type meanwhile isn't lost while collab stays up: it keeps it, and saves it once the database is back.

### CodeChatterEditsNotSaved

**Urgent.** The database isn't taking what people write. Collab has it in memory and tries again every two seconds.

1. **Don't restart collab**, and don't update: what isn't saved yet is only there, and in the browsers that are open.
2. `dc logs --since 15m collab | grep "flush failed"` says what the database answered.
3. Put the database right: [CodeChatterDatabaseDown](#codechatterdatabasedown), or a full disk.
4. It saves by itself then. Wait until this alert is over before anything else.

### CodeChatterDiskFull

**Urgent.** There's less free than `SANDBOX_DISK_RESERVE_GB`, so no sandbox starts, and those that were filling the disk were stopped. The database usually shares that disk, and is next.

Make room: [Disk space](deploy.md#disk-space) has the commands, and the ones never to run.

### CodeChatterSandboxesNotStarting

**Urgent.** Over half of the sandboxes tried in the last fifteen minutes didn't start. Typing and chat work; Run, terminals and previews don't.

1. `dc logs --since 30m runner` has Docker's own reason.
2. "No such image": `dc up -d --build sandbox-image`.
3. "Unknown or invalid runtime": `SANDBOX_RUNTIME` names one this Docker doesn't have ([gVisor](deploy.md#gvisor)).
4. Out of memory: less for each (`SANDBOX_MEMORY_MB`, and `SANDBOX_LARGE_MEMORY_MB` for the larger ones), or asleep sooner (`SANDBOX_IDLE_MINUTES`).

### CodeChatterBackupLate

**Urgent.** The last backup that worked is over 26 hours old. Nothing is broken today; it's what you'd miss tomorrow.

1. `dc logs --tail 50 backup`: a failed one says why. It's tried again up to three times that day.
2. Usually it's the disk, or the keys to the copy away from the server (`BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`).
3. After putting it right: `dc run --rm --no-deps backup now`.

### CodeChatterNoBackup

**Urgent.** The server has been up for over a day and no backup has ever worked. `dc ps backup` shows whether it runs; then as [above](#codechatterbackuplate).

## Something isn't well

### CodeChatterFilesOrMailDown

For ten minutes the API hasn't reached the files' storage (`files`) or the mail server (`mail`). Without the first, pictures and uploads don't open. Without the second nobody new can join, and no invitation or password link goes out.

Check the service with whoever runs it, then its settings: `S3_*` or `SMTP_*`. A mail server that worked until today has often had its password changed.

### CodeChatterMailFailing

More than three messages couldn't be sent in half an hour, though the mail server may answer. `dc logs --since 1h api | grep -i mail` has its reason: over the day's limit (Gmail stops at 500), a sender it doesn't accept (`MAIL_FROM`), or an address that doesn't exist.

This alert may not reach you by mail either: set `ALERT_WEBHOOK_URL` too.

### CodeChatterAiFailing

Over half of what people asked this provider in fifteen minutes failed. What a budget stopped isn't counted: it was never asked.

1. The provider's status page, then `dc logs --since 30m api`.
2. "401" or "403": the key was changed, or its credit is gone (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`).
3. "404": the model in `AI_MODEL` is gone.
4. An organisation may use [its own AI account](for-companies.md#your-own-ai-account): then its owners have to put it right, in Settings.

### CodeChatterApiHighErrorRate

Over 5% of the API's answers were errors of its own for five minutes. `dc logs --since 15m api | grep -i error` shows which; in Grafana, **Requests per second by route** shows where. While the database is down, that alert comes instead of this one.

### CodeChatterApiSlow

One page in twenty has waited over two seconds for its data, for ten minutes.

1. Processors or memory: the last row of Grafana's **CodeChatter health**, or `docker stats --no-stream`.
2. The database: what it has been busy with longest.

   ```sh
   dc exec postgres psql -U codechatter -c "select pid, now() - query_start as since, left(query, 80) as query from pg_stat_activity where state = 'active' order by 2 desc limit 5"
   ```

3. If sandboxes use it all, give each less (`SANDBOX_CPUS`), or move to a larger server.

### CodeChatterCollabSlowStore

Saving takes over a second for one document in twenty. Nothing is lost, but the database is behind: look at it as in [CodeChatterApiSlow](#codechatterapislow).

### CodeChatterServiceStuck

A service is so busy that everything in it waits half a second or more. Look for one very large thing: a huge file in a room, an export of a whole organisation, hundreds of people in one room. If it doesn't pass, `dc restart <service>`; for collab, only if [CodeChatterEditsNotSaved](#codechattereditsnotsaved) isn't firing.

### CodeChatterRestarting

A service has started more than three times in half an hour. `dc logs --since 40m <service>` says why, just before each start. Without a reason there, Linux may have ended it for memory: `sudo dmesg | grep -i "out of memory"`.

### CodeChatterRunnerHighFailureRate

Over half of the Runs failed for ten minutes. People's own mistakes count too, so a class of beginners can cause it. If your own `print("hello")` fails as well, see [CodeChatterSandboxesNotStarting](#codechattersandboxesnotstarting).

### CodeChatterPageBreaking

One page has broken over twenty times in people's browsers in fifteen minutes. `dc logs --since 30m api | grep Browser` has each error, with where it came from. Right after an update, it can be browsers still on the old version: a reload is enough.

### CodeChatterDiskFilling

There's less free than twice what's kept for the server. Sandboxes still start. Make room today: [Disk space](deploy.md#disk-space).

### CodeChatterServerDisk

A disk of the server has under 10% left. It may be another disk than the rooms': the alert names it. [Disk space](deploy.md#disk-space) has what to remove.

### CodeChatterServerMemory

Under 10% of the memory is free. When it's gone, Linux ends whatever is largest, which can be the database. `docker stats --no-stream` shows who has it. Less for each sandbox (`SANDBOX_MEMORY_MB`, and `SANDBOX_LARGE_MEMORY_MB` for the larger ones), asleep sooner (`SANDBOX_IDLE_MINUTES`), or a larger server.

### CodeChatterServerBusy

The processors have been over 90% busy for twenty minutes. `docker stats --no-stream` shows with what. Each sandbox is held to `SANDBOX_CPUS`, so it's many of them, or an update being built.

## Someone may be up to something

### CodeChatterAccountsLocked

Over ten accounts were locked in fifteen minutes for wrong passwords. Someone forgetting theirs is one account; this is somebody trying a list. The locks are holding: nobody got in with a wrong password.

1. Where it comes from: **Instance admin → Log** lists the addresses, those that locked the most accounts first. If the app itself is down, the database says it:

   ```sh
   dc exec postgres psql -U codechatter -c "select ip, count(distinct target_id) as accounts, max(created_at) as latest from audit_events where action = 'account.locked' and created_at > now() - interval '1 day' group by ip order by accounts desc limit 20"
   ```

2. If it's a few addresses, block them in your provider's firewall.
3. Those people were told by mail. A company can do without passwords altogether, with [single sign-on](sso.md).

### CodeChatterUrgentSecurityEvents

Over five urgent [security events](security-events.md) in fifteen minutes, over every organisation. Each one's owners and admins have been told of theirs. This one is for whoever runs the server, because many at once may be one person going through them:

```sh
dc exec postgres psql -U codechatter -c "select a.created_at, a.action, a.actor_id, a.ip from security_events s join audit_events a on a.id = s.id where s.level = 'high' and a.created_at > now() - interval '1 day' order by 1 desc limit 20"
```

If it's one account, **Instance admin → Users → Ban** closes everything it has open. **Instance admin → Log** shows what happened to it before: sign-ins locked, a password changed, an agent connected.

## The one that's always on

### CodeChatterWatchdog

You don't get this one yourself: it goes to `ALERT_HEARTBEAT_URL` every few minutes, to say the monitoring works. When the service behind that address tells you it stopped, the server or its monitoring is down: `dc ps prometheus alertmanager`.

## Going back a version

Take a backup, check out the commit from before the update, and build it:

```sh
dc run --rm --no-deps backup now
git log --oneline -10
git checkout <the commit from before>
dc up -d --build
```

The database keeps its newer tables, and the version just before works with them. When it's put right, go back to `main` and update as usual.
