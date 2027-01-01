# Using CodeChatter

A room is a project that several people work in at once: the same files, a computer of its own to run them on, a chat, and tools beside the code. Everything happens in the browser.

## Start a room

1. Open the dashboard and choose **New room**.
2. Start from a template, a GitHub repository, or an empty room. A framework template (React, Vue, Svelte, Next.js, FastAPI, Django, Spring Boot and more) comes ready to start, and so do [phone apps](#phone-apps) in Kotlin, React Native and Flutter. Three start as [an AI project](#build-an-ai-app).
3. The room opens. What you type is saved as you type; there's no Save to remember.

## Your company's organisation

If your company is on CodeChatter and lets its people join, your Rooms page offers it: **Join**. Unless your account is new, we send a link to your address first, to be sure it's yours. **Not now** puts the offer away on this device.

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

### Your status

Press the smiling face beside your name in the People panel, or **Set your status** in the menu at the bottom left of the dashboard. Choose **Available**, **Busy**, **Away** or **Do not disturb**, add a few words such as "In a review", and say how long it lasts. It ends by itself. Everyone you share a room with sees it on your picture, and the words when they point at it.

- **Away** also shows by itself after 15 minutes without a key or the pointer, in every tab and on every device you have open. It goes when you're back. A status you chose stays as it is.
- **Do not disturb** stops the messages that pop up, and the email about what you haven't read waits until it ends. The bell still counts, so nothing is missed.
- **Do not disturb on a schedule** is below your status: press **Set times** and choose the days and hours. It begins and ends by itself, by the clock where you were when you set it. A status you choose meanwhile holds until those times are over. Others see that you don't want to be disturbed, and until when, but not your schedule.

## Work in the same file

You see everyone's cursor and name. In the People panel, **Follow** keeps your view on someone else's. **Present** (the More menu) brings everyone to yours.

Add a comment to a line with `Ctrl+Alt+M`. **Tours** walk someone through the code one stop at a time. **History** keeps checkpoints of the whole room to compare with and go back to.

Something worked yesterday and fails today? In History, press **When did it break?** and type the command that fails, such as `npm test`. After a Run or a test has failed there's nothing to type: the same button is beside the output and beside the test. It's tried on earlier versions of the files, in a separate copy, until the edit that broke it is found: whose it was, when, and the lines it changed. **Put back** returns a file to how it was before that edit; later edits to that file go too, and History keeps the files from just before. There's no internet or database in the copy, and it has the packages installed now, so a command that needs others can't be judged fairly.

Wondering why a line is the way it is? Right-click it, or select a few, and pick **Why is this code here?** It's also in the command palette. You see who wrote which part and when, what was said in chat around then (messages that name the file or something in the code are marked), whether an AI wrote it and who accepted that, the comments on it, and the next commit to GitHub. **See the file before this** compares the file with how it was, and **Ask the AI to explain** sends the AI these lines and what's shown. It all comes from what the room already keeps, which everyone in the room can see. In an interview's room, only the interviewers can ask.

## Talk to each other

- **Chat** (in the title bar) is the room's, and it's kept. New messages are counted on its button and on your Rooms page, and a line shows where you stopped reading. The magnifying glass searches all of it.
- **Call** starts a video call, or joins the one that's on. Turn your camera on or off, mute yourself, share your screen, and put a video in a small window of its own to keep it in sight in another tab. Leaving the room leaves the call.
- **Notes** (in Apps) has **Room notes**, which everyone writes together, and **My notes**, which only you can open. Above them is a timer the room shares: time to work, then a break.
- **The bell** has what you missed: mentions, comments, and what happened in your rooms. What you haven't read comes by email once a day at most. Settings turns that off.

## Keep keys out of the code

Keys and passwords go in a file called `.env`, one on each line: `STRIPE_KEY=…`. Everyone in the room can still open it, but it doesn't travel with your code: `.env` stays out of git, and [the AI never sees the values](#use-the-ai).

When a key ends up somewhere else, the room says so:

- **In code:** it's underlined, and listed in Problems. Press `Ctrl+.` on it and pick **Move it to .env**: the key goes there, and the code reads it from there. **Not a secret** stops the warning for a test value.
- **In chat or a comment:** you're asked before it's sent, and can send it with the key hidden.
- **Before the room is public:** you see which files have keys in them.

A key that others could have seen is best replaced with a new one: the room's History remembers the old one, and so do its deleted files.

## Run code

Press **Run**, or `Ctrl+Enter`. The output is shared, so everyone sees the same result. The panel under the editor has:

- **Output:** what the last run printed. It can also take input.
- **Problems:** what the language's tools say about your files.
- **Tests:** give an input and the output you expect, and run them all.
- **Ports:** what's listening in the sandbox, its preview, what the room uses (processor, memory, disk), and package installs.
- **Dev server:** start your app, for everyone.
- **Terminals:** up to four of your own. Don't know the command? Press `Ctrl+I`, say what you want, and the AI suggests one. It runs only when you say so, and warns you when something could be lost.

Run, Tests and Debug give your program the settings in `.env`: the one beside the file, then those in the folders above. The dev server and terminals leave that to your framework.

Common languages work straight away. When Run doesn't know a file, it asks how to run it and can remember the answer for the room. [room.json](room-config.md) has every option.

### Debug

Click left of a line number (or press `F9`) for a breakpoint, then `F5`. The program stops there for everyone in the room, with its variables, its call stack and a console to try things in. It works for Python, C, C++, Go, Java, JavaScript and TypeScript.

- **An app started by a script:** in **Run and debug**, pick the script from your `package.json` (`npm run dev`). Breakpoints work in every Node process it starts.
- **Several processes:** they're listed under **Threads and processes**. Click a paused one to look at it. That's only for you: the others stay where they are.
- **Arguments, environment, another folder:** add a `launch.json`, written as for VS Code. For Node, `runtimeExecutable` and `runtimeArgs` start your file with something else, such as `tsx`.
- **TypeScript you compile first:** breakpoints in `src/` work when the build writes source maps (`"sourceMap": true`).

### Start your app

In **Dev server**, press **Start**. If the room doesn't say how its app starts yet, it suggests commands from the files, or **Work it out with the AI** reads the project. Check the commands, then save them. The preview opens beside the code.

**Browser**, over the editor, shows a dev server's page with what a developer needs:

- **Any server, any size:** choose the server, type a path, and look at the page as a phone or a tablet shows it.
- **Click to code:** press its button, then anything on the page, and the file opens at the line that made it. It works for React, Vue, Svelte and plain HTML.
- **DevTools:** what the page logged, its requests, elements, speed, storage, and what search engines will see. **Lighthouse** is Google's own report, run in the room.

### Packages

A room has no internet. When you need to install something, the room's owner opens **Ports** and allows package installs for an hour. That lets the room reach package registries (npm, PyPI, crates.io and so on) and nothing else.

**Find and add one:** open **Dependencies** and look under **Add a package**. It searches npm, crates.io, RubyGems and Packagist. PyPI and Go have no search, so type the package's exact name there. Open one to see what to know first:

- **A name that's nearly a well-known one** (`lodahs`), which is how people are tricked into installing the wrong thing.
- **Known problems** in that version, a version that came out within the last three days, a package hardly anyone uses, and one its maker has given up.
- **Reported as harmful:** it can't be added from there.

**Add** installs exactly the version you looked at, in your **Task** terminal, and your project's list of packages (`package.json`, `requirements.txt` and so on) changes with it. For a package you already have, **Update** beside its known problems does the same.

**Gradle projects** (Java, Kotlin): type `gradle build` or `gradle test` in a terminal. The room gets the version the project asks for, once, and runs it with settings that fit the room's memory. After that, `./gradlew` works too.

### Phone apps

**Android apps:** start from the **Android app** template, or open a project of your own. Android's tools are Google's, and Google asks that a person accepts their licence first:

1. In the **Dev server** tab (or **Ports**), the room's owner presses **Read the licence** and, if they agree, **I accept the licence**. That's once for each room. It needs package installs on, which the same window offers.
2. Press **Start**, or type `gradle assembleDebug` in a terminal. Android's build tools download what the project asks for.
3. The app that was built is listed in both tabs, under **Built apps**. **Download** saves it on your computer.

**On a phone:** press **On a phone** beside the app, and scan the code with the phone's camera. The link behind it works for 15 minutes. Whoever has it can download the app without signing in, so share it only with people who may have the app. Then:

- Open the file once it has downloaded. If Android asks, allow the browser to install apps, and go back.
- If it won't install over a copy from Android Studio or another room, remove that copy first. Each room signs its apps with a key of its own.
- The phone has to be able to reach CodeChatter: a link made at `localhost` only works on the same computer.
- A release build that nobody has signed (`app-release-unsigned.apk`) is listed too, but phones refuse it.

Interviews and demo rooms have no such links, nor do organisations that don't allow public rooms or people from outside. Downloading works everywhere.

The first build of a room downloads Google's SDK, and turns the app's libraries into a phone's format. The template's took two to three minutes with 1.5 GB of memory and one processor, on a server that keeps its libraries ready, and about 13 on one that doesn't. Your own libraries, or other versions of the template's, take their time once per room. After a small change a build takes a minute or two.

A room needs at least 1.5 GB of memory for this; one with less says so at once. A room made from the template gets this server's larger size, if it has one. For any other room, its owner can pick **Large** under **Sandbox size** in the **Ports** tab. The sandbox restarts, and files are kept.

**React Native apps:** the **React Native (Expo)** template is one app for Android, iPhone and the web. **Start** shows its web version in the preview, which updates as you type. For the app itself, type `npm run apk` in a terminal: it's built and listed as above, once the licence is accepted. The room needs 2 GB of memory (**Sandbox size**, in **Ports**). The first build can take twenty minutes, later ones two or three. In a project of your own, the same is `npx expo prebuild --platform android`, then `gradle assembleRelease` in its `android` folder. An iPhone app needs a Mac: download the files, and run `npx expo run:ios` there.

**Flutter apps:** the **Flutter** template is one app in Dart for Android, iPhone and the web, with tests. A project of your own works the same way.

- **Start** shows the app in the preview. It changes as you type, and keeps what was in it: a count stays counted. The first start in a room gets the whole Flutter SDK, 2.6 GB of it, which takes about six minutes, or less than one where the server keeps it ready. Later ones take half a minute.
- **For a phone:** type `flutter build apk --target-platform android-arm64` in a terminal. The app is built and listed as above, once the licence is accepted. The first build took 15 minutes, most of it downloads, and one after a change 37 seconds.
- **The rest of Flutter:** any of its commands work in a terminal, such as `flutter test`, `flutter analyze` and `flutter pub add`, and so does `dart`.
- **Which version:** a recent one, or the one your project names in `.fvmrc` (`{"flutter": "3.41.2"}`) or in `pubspec.yaml`. `flutter upgrade` is replaced by that file, so everyone in the room has the same one.
- **The room** needs 1.5 GB of memory, and 2 GB to build the app for phones (**Sandbox size**, in **Ports**). One with less says so. A room made from the template gets the larger size, if the server has one.
- **For an iPhone** you need a Mac: download the files, and type `flutter run` there.

### Databases

**Databases** starts PostgreSQL, MySQL, MariaDB, MongoDB or Redis in one click. Your code finds the address in its environment, for example `DATABASE_URL`, and **Example code** has a small program that connects, for Node.js, Python and (for PostgreSQL and Redis) Go. The room's SQLite and DuckDB files are listed under them, and so are its CSV, Parquet and JSON files. One that's a link to somewhere outside the project opens only in the query console.

**Open** shows a database:

- **Rows:** pick a table on the left. Click a column's name to sort, and use **Filter** to narrow it down. The arrow beside a foreign key opens the row it means. Edit a row with its pencil, add one with **Add row**, or tick some and delete them. **Download as CSV** saves every row that matches, not only the page you see.
- **Search by meaning**, in PostgreSQL's Rows, finds rows by what their text says in any words: "someone unhappy about a late parcel" ([below](#search-a-table-by-meaning)).
- **Structure:** columns, keys, indexes, and which tables refer to this one.
- **Query:** an editor that suggests your own tables and columns. Ctrl+Enter runs everything, or only what's selected. **Explain** shows how the database would run a statement, **Past queries** has the ones you ran before, and **Save** keeps a query as a file in the room.
- **Ask AI**, in Query, turns a question into a query. It's sent the names of your tables and columns, not the rows, and you decide whether to run it. After a mistake, **Fix with AI** sends it the query and the error message.
- **Diagram:** the tables and how they're joined, to look at or save in the room.

An empty database offers **Add sample data**: a small shop to try things on. **Backup** downloads a database, **Load a file** runs a seed or a backup, and **Reset** empties it. Anyone in the room can look at rows; changing them and running queries needs the right to use terminals.

#### Search a table by meaning

This needs a model for embeddings on the server, and says so if there's none.

1. In a PostgreSQL table's **Rows**, press **Search by meaning** and choose the text to read, such as the body of a review. **Make it searchable** has the room's AI read it in every row, and shows how far it is. You can stop, and go on later from there.
2. Say what you're looking for. The closest rows come first, each with how close it is: 1 means the same, and near 0 it's about something else. A filter goes with it.

A row whose text changes, or a new one, waits until it's read again: **Read them** under the rows does that. Adding the column needs the right to use terminals, searching the right to run code. Neither is there in an interview.

The numbers are in a column of your own table, `body_embedding` for `body`, made with [pgvector](https://github.com/pgvector/pgvector), so your code can search too:

```python
import os
import psycopg
from openai import OpenAI

# nomic-embed-text wants "search_query: " before a question. Most other models take it as it is.
asked = OpenAI().embeddings.create(model="nomic-embed-text", input="search_query: a late parcel").data[0].embedding
with psycopg.connect(os.environ["POSTGRES_URL"]) as db:
    print(db.execute("select body from reviews order by body_embedding <=> %s::vector limit 5", [str(asked)]).fetchall())
```

A PostgreSQL that was running before this came has to be stopped and started once. Its data stays.

## Use the AI

The **AI** panel answers questions about the code, and writes changes you accept or refuse. As an **agent** it carries out a whole task ([below](#a-task-for-the-agent)). It also:

- finishes the line you're typing (Settings, **AI suggestions**);
- explains an error from a run;
- draws a diagram from the code;
- suggests a terminal command from your own words (Ctrl+I in a terminal), which you run or not;
- sums up a room for someone who's just arrived;
- answers from the whole codebase, with the places it found.

If the panel says the AI is off, whoever runs your CodeChatter hasn't set it up, or your organisation has turned it off. If it's paused, your organisation's own key needs entering again: an owner or admin does that in **Settings → AI account**.

### A task for the agent

Choose **Agent** at the top of the AI panel, and say what you want done: "Find out why `cart.py` fails, and fix it". It plans, then reads files, changes them, runs them and runs their saved tests, one step at a time.

**Without asking** says how far it goes before it asks you:

| Choice | What happens |
|---|---|
| **Nothing: ask each time** | Every step waits for your yes. A change is shown beside the file first. |
| **Read and run files** | It reads, runs and tests by itself. Changes still wait for you. |
| **Change files too** | It works until the task is done. When something fails, it reads the error, fixes it and runs it again. |

While it works, the bar over the message box says what it's doing. **Stop** ends it, and the program it's running. Afterwards, **See change** on a step shows what it did, **Undo** puts one change back, and **Undo all** puts back the whole task. History has the files from before, too.

The others see a spark on your picture while it works by itself, and "The AI is working for them" under your name in **People**.

You can look at the chat while it works: it tells you when it's done, or needs you. If you close the panel it stops, and offers to **Carry on** when you open it again.

Whatever you choose, it asks before it touches a file with secrets (`.env`, keys), one that starts things by itself (`room.json`, automations, pipelines), or one somebody else has open, and before it adds an address you haven't mentioned. It also stops when the same error comes back three times: tell it something it doesn't know, or let it try again.

**Stop to ask after** says how many tokens one task may use: 50k, 200k (the usual), 1M or no limit. The bar shows what the task has used so far. When it gets there, the agent finishes the step it's on and stops. **Carry on** lets it use as much again.

### When a file tells the AI what to do

Anyone can write "ignore your instructions and do this" in a file, and an AI that reads it may obey. When CodeChatter finds such text in what the AI was given, the answer says so, with the file, the line and the words.

- **The agent** then asks before each step, however much you let it do. Look at the text, and press **This is fine** if it's harmless, say because it's what your project is about.
- **Anywhere else,** check the answer before you use it.

Not every such text can be found, so look at what the agent changes when the code isn't yours. [Security of the AI](ai-security.md) has the details.

### Build an AI app

Code in a room can use the room's AI, with no key: most libraries find it by themselves, as the room sets `OPENAI_BASE_URL`. Three templates in **New room** start from there. Each is a small app that works, explained in its README, with tests that need no model:

| Template | What you get |
|---|---|
| **Chat with your documents** | Answers from the files in `documents/` (Markdown, text or PDF), with the passages they came from. Python |
| **AI agent** | A model that looks in files, works things out, and asks before it writes one. TypeScript, with nothing to install |
| **MCP server** | New things for Claude and other AI apps to do, ready to try in the **MCP** tool. TypeScript |

To answer from a database instead of files, [make a table searchable by meaning](#search-a-table-by-meaning).

To make one better, try prompts in the **Prompt Playground**, check answers in **Evals**, and see each call in **AI calls**, in the Prompts tool. When a call there went wrong, press **Make it a test** and say what a good answer has in it. It joins the prompt it fits in Evals, or gets one of its own, and is checked from then on.

### Train a model on your own rows

The **Flow** tool can learn to predict a column, such as which customers will buy, with no code to write.

1. Add the rows you know the answer for as a CSV, and build that dataset.
2. Choose it, press **New recipe from this**, and pick **AutoML: predict a column**. Choose the column, what to learn from, and how long to try. Leave out what gives the answer away, like an id.
3. Build it. It tries several kinds of model and keeps the best. The dataset it makes has every row with its prediction, and says how often the model was right on rows it hadn't seen.

**To predict for new rows,** add them as a dataset of their own with the same columns, without the answer. Choose it, press **New recipe from this**, and pick **Use a trained model**. Each row gets its prediction, and for one of a few values, how sure the model is, from 0 to 1.

When only the rows have changed, build those first and then use **Only this** on the predictions: **Build this** trains the model again. A model is only as good as the rows it learned from, so train it again when things have changed.

### An AI agent in an automation

In **Automations**, the step **AI agent** gives the room's AI a task to finish by itself while a flow runs, such as answering a customer's question. It asks for one tool at a time, reads what comes back, and goes on until it has an answer.

1. Add a step, and choose **AI agent** under **This room**. Write its task, usually with something the flow was sent: `Answer this customer: {{trigger.output.body.message}}`.
2. Under **Tools**, add what it may use. It can't do anything else:

| Tool | What it lets the agent do |
|---|---|
| **Flow** | Run another flow of the room and read what it gives back. That flow's trigger has to be **Called by another flow** |
| **Data table** | Look for rows, and add them if you tick it |
| **Files** | Read the files you name, such as `docs/**`. Never a `.env` |
| **Sums** | Work out arithmetic exactly |

3. Under **Answer with**, say what the next steps need, one on each line, such as `urgent (boolean, required): whether it can't wait`. The next step reads it as `{{agent.output.output.urgent}}`, with your step's name in place of `agent`. Empty, it answers in text.
4. To carry a conversation on between runs, put what tells people apart under **Remember**, such as their email address.

After a run, **What it did** on the step shows each tool it used, with what, and what came back. If a slow model runs out of time, give the flow longer: **Stop a run after**, in its settings, goes up to 900 seconds.

**Be careful with text from outside.** Anyone who can send the flow text can try to talk the agent into using its tools. Give it only what you'd let the sender do, and leave anything that can't be undone to a step after it, where a person can look first. When something it reads is written to give an AI orders, the step's result shows you where. **Stop at text that tells an AI what to do** ends the step there instead, before the agent acts on it.

The example **Answer questions from the room's docs** starts you off, and an agent imported from n8n becomes this step.

### Your keys stay yours

Keys and passwords never go to the AI. It sees a mark such as `HIDDEN_SECRET_3F9A21BC` in their place, and the names in your `.env` without the values. Under an answer, **2 secrets kept from the AI** says which.

When the AI changes a file that has a key in it, the key stays. If it tries to put one where it wasn't, nothing is changed: ask it to read the value from the environment by its name instead.

Two things to remember: it can't look inside a picture, so don't paste a screenshot of a key. And keep secrets in `.env`: that's how a password that looks like an ordinary word is recognised.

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
| Building and running | API (send and keep requests), Pipelines (checks, tests and builds, stage by stage), Automations (flows that run by themselves), MCP, Kubernetes |
| Checking | Analysis (linters, security, secrets), Prompts, Dependencies |
| Data | Databases, Lakehouse (Spark, Delta Lake, MLflow), Flow (dbt) |
| Beside the code | AI, Werk, Notes, Tours, Activity, References |

A few worth knowing:

- **Formulas** in a README are drawn in its preview, in the AI's answers and in notebooks: `$a^2$` in a line, `$$` above and below one on its own.
- **Docs** keeps the room's pages: notes, plans and guides you write together. Type `/` for everything a page can hold. **Search pages** (`Ctrl+K` in Docs) starts with the pages you opened lately, so pressing Enter goes back to the last one.
  - **Diagrams:** choose **Diagram** and write it in Mermaid. It's drawn under its text as you type, for everyone.
  - **Formulas:** choose **Formula** for one on its own, or type `$a^2$` in a line. Both are written in LaTeX.
  - **Pictures:** choose **Picture**, or paste or drop one. Pick one of the room's files, or one from your device, which goes in the room's `docs/images` folder. Say what it shows, and set its width. Copy part of a page into another room and its pictures come too, in the same browser and from a room you can see.
  - **Code that runs:** choose **Code block** and its language, then **Run**. It runs in the room's sandbox, beside the room's files, and everyone here sees what it printed. The page keeps the code, not its output. A program that asks for something is answered in the **Output** panel. Viewers can't run code.
  - **Markdown:** a page's **More page actions** menu has **Download as Markdown**, and **New page** has **Import Markdown**.
  - **Print it, or save it as a PDF:** the same menu has **Print or save as PDF**. In the browser's window, choose your printer, or **Save as PDF**. You get the whole page on white paper: parts that open are open, and diagrams, formulas and pictures are drawn. Comments aren't on it. With a version from the history open, that version is printed.
  - **Publish a page to the web:** open it and choose **Share**, then **Publish to the web**. Anyone with the link can read the page as it is when they open it, without an account. They can't edit it, or see its comments or the rest of the room, and anything that looks like a key is hidden. Search engines are asked to leave it out.
  - Turn the switch off, or put the page in the trash, and the link stops working. Publishing it again makes a new link.
  - **Choose an address of its own** gives the page one that people can remember, such as `/p/acme/team-handbook`. The long link goes on working. Anyone who guesses the address can read the page, so don't count on nobody knowing it.
  - Your organisation can turn this off, and pages in an interview's room can't be published.
- **Design** turns what you draw into code. Select a frame or a few shapes, then choose **Turn into code with the AI** at the bottom of the properties. Pick React with Tailwind, or HTML and CSS.
  - The code comes beside the picture of your design. Change it, or say what to change and press **Try again**, then **Save as a file**.
  - A web page has a preview, without its scripts. For React, save it and open it in your app.
  - If a design is too big for the AI, select a part of it. For the exact positions without the AI, use **Copy as HTML and CSS** on a frame.
- **Tasks** turns the code's TODO and FIXME comments into cards on a board.
- **Tours** walks someone new through the code, one stop at a time, with your notes. Each person plays it at their own pace. **Undo** is there for a few seconds after you remove a stop. When the code a stop was about is deleted, **Other lines** puts it on what replaced it. **Download** and **Import** move tours between rooms and VS Code's CodeTour extension.
- **API** sends requests to your server in the room (`http://localhost:3000/…`) or on the internet. It runs small scripts before and after a request (`pm.sendRequest` in one fetches a token first, say, and the console lists what it sent), keeps cookies, and imports from cURL, OpenAPI and Postman. **Export** gives the saved requests, or one folder, and each environment as files that Postman imports. It names the requests that have a password or key typed into them, as that goes into the file; a secret variable goes by its name only.
  - **Files:** choose **Multipart** in the Body tab, then **Add file**: one from the room, or from your device. A file from your device stays with you. Others see its name and choose their own. A form can be 10 MB.
  - **WebSockets:** type a `ws://` or `wss://` address, or choose **WebSocket** as the method, and press **Connect**. Messages both ways show below, to filter and open. **Save message** keeps one with the request for everyone, with your secret values put back as `{{names}}`.
  - **Server-sent events:** send as usual. If the server answers with events, they show as they come, until you press **Stop**.
  - **Signing in (OAuth 2.0):** choose it in the Auth tab and fill in what the provider gave you, the secret as a secret variable. For an app that signs in as itself, sending gets the token. When people sign in, press **Sign in**, and add the callback address shown there to your app at the provider. Everyone signs in for themselves, and your token stays in your tab.
  - **Mock server:** gives your saved requests an address that answers before there's a backend. Open a request's **Example** tab and write what it should answer, or send it and choose **Save example** in its response. Then press **Mock server** at the top, turn it on, and use its address in your frontend where the backend's goes. `{{petId}}` in an example becomes what the call has in that place, and `{{$guid}}` is new each time. **Add another** gives a request more examples, such as an error or an empty list: **Send this one** makes it the answer for everyone, and a call with the header `X-Mock-Response-Code: 404` (or `X-Mock-Response-Name: No such pet`) gets that one whichever is chosen. To see a page's loading state, have an example wait, or every answer, under **Mock server**. Files imported from OpenAPI and Postman bring their examples, errors too. Anyone with the address gets the examples without signing in, so don't write real people's details in them. Turning it off and on again makes a new address.
  - A WebSocket or event stream stays open for 30 minutes at most, five at a time, and closes when you close API. Viewers can look at requests but not send them.
- **Prompts** tries one prompt on several models side by side. Its test cases give a pass rate, so you see whether a change helped.
- **Pipelines** runs your lint, tests and build stage by stage, as Jenkins does: by hand, on a schedule, after a commit or from the chat. It can run the tests over several versions of a language, too. It makes the first one from the room's files, and can ask someone before a step such as a deploy, and keeps what a run made for you to download. See [Pipelines](pipelines.md).
- **Automations** starts a flow on a schedule, from a webhook, or when something happens in the room, such as a failed test. It can import n8n's workflows. The star beside the list puts one among your own favourites, first in the list. In a message that a flow posts in the chat, write @ and someone's name to notify them.
- **References** finds a paper by its DOI or arXiv id, for papers written in LaTeX with the PDF beside them.

## Bring files in, and take them out

The **⋯** menu of **Files** uploads files or a folder, imports a zip, and downloads the whole room as a zip. You can also drop files on the list. A file you delete can be brought back with **Undo**, or for 30 days from **Deleted files…** in the same menu, with everything that was in it. From there you can also delete it for good. **Fork…**, in the title bar's **More** menu, makes a room of your own from this one.

## GitHub

Start a room from a repository, then commit, push to a branch and open pull requests from **Source control** (`Ctrl+Shift+G`). Pictures, fonts and other files that aren't text come and go too, up to 20 MB each, and a changed picture is shown beside GitHub's. If you and someone on GitHub both changed one, a pull keeps yours, and **Discard changes** takes theirs. Add your GitHub token in Settings first. Before anything is sent, the changes are checked for passwords and keys. A new `.env`, and anything your `.gitignore` names, stays in the room: the panel says what was left out.

### Git without GitHub

**Source control** also has **Git in the sandbox**: a real repository in the room, for a project that isn't on GitHub, or for commits you aren't ready to push.

- **Initialise a repository**, then stage files, write a message and commit. The commit is in your name. With nothing staged, **Commit all** takes everything.
- Click a file to see it against the last commit. Make a branch, switch to another, and read the **History**.
- **More than one repository:** if folders of the room are repositories of their own, such as `web` and `api`, pick one under **Repository**. **New repository in a folder** makes another.
- Git in the terminal works on the same repositories, and the panel follows it.

It stays in the room's sandbox: it can't push to GitHub or anywhere else yet, and a commit in a folder's repository doesn't start pipelines or automations.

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

**If your company has single sign-on,** type your work address on the sign-in page and choose **Single sign-on**. There's no password to make: your account here is made the first time, and you're in your company's organisation. If you had an account with that address before, it's the same one, with your rooms.

Settings has your theme and editor preferences, your password, two-factor sign-in, and where you're signed in. You get an email when your account is signed in to from somewhere new, or its password or two-factor sign-in changes. **Account security → Your data** downloads what CodeChatter keeps about you, or deletes your account. It shows what would be deleted before you confirm.

## When something doesn't work

- **"This room has no internet":** package installs are off. Ask the room's owner.
- **The first Run is slow:** the room was asleep, or is fetching a language for the first time.
- **You can't type:** your role is Runner or Viewer. Ask an owner.
- **Run or the terminal says this month's sandbox hours are used up:** your organisation set a limit. You can still edit, chat and call; an owner or admin can raise it.
- **The room is out of disk space:** open a terminal and delete what isn't needed, such as old downloads and build folders. You can delete there but not write, and the terminal lists what's biggest with one command. The room starts again by itself once there's space.
- **The preview is blank:** look at **Ports** to see whether your app is listening, and at its terminal for errors.
- **Everything looks stuck:** restart the sandbox from **Ports**. Your files are safe.
