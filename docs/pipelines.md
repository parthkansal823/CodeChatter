# Pipelines

A pipeline runs your commands stage by stage in the room's sandbox: check, test, build, and whatever comes after. It's the job Jenkins or GitHub Actions does, before anything is pushed. You start one by hand, or it starts by itself: on a schedule, after a commit, when files change, or from the chat.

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
    run: npm test
    retry: 1

  - name: Go live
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
| `ask` | A question someone answers before it goes on. A no stops the run, and so does an hour without an answer |

And, for a stage with `run` or for each of its `steps`:

| | |
|---|---|
| `in` | The folder it runs in, from the room's top |
| `env` | More variables, over the pipeline's |
| `timeout` | Minutes it may take |
| `retry` | How many more times to try it if it fails, up to 3 |
| `optional` | `true`: if it fails the run goes on, and ends as "Passed with warnings" |

## What a command gets

- The room's files, in `/workspace`: the same ones everyone is editing, as they are when the command runs. What it writes there shows up in the room, too.
- The room's `.env`, as Run gives it: the one in the step's folder, then those above it. Put secrets there, not in the pipeline's file.
- The tools in the sandbox, and any the room added.
- `CI=true`, and these:

| Variable | What it says |
|---|---|
| `PIPELINE`, `PIPELINE_RUN` | The pipeline's name, and this run's id |
| `PIPELINE_TRIGGER` | What started it: `manual`, `schedule`, `commit`, `push`, `files` or `chat` |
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

## Runs

- One run goes at a time in a room, and up to ten wait their turn.
- Everyone who can run code sees the same runs, live. A step's output shows as it comes, and **Ask the AI why** hands a failed one to the AI.
- **Stop** ends what's running, and `finally` still runs. **Stop now** ends that, too.
- The last 20 runs of each pipeline are kept, 100 in a room, each step's output up to 2 MB. They're in the sandbox's own disk, so rebuilding the sandbox from nothing loses them.
- Pipelines aren't available in interviews.

## Not there yet

- Keeping files a run made (artifacts), and passing them between runs.
- A push to GitHub made outside CodeChatter starting one.
- Conditions on a stage, and running a pipeline over several versions of a language at once.
