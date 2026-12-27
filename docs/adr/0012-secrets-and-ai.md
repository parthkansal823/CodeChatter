# ADR 0012: No AI is shown a secret

- **Status:** Accepted (2026-12-27)
- **Code:** `packages/contracts/src/secrets.ts` (what a secret looks like, and where it is in a text), `apps/api/src/ai/secret-shield.ts` (the marks, and putting them back), `secret-shield.service.ts` (a room's own secrets), and `apps/web/components/room/tools/ai/hidden-secrets.tsx`
- **Tests:** `apps/api/test/secret-shield.e2e.mjs`, `apps/web/test/secret-shield.e2e.mjs`, and the unit tests beside the code

## Context

A room's code is sent to an AI in many ways: questions about an open file, suggestions while typing, the agent, code in the sandbox that calls the model, Werk, and people's own agents. Some of those took out what looked like a key. Others didn't, and the open file, which is what's sent most, was one of them. Advice such as "don't keep real secrets in open files" only works until somebody forgets.

## Decision

**One way out.** Whatever leaves for a model goes through the room's shield. A provider's methods take only `Shielded` requests, a type that only the shield makes, so a new feature that forgets it doesn't compile. There's no setting to turn it off.

**It knows the room's own secrets, not only shapes.** A key can be recognised by how it begins. A password such as `dragonfly` can't, except that the room's `.env` says it's one. So the API reads the room's settings and key files as they are in the editor, and its automations' connections, and hides those values wherever they turn up: in code, in what a program printed, in chat. A setting that can't be a secret (`PORT=3000`, `NODE_ENV=production`, an address without a password) stays, as an AI is little help without them.

**A mark, not a hole.** Each secret is swapped for a mark such as `HIDDEN_SECRET_3F9A21BC`, always the same one for the same secret in the same room. An AI that rewrites a file writes the mark where the key was, and the server puts the key back. With a hole instead, every such edit would have deleted a key. The mark comes from the secret through HMAC with a key of the room's own, so it says nothing about the secret.

**Back only where it was.** A mark is replaced only in the file that has that secret now. Otherwise an instruction hidden in some file could have the AI move a key into a web address or a public file. In the sandbox, an agent's file-writing tools get secrets back, and its commands and web requests don't.

**If in doubt, nothing goes.** If the room's files can't be read, the AI isn't asked, and the person is told why.

**People are told.** Under an answer: "2 secrets kept from the AI", with their names.

## What it can't do

- **Pictures.** A screenshot with a key in it is sent as it is.
- **A secret nobody could recognise:** one with no known shape, no telling name beside it, and not in `.env`.
- **A secret that has been changed:** reversed, split up, or encoded in some unusual way. Web and base64 encodings are recognised.
- **What an agent does with a command.** One that may run commands can read `.env` inside the sandbox. What the command prints is cleaned before the model sees it, but the command itself could send it somewhere, if the room lets the sandbox reach the internet.
- **The REST API and `cc`** give a person's own script their files as they are. An AI that a person runs on their own machine over a synced folder sees what's in it.

## Alternatives

- **Not sending files that have secrets:** the files people most need help with are the ones that connect to something.
- **Finding secrets with a model:** slow, uncertain, and it would have to be shown them.
- **Cleaning in the browser:** the sandbox and people's own agents don't go through it, and a changed page could skip it.
