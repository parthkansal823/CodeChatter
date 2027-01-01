# room.json: how a room installs, starts and runs

`.codechatter/room.json` is a file in the room, edited like any other. It says how the project installs, starts and is previewed, so everyone in the room, and anyone who forks it, gets the same thing. Every setting is optional. A room without the file still runs single files with **Run**.

You rarely write it by hand. The **Dev server** tab offers to make it: it recognises common frameworks from the project's files, and **Work it out with the AI** reads the project when it doesn't recognise anything. Framework templates come with one.

```json
{
  "install": "npm install",
  "installed": "node_modules",
  "dev": "npm run dev",
  "port": 5173,
  "databases": ["postgres"],
  "tools": ["julia", "go=1.22"],
  "run": { ".jl": "julia {file}" }
}
```

## Settings

| Setting | What it does | Limits |
|---|---|---|
| `install` | The command that installs dependencies. It runs before `dev`, and only when `installed` is missing. | 1,000 characters |
| `installed` | A path that exists once the install is done, such as `node_modules` or `.venv`. | 500 characters |
| `dev` | The command that starts the dev server. It runs in a terminal the whole room shares. | 1,000 characters |
| `port` | The port the dev server listens on, for the preview. Without it, the first port that opens is used. | 1 to 65535 |
| `databases` | Databases to start before the dev server: `postgres`, `mysql`, `mariadb`, `mongo`, `redis`. | each once |
| `tools` | Languages and programs the sandbox doesn't have, by their name on [conda-forge](https://conda-forge.org/packages/). A version can follow: `go=1.22`, `python>=3.12`. For one command only, or several versions side by side, a pipeline has [`tools` of its own](pipelines.md#several-versions-of-a-language). | 20 |
| `run` | How **Run** runs a file. See below. | 1,000 characters a command |

### A project with a `devcontainer.json`

If the room's files have a [devcontainer.json](https://containers.dev), the **Dev server** tab fills its form from it: `.devcontainer/devcontainer.json`, `.devcontainer.json`, or one in a folder of `.devcontainer`. Look it over, then save it as the room's `room.json`.

| In devcontainer.json | In the room |
| --- | --- |
| `image`, `features`, the `FROM` of its Dockerfile | `tools`, when a version is named or rooms don't have the language: `python=3.12` |
| `onCreateCommand`, `updateContentCommand`, `postCreateCommand` | `install`, one after another |
| `postAttachCommand`, or `postStartCommand` if nothing else starts the app | `dev` |
| `forwardPorts` | `port` |
| `dockerComposeFile`, and a database's port in `forwardPorts` | `databases` |
| `containerEnv`, `remoteEnv` | set before `dev` and `install`; not values from your own computer (`${localEnv:…}`) |

A room doesn't build its Dockerfile, run Docker inside or give administrator rights (`sudo`, `apt-get`). The form says so when the project asks for one of these.

Installing anything from the internet, `tools` included, needs **Package installs** to be on (the Ports tab). A room's owner turns them on, for an hour at a time.

## Running a file your own way

The keys of `run` say which files a command is for. The first match wins, in this order:

1. The file's exact path: `"scripts/seed.py"`
2. Its name: `"Makefile"`
3. Its extension: `".jl"`

In the command, `{file}` is the file being run and `{name}` is the same without its extension:

```json
{
  "run": {
    ".zig": "zig run {file}",
    ".c": "gcc -O2 {file} -o /tmp/app && /tmp/app",
    "report.py": "python3 {file} --month 5"
  }
}
```

When `run` says nothing about a file, Run uses what it knows about the language, then the file's `#!` line. If neither helps, the room asks how to run it and offers to save the answer here.

## Languages without any setup

| Where they come from | Languages |
|---|---|
| Every sandbox | Python, JavaScript, TypeScript, C, C++, Java, shell |
| The full sandbox image, or downloaded on first use | Go, Rust, Ruby, PHP, Perl, R, Kotlin, Haskell, OCaml, Elixir, Clojure, Groovy, Fortran, COBOL, Prolog, SQL, assembly |
| The full sandbox image only | Lua, C#, Racket, Pascal, Ada, D, Crystal |
| Downloaded on first use | Julia, Zig, Nim, Dart, F#, Erlang, Common Lisp, Scheme, Janet, Octave, Lean, Tcl, AWK, PowerShell, Nushell, fish |

This isn't the full list of what can run. Anything else works through `tools` and `run`.

## Examples

A Rust web service with Postgres:

```json
{
  "dev": "cargo run",
  "port": 8000,
  "databases": ["postgres"],
  "tools": ["rust"]
}
```

A Python project with its own environment:

```json
{
  "install": "python3 -m venv .venv && .venv/bin/pip install -r requirements.txt",
  "installed": ".venv",
  "dev": ".venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000",
  "port": 8000
}
```

## When something is wrong

- **"isn't a package name"** in the Dev server tab: a name in `tools` has a space, a capital letter or a dash at the start. Use the name as conda-forge writes it.
- **The install runs every time:** `installed` names a path the install doesn't make.
- **The preview stays empty:** the server has to listen on `port`. Many frameworks pick another port when theirs is taken; the Ports tab shows what's really open.
- **Rails asks for the `pg` gem, or looks for its tables in PostgreSQL:** every terminal has `DATABASE_URL`, the room's own PostgreSQL, and Rails takes it over `database.yml`. For a project on another database, put `env -u DATABASE_URL` in front of the command, as the Dev server tab suggests, or give `database.yml` a `url`: `sqlite3:db/development.sqlite3`.
- **`./gradlew` can't download Gradle:** run `gradle --version` in the project once, with package installs on. It puts the version the project asks for where `gradlew` looks. Rooms can't reach GitHub, where Gradle keeps its downloads, so `gradlew` can't get it by itself.
- **"Gradle 7.6 doesn't run on Java 21":** set a newer version in `gradle/wrapper/gradle-wrapper.properties`, or add `openjdk=17` to `tools`.
- **Gradle takes other settings than the project's:** the room's `gradle` writes `~/.gradle/gradle.properties`, which goes over the project's own, so that a build fits the room. Take its first line out and it's yours to change.
- **"This is an Android project, so it needs Google's Android SDK":** the room's owner reads and accepts its licence in the Ports tab, once for each room.
- **"building an Android app takes at least 1.5 GB":** the room is smaller than that. Its owner can pick **Large** in the Ports tab, on a server that has a larger size (`SANDBOX_LARGE_MEMORY_MB`).
- **"local.properties says the Android SDK is in C:\…":** that file belongs to somebody's own computer. Take its `sdk.dir` line out.
- **An install fails with "This room has no internet":** package installs are off. A room's owner turns them on in the Ports tab.
