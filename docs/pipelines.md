# Pipelines

A pipeline runs your commands stage by stage in the room's sandbox: check, test, build, and whatever comes after. It's the job Jenkins or GitHub Actions does, before anything is pushed. You start one by hand, or it starts by itself: on a schedule, after a commit, when files change, or from the chat. A script or CI can start one, too.

Open **Pipelines** from Apps. **Make a pipeline** writes the first one from the files in the room (its lint, types, tests and build), and you change it from there.

## The file

Each pipeline is a file in the room's `pipelines/` folder, ending in `.yaml` or `.yml`. The editor completes it and marks mistakes as you type.

```yaml
name: Check

on:                        # what starts it by itself, once it's turned on in Pipelines
  schedule: "0 2 * * *"
  timezone: Asia/Kolkata
  commit: true

env:
  NODE_ENV: test

stages:
  - name: Install
    run: "[ -d node_modules ] || npm install"

  - name: Check
    steps:                 # side by side
      - { name: Lint, run: npm run lint }
      - { name: Types, run: npm run typecheck }

  - name: Test
    matrix:                # once with each of these
      NODE: [22, 24]
    tools: nodejs=$NODE
    run: npm test
    retry: 1
    keep: coverage         # files to download afterwards

  - name: Go live
    when: manual           # not when it started by itself
    ask: Put it live?      # someone in the room answers first
    run: ./deploy.sh

finally:                   # runs at the end, whatever happened
  - name: Clean up
    run: rm -rf .cache
```

| At the top | What it is |
|---|---|
| `name` | What it's called. The file's name if you leave it out |
| `on` | What starts it by itself (below) |
| `env` | Variables every command gets |
| `timeout` | Minutes the whole run may take: 30 if you leave it out, 240 at most |
| `stages` | What it does, in order. A stage starts once the one before it has passed |
| `finally` | Stages that run at the end whether the rest passed, failed or was stopped. They have ten minutes, and can't ask |

| A stage has | What it is |
|---|---|
| `name` | What it's called |
| `run` | Its command, in bash. Several lines go under a `\|`, and it stops at the first that fails |
| `steps` | Up to ten commands that run side by side, each with its own `run` and, if you like, `name` |
| `matrix` | With `run`: runs it once for each of a few values ([below](#several-versions-of-a-language)) |
| `when` | When it runs at all ([below](#stages-that-dont-always-run)). Always, if you leave it out |
| `ask` | A question someone answers before it goes on. A no stops the run, and so does an hour without an answer |

And, for a stage with `run` or for each of its `steps`:

| | |
|---|---|
| `in` | The folder it runs in, from the room's top |
| `tools` | What it needs that the room doesn't have, or has in another version ([below](#several-versions-of-a-language)) |
| `env` | More variables, over the pipeline's |
| `timeout` | Minutes it may take |
| `retry` | How many more times to try it if it fails, up to 3 |
| `optional` | `true`: if it fails the run goes on, and ends as "Passed with warnings" |
| `keep` | Files to keep with the run ([below](#keeping-what-a-run-makes)) |

## Several versions of a language

`tools` gives a command programs of its own, from [conda-forge](https://conda-forge.org/packages/). They're named as in [room.json](room-config.md), up to ten of them: `python=3.12`, `nodejs=22`, `openjdk=17`, `go=1.22`. Nothing else in the room sees them, so its own Python stays as it was.

`matrix` runs the stage's command once for each value, with the value as a variable. `$PYTHON` works in `run`, and also in `tools`, `in` and `keep`:

```yaml
- name: Test
  matrix:
    PYTHON: [3.10, 3.12, 3.13]
  tools: python=$PYTHON
  run: |
    pip install -r requirements.txt
    pytest
```

- It becomes a step for each, called `PYTHON 3.10` and so on, with its own output and its own kept files. They run one after another, as they share the room's folder. If one fails the others still run, and then the stage has failed.
- Two names make every combination: `PYTHON` with three values and `DB` with two are six steps. Ten is the most.
- It isn't only for versions. `matrix: { APP: [api, web] }` with `in: apps/$APP` runs the same command in two folders.
- Write `3.10` as it is: every value is read as text, so it doesn't turn into 3.1.
- The first run downloads each version, which needs package installs to be on, and takes from ten seconds to a minute or two each. After that they're there, with installs off too. A Python takes about 150 MB of the room's disk; `rm -rf ~/.cc-tools/with` in a terminal gives it all back.
- What a command installs into its version (`pip install`, `npm install -g`) stays there for the next run.

In a terminal, `cc-tool with python=3.12 -- python app.py` does the same for one command.

## Stages that don't always run

`when` says what has to be so for a stage to run. Otherwise it's skipped, which changes nothing about how the run ends.

| `when` | It runs if |
|---|---|
| `manual`, `schedule`, `commit`, `push`, `files`, `chat`, `api` | that's what started the run. Name several as a list: `[schedule, commit]` |
| `failed` | the run failed. Only under `finally` |
| `passed` | the run passed, with warnings or without. Only under `finally` |

Both kinds together mean both: `when: [failed, schedule]` under `finally` is for a nightly run that failed. A run someone stopped neither passed nor failed.

## Keeping what a run makes

`keep` names files to keep with a run: a build, a coverage report, screenshots of a test that failed. They're listed under the run, and download as one zip for each step.

```yaml
- name: Build
  run: npm run build
  keep: [dist, "reports/**/*.xml"]
```

- Each is a file, a folder with all that's in it, or a pattern, from the folder the command runs in. Up to ten.
- They're kept when the step fails as well, but not when someone stops it.
- If there's nothing there, the run says so. The step doesn't fail for it.
- One step keeps up to 200 MB, in 5,000 files. All the runs in a room keep up to 1 GB, and the oldest make way.
- A `.env` is never kept, nor a file outside the room that a link leads to.

## What a command gets

- The room's files, in `/workspace`: the same ones everyone is editing, as they are when the command runs. What it writes there shows up in the room, too.
- The room's `.env`, as Run gives it: the one in the step's folder, then those above it. Put secrets there, not in the pipeline's file.
- The tools in the sandbox, and any the room added.
- `CI=true`, and these:

| Variable | What it says |
|---|---|
| `PIPELINE`, `PIPELINE_RUN` | The pipeline's name, and this run's id |
| `PIPELINE_TRIGGER` | What started it: `manual`, `schedule`, `commit`, `push`, `files`, `chat` or `api` |
| `PIPELINE_BY` | Who started it |
| `PIPELINE_EVENT` | A JSON file about what started it: the commits, the files, the chat message. Only when something did |

The sandbox has no internet unless the room's owner turned on package installs, so a step that downloads or deploys needs that.

## Starting by itself

`on` says what starts a pipeline. It counts once someone who can run the room's code turns on **Start by itself** in the tool, because a file can arrive with a pull or an import. Turning one on or off goes in the organisation's audit log. A room can have ten turned on.

| In `on` | Starts it |
|---|---|
| `schedule`, `timezone` | At these times, as cron: minute, hour, day, month, weekday. Put it in quotes. UTC if you name no timezone |
| `commit: true` | After a commit made with git in the sandbox |
| `push: true` | After the room's files are committed to GitHub from Source Control |
| `files` | When files matching these change: `src/**`, or a list |
| `chat` | When a chat message starts with this: `/deploy`. What follows it is `args` in the event |

- It runs with nobody in the room: the sandbox wakes for it, and stays up until it's over.
- Whoever turned it on is told in their notifications when it starts failing, once, and again only after it has worked in between.
- Change `on` in the file and the next run picks it up. Press **Update** to have it at once.
- Files a run changes don't start pipelines, so one can't set itself off that way. A commit it makes does: leave `commit` out of one that commits.
- [Automations](user-guide.md#the-tools) can start from a pipeline, too: "A pipeline fails" and "A pipeline finishes" are among the room's events.

## From a script or CI

With [`cc`](api.md) and a token that may edit and run:

```sh
cc pipelines                       # what there is, and how each last ended
cc pipeline check --save reports   # runs one, shows what it prints, and brings back what it kept
```

`cc pipeline` ends with 1 if the run failed, so a CI job fails with it. What it checks is the room's files as they are, not the ones CI has. A question a stage asks is still answered by someone in the room. The [REST API](api.md#pipelines) does the same.

## Runs

- One run goes at a time in a room, and up to ten wait their turn.
- Everyone who can run code sees the same runs, live. A step's output shows as it comes, and **Ask the AI why** hands a failed one to the AI.
- **Stop** ends what's running, and `finally` still runs. **Stop now** ends that, too.
- The last 20 runs of each pipeline are kept, 100 in a room, each step's output up to 2 MB. They're in the sandbox's own disk, with the files they kept, so rebuilding the sandbox from nothing loses them.
- Pipelines aren't available in interviews.

## Not there yet

- A push to GitHub from outside CodeChatter starting one. The room still has its old files then, so the run would check the wrong code. Pull them into the room first, then press **Run**.
