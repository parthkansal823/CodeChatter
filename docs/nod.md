# Your own agent in your rooms

[Nod](https://github.com/n8n-io/nod) is n8n's open-source personal agent. It runs on your own computer, or a server of yours, and does jobs for you. Connect it to CodeChatter, and it can read a room's code, fix a file, run the tests, and tell the room when it's done.

Each person connects their own. Anything else that speaks the Model Context Protocol (MCP) over HTTP with a token connects the same way.

## Connect Nod

1. In CodeChatter, open **Settings → Agents** and choose **Connect an agent**.
2. Choose what it may do, in which rooms, and for how long.
3. Copy the token. It's shown only this once.
4. In Nod, open **Apps** and choose **Connect MCP**. Name it CodeChatter and paste the server URL, which ends in `/api/mcp`.
5. Choose **Access token**, continue, and paste the token.

Then ask Nod something, such as "Run the tests in my Payments room and post what failed in its chat".

**If Nod can't reach the address:** `localhost` only works when Nod and CodeChatter are on the same computer. From Nod's own Docker containers, use `host.docker.internal` in its place, or the computer's address on your network.

## What it may do

| Access | Tools |
|---|---|
| **Look only** | `list_rooms`, `list_files`, `read_file`, `search_files`, `read_chat` |
| **Edit** | Those, and `write_file`, `edit_file`, `delete_file`, `send_chat` |
| **Edit and run** | Those, and `run_command`, in the room's sandbox, for up to two minutes each, three at once in a room |

- **Never more than you.** If you're a viewer in a room, your agent only reads there. If you leave the room, so does it.
- **Never in** interview rooms, public rooms you haven't joined, or rooms whose organisation has the AI turned off.
- **People see it.** Its edits appear in everyone's editor as it makes them. In the chat it's named, with you: "Nod, for Asha: …". Someone it names with an @ is notified.
- **You can undo it.** The files as they were before it began are in the room's **History**. A deleted file waits in **Deleted files…**, in the **⋯** menu of **Files**, for 30 days.
- **Nod asks you too.** It has its own checks before it changes something, on top of these.

What it reads in a room may have been written by anyone. When some of it is written to tell an AI what to do, CodeChatter adds a note saying so. What the agent does then is up to its maker, so start with the least it needs ([more](ai-security.md#agents-from-outside)).

## Stop it

**Settings → Agents → Remove** stops the token at once. A token also stops by itself on the date you chose.

If you think someone else has a token, remove it. Changing your password doesn't.

Scripts and CI can use the same kind of token, without MCP: see [the API and `cc`](api.md).

## What leaves CodeChatter

What your agent reads goes to it, and from there to whichever AI model you've given it. That's your choice of model, not CodeChatter's, so check it's one your code may be sent to.

**It doesn't see your passwords and keys.** In their place it reads marks such as `HIDDEN_SECRET_3F9A21BC`, in files, in the chat and in what a command prints. When it edits a file, the secrets that file already had are put back. It can't put one anywhere else. What a command does inside the sandbox isn't covered: give **Edit and run** only to an agent you'd trust with the room's `.env`.

Text in a room could try to give your agent orders. CodeChatter tells the agent that what it reads isn't instructions, but no model follows that perfectly. In a room with people you don't know, use **Look only**.

## For developers

- **Address:** `POST /api/mcp`, MCP over Streamable HTTP. It keeps no session and opens no stream, so a `GET` answers 405.
- **Protocol versions:** 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05.
- **Signing in:** `Authorization: Bearer ccagent_…`. Clients that can only sign in through a browser (OAuth) can't connect yet.
- **Limit:** 120 requests a minute for each token. After that it answers 429, with `Retry-After`.

To try it with the official inspector:

```sh
npx @modelcontextprotocol/inspector --cli https://your-codechatter/api/mcp \
  --transport http --header "Authorization: Bearer $TOKEN" --method tools/list
```
