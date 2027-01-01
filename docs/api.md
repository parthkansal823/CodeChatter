# The API and the `cc` tool

Use a room from your own terminal, from a script, or from CI: copy its files, send changes back, run a command or a pipeline in its sandbox, post in its chat.

Both use a token from **Settings → Agents**, the same kind that [your own agent](nod.md) gets. You choose the rooms, how much it may do, and for how long. It can never do more than you can in a room, and **Remove** stops it at once.

## `cc`: a room in your terminal

You need Node.js 20 or later. Download the tool from your CodeChatter server, then log in with a token:

```sh
curl -O https://code.example.com/cc.mjs
node cc.mjs login https://code.example.com
node cc.mjs clone ABC123 my-room
```

`alias cc="node ~/cc.mjs"` saves typing. In the new folder:

| Command | What it does |
|---|---|
| `cc status` | Shows what's changed here, and in the room |
| `cc pull` | Brings the room's changes here |
| `cc push` | Sends your changes to the room, where everyone sees them at once |
| `cc watch` | Keeps both the same until you stop it. Work in your own editor while others are in the room |
| `cc run npm test` | Runs a command in the room's sandbox, shows what it prints as it prints it, and ends with its exit code. Ctrl+C stops it there too |
| `cc pipelines` | Lists the room's [pipelines](pipelines.md), and how each last ended |
| `cc pipeline check` | Runs one, shows what it prints, and ends with 1 if it failed. `--save FOLDER` brings back the files it kept, as zips |
| `cc say Deployed` | Posts in the room's chat |

- **Nobody's work is overwritten.** If a file changed both here and in the room, `cc` leaves both alone and says so. `cc pull --theirs` takes the room's.
- **Deleting takes a word.** A file you deleted here stays in the room until `cc push --delete`, which moves it to the room's bin. `cc watch` deletes both ways.
- **What's left out:** what git ignores, in a git repository. Anywhere else, `node_modules`, build folders, `.env` files and key stores (`.jks`, `.keystore`, `.p12`, `.pfx`). In both, text over 400,000 characters and other files over 20 MB. `cc` names what it leaves out for its size.
- **Pictures, PDFs, fonts and other files that aren't text** are synced like the rest. A server without an object store keeps only text: `cc` sends that, and says what it couldn't.
- Before the first change in a while, the room's files are saved in its **History**.

The token is kept in `.codechatter.json` in your home folder.

### In CI

Set two variables instead of logging in. This GitHub Actions step runs a room's tests:

```yaml
- run: |
    curl -sO "$CODECHATTER_URL/cc.mjs"
    node cc.mjs run --room ABC123 npm test
  env:
    CODECHATTER_URL: https://code.example.com
    CODECHATTER_TOKEN: ${{ secrets.CODECHATTER_TOKEN }}
```

A command may run for two minutes, three at once in a room. For longer work, run a pipeline: `node cc.mjs pipeline --room ABC123 check`.

## The REST API

Everything is under `/api/v1`, in JSON. Send the token as `Authorization: Bearer ccagent_…`.

```sh
curl -H "Authorization: Bearer $CODECHATTER_TOKEN" "https://code.example.com/api/v1/rooms/ABC123/file?path=README.md"
```

| Request | Access | What it does |
|---|---|---|
| `GET /rooms` | Look only | The rooms this token may use, and what it may do in each |
| `GET /rooms/{room}/files` | Look only | Every file, with its size and version |
| `GET /rooms/{room}/file?path=…` | Look only | One file as it is, text or not. Its version is in the `X-File-Version` header |
| `PUT /rooms/{room}/file?path=…` | Edit | Puts one file in the room [from its bytes](#pictures-and-other-files-that-arent-text), up to 20 MB |
| `POST /rooms/{room}/files/read` | Look only | Up to 200 text files: `{"paths": ["src/app.ts"]}` |
| `POST /rooms/{room}/files/change` | Edit | Writes and removes files, all of them or none |
| `POST /rooms/{room}/commands` | Edit and run | Runs a command: `{"command": "npm test"}`. [As it prints](#a-commands-output-as-it-prints), with `"live": true` |
| `GET /rooms/{room}/messages?count=…` | Look only | The latest chat messages |
| `POST /rooms/{room}/messages` | Edit | Posts in the chat: `{"text": "Deployed"}` |
| `GET /rooms/{room}/pipelines` | Edit and run | The room's pipelines, and how each last ended |
| `POST /rooms/{room}/pipelines/runs` | Edit and run | Starts one, by its name or its file: `{"pipeline": "check"}` |
| `GET /rooms/{room}/pipelines/runs/{run}` | Edit and run | How a run is going |
| `GET /rooms/{room}/pipelines/runs/{run}/log?step=…` | Edit and run | What a step printed |
| `GET /rooms/{room}/pipelines/runs/{run}/kept/{step}` | Edit and run | The files a step kept, as a zip |
| `POST /rooms/{room}/pipelines/runs/{run}/stop` | Edit and run | Stops a run |

`GET /api/v1/openapi.json` describes it all as OpenAPI 3.1, for tools that make a client from it. It needs no token.

### Changing files safely

A file's **version** is the SHA-256 of its text, or of its bytes for a file that isn't text. Some Windows programs put a mark at a text file's start (a BOM): a room has none, so leave it out of the sum. Say which version you changed, as `was`, and the change is refused if somebody has edited the file since:

```json
{
  "write": [
    { "path": "src/app.ts", "content": "…", "was": "9f86d081884c7d65…" },
    { "path": "src/new.ts", "content": "…", "was": null }
  ],
  "remove": [{ "path": "old.ts" }]
}
```

`"was": null` means the file mustn't be there yet. Without `was`, the file is written whatever it says now.

### Pictures and other files that aren't text

```sh
curl -T logo.png -H "Authorization: Bearer $CODECHATTER_TOKEN" "https://code.example.com/api/v1/rooms/ABC123/file?path=img/logo.png"
```

```json
{ "path": "img/logo.png", "version": "9f86d081884c7d65…", "binary": true }
```

- Add `&was=` and the version you last saw, or `&was=none` for a file that mustn't be there yet, and nobody's change is lost.
- Text sent this way becomes a file people can edit, up to 400,000 characters.
- `files/read` names binary files under `left`, with `"why": "binary"`: get each with `GET …/file`.
- A server without an object store answers 501.

### A command's output as it prints

A command may take two minutes. With `"live": true`, the answer is a line of JSON for each piece of output (`application/x-ndjson`), and a last one for how it ended:

```json
{"type":"output","text":"12 passed\n"}
{"type":"end","exitCode":0,"timedOut":false,"cut":false}
```

- Skip empty lines: they only keep the connection open.
- If the last line is missing, the connection was cut off, so don't take the command for a success.
- Closing the connection stops the command.
- `cut` means it printed more than 5,000,000 characters, and the rest wasn't sent. Without `live`, a long output loses its middle.

### Pipelines

Starting one answers with the run's `id`. Read `/runs/{run}` until `finishedAt` is set. `state` is then `succeeded`, `warned` (passed, but something optional failed), `failed`, `stopped` or `lost` (its sandbox went away).

A step is named by its place, both counted from 0: `0-1` is the second step of the first stage. A log gives `next`, which is the `from` to ask with for what's been printed since.

### When it says no

Errors are `application/problem+json`, with the reason in `detail`.

| Status | Meaning |
|---|---|
| 400 | The request isn't right. `errors` says where |
| 401 | The token is missing, removed or past its date |
| 403 | This token, or its person, may not do that in that room. Interview rooms, and rooms whose organisation has the AI off, are closed to tokens |
| 404 | There's no such file or pipeline |
| 409 | Files changed since the version you gave: `errors` lists them, and nothing was changed. Or the pipeline can't do that now, and `detail` says why |
| 413 | Over 1 MB in one request. Send the files in several |
| 429 | More than 120 requests in a minute, or three commands already running. Wait as long as `Retry-After` says |
| 503 | The sandbox isn't available |
