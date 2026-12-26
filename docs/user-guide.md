# Using CodeChatter

A room is a project that several people work in at once: the same files, a computer of its own to run them on, a chat, and tools beside the code. Everything happens in the browser.

## Start a room

1. Open the dashboard and choose **New room**.
2. Start from a template, a GitHub repository, or an empty room. A framework template (React, Vue, Svelte, Next.js, FastAPI, Django, Spring Boot and more) comes ready to start.
3. The room opens. What you type is saved as you type; there's no Save to remember.

## Bring people in

**Share** in the title bar has an invite link and a room code. People who open the link join as editors. In the same menu the owner chooses whether they join straight away or wait to be approved.

A room is private unless its owner makes it public. A public room is listed in Explore, where anyone signed in can look at it and make a copy, and can't change it. Its owner can also let anyone ask to join, or join as a viewer.

The owner sets each person's role in the People panel (the faces in the title bar):

| Role | Look and chat | Run code | Edit files, use terminals, invite | Manage or delete the room |
|---|---|---|---|---|
| Owner | ✓ | ✓ | ✓ | ✓ |
| Editor | ✓ | ✓ | ✓ | |
| Runner | ✓ | ✓ | | |
| Viewer | ✓ | | | |

A room can have several owners, and always keeps at least one.

## Work in the same file

You see everyone's cursor and name. In the People panel, **Follow** keeps your view on someone else's. **Present** (the More menu) brings everyone to yours.

Add a comment to a line with `Ctrl+Alt+M`. **Tours** walk someone through the code one stop at a time. **History** keeps checkpoints of the whole room to compare with and go back to.

## Run code

Press **Run**, or `Ctrl+Enter`. The output is shared, so everyone sees the same result. The panel under the editor has:

- **Output:** what the last run printed. It can also take input.
- **Problems:** what the language's tools say about your files.
- **Tests:** give an input and the output you expect, and run them all.
- **Ports:** what's listening in the sandbox, its preview, and package installs.
- **Dev server:** start your app, for everyone.
- **Terminals:** up to four of your own. Don't know the command? Press `Ctrl+I`, say what you want, and the AI suggests one. It runs only when you say so, and warns you when something could be lost.

Common languages work straight away. When Run doesn't know a file, it asks how to run it and can remember the answer for the room. [room.json](room-config.md) has every option.

### Start your app

In **Dev server**, press **Start**. If the room doesn't say how its app starts yet, it suggests commands from the files, or **Work it out with the AI** reads the project. Check the commands, then save them. The preview opens beside the code.

### Packages

A room has no internet. When you need to install something, the room's owner opens **Ports** and allows package installs for an hour. That lets the room reach package registries (npm, PyPI, crates.io and so on) and nothing else.

### Databases

**Databases** starts PostgreSQL, MySQL, MariaDB, MongoDB or Redis in one click. Your code finds the address in its environment, for example `DATABASE_URL`. The tool has a console, a table browser and backups.

## Use the AI

The **AI** panel answers questions about the code, writes changes you accept or refuse, and, as an agent, runs commands you approve. It also:

- finishes the line you're typing (Settings, **AI suggestions**);
- explains an error from a run;
- draws a diagram from the code;
- sums up a room for someone who's just arrived;
- answers from the whole codebase, with the places it found.

If the panel says the AI is off, whoever runs your CodeChatter hasn't set it up, or your organisation has turned it off.

### Werk, an agent that works by itself

**Apps → Werk** gives a whole task to [Werk](https://github.com/n8n-io/werk), n8n's open-source agent. It works in the room's sandbox and shows each step as it goes.

1. Choose what it may do. **Look only** reads the code and answers. **Make changes** also edits files and runs commands, without asking before each one.
2. Write the task, and press Enter. Say what "done" looks like: "Add tests for `cart.py`, and make them pass".
3. Watch, or carry on working. Everyone in the room sees its changes as they happen. **Stop** ends it.

To undo what it did, open **History** and restore the checkpoint named "Before Werk". It uses the same AI as the rest of the room, so a small local model will manage small tasks better than big ones.

### Your own agent

**Settings → Agents** lets an agent of your own into your rooms, such as [Nod](https://github.com/n8n-io/nod), n8n's open-source personal agent. You choose the rooms, and whether it only looks, edits, or runs commands too. [Your own agent in your rooms](nod.md) has the steps.

The same tokens work from your own terminal and CI: `cc` copies a room's files to a folder, keeps the two the same while you use your own editor, and runs commands in the sandbox. See [the API and `cc`](api.md).

## The tools

Open them from **Apps**.

| For | Tools |
|---|---|
| Writing and planning | Docs, Tasks, Design, Whiteboard, Diagrams |
| Building and running | API (send and keep requests), Automations (flows that run by themselves), MCP, Kubernetes |
| Checking | Analysis (linters, security, secrets), Prompts, Dependencies |
| Data | Databases, Lakehouse (Spark, Delta Lake, MLflow), Flow (dbt) |
| Beside the code | AI, Werk, Notes, Tours, Activity, References |

## GitHub

Start a room from a repository, then commit, push to a branch and open pull requests from **Source control** (`Ctrl+Shift+G`). Add your GitHub token in Settings first. Before anything is sent, the changes are checked for passwords and keys.

## Keys worth knowing

| Keys | Does |
|---|---|
| `Ctrl+P` | Go to a file |
| `Ctrl+Shift+P` | Every command |
| `Ctrl+Enter` | Run |
| `Ctrl+\`` | The panel and terminals |
| `Ctrl+I`, in a terminal | Ask the AI for a command |
| `Ctrl+Shift+F` | Search every file |
| `Ctrl+Shift+O` | Go to a function or heading |
| `Ctrl+\` | Split the editor |
| `F5` | Debug |
| `Ctrl+K Z` | Zen mode |
| `Ctrl+K Ctrl+S` | See and change every key |

On a Mac, use Cmd for Ctrl. Settings also has Vim and Emacs keys.

## Your account

Settings has your theme and editor preferences, your password, two-factor sign-in, and where you're signed in. **Account security → Your data** downloads what CodeChatter keeps about you, or deletes your account. It shows what would be deleted before you confirm.

## When something doesn't work

- **"This room has no internet":** package installs are off. Ask the room's owner.
- **The first Run is slow:** the room was asleep, or is fetching a language for the first time.
- **You can't type:** your role is Runner or Viewer. Ask an owner.
- **The preview is blank:** look at **Ports** to see whether your app is listening, and at its terminal for errors.
- **Everything looks stuck:** restart the sandbox from **Ports**. Your files are safe.
