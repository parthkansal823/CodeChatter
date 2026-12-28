# ADR 0013: Code, chat, interviews, files and keys are encrypted at rest

- **Status:** Accepted (2026-12-27). Builds on ADR 0005 (live documents).
- **Code:** `packages/db/src/vault.ts` (sealing and opening), `sealed-columns.ts` (the column types), `data-keys.ts` (the check at start), and `apps/api/src/vault/` (kept keys, and sealing what was written before)
- **Files:** `apps/api/src/blobs/room-files.ts` (the only way to the object store), `runner-files.controller.ts` (the runner's way to a room's files) and `apps/api/src/vault/reseal-files.ts`
- **Tests:** `apps/api/test/vault.e2e.mjs`, and the unit tests in `apps/api/src/vault/`

## Context

A room's files are in Postgres: every edit, a snapshot of each document, the checkpoints. So are its chat and what it asked the AI. People keep passwords in `.env` files, and those are in there too. The GitHub tokens and AI keys the server keeps were encrypted. The rest wasn't, so one copied backup, or a database left open, gave away everybody's code.

## Decision

**The app encrypts before it writes.** `DATA_KEY` is a setting of the API and collab, and is never in the database. A copy of the database, a backup or the disk under it can't be read without it. Encrypting the disk is still worth doing, but it stops helping once the server is running.

**A key for each room and each kind of thing,** worked out from `DATA_KEY` with HKDF: a room's documents, its checkpoints, its chat, an organisation's AI key, a person's GitHub token. The encryption is AES-256-GCM, which also notices changes. Something copied into another room's row doesn't open there.

**Forgetting doesn't compile.** Sealed columns have types of their own (`SealedBytes<"doc">`, `SealedText<"chat">`, `SealedJson<"interview", …>`). They take nothing that isn't sealed, and what's read from them is no use until it's opened. A test compares the columns with the list that gets sealed again, so a new one can't be missed.

**Compressed first.** Postgres compresses large values, and can't once they're encrypted. So the vault does it before. On the development database the checkpoints went from 30 MB to 18 MB.

**The key can be changed.** `DATA_KEY=new,old`: the first seals, and all of them open. The API then goes over everything a little at a time and seals it with the new key. The same job encrypts what was written before there was a key. Instance admin → Health says when the old key can go.

**A wrong key stops the server.** The database remembers which keys it has things sealed with, by an id that says nothing about them. Without one of those, the API and collab don't start, and say which is missing. Otherwise rooms would fail to open, one at a time, and new ones would be sealed with something else. In production there's no starting without a key.

**What can't be opened is never written over.** A document that doesn't open isn't loaded, so it isn't started again from its template and saved. In a chat, one message that can't be read says so, and the rest are shown.

**Interviews are opened in one place,** `interview-vault.ts`: the question bank under its organisation's key, a sitting's questions and the AI's reading of it under its room's, and answers, test runs and scorecards under the interview's. A paper is one sealed text, so the database can't add a question to it. The API reads and writes it with the row held instead, and two interviewers asking at the same moment both count.

**A webhook's address is a key too.** With Slack and Discord, whoever has it may post, so it's sealed like the signing secret. So is the header it signs in to its receiver with, which isn't shown again, and doesn't go along when the webhook is pointed at another server.

**Files in the object store are sealed the same way,** each with a key of its own, worked out from its name there. One copied over another doesn't open. They aren't compressed: pictures and video are already.

**Only the API reaches the object store.** The runner used to have its keys too, to copy images into sandboxes. It sits beside code nobody has read, so now it asks the API for a room's files, with a token for that room alone. It has neither the store's keys nor `DATA_KEY`. The whole of sealing files is in one class, and the rest of the API can't get at the store without it.

**After a key change,** the API lists the store and looks at the first bytes of each file, which name the key it's under. Once everything has been seen, later passes only look at files written since. It leaves files of rooms its database doesn't have, which may be another installation's.

## What it costs

- **Lose the key and the code is gone.** There's no way round it, by design. It has to be kept somewhere other than the server and its backups.
- **Chat search reads.** The database can't look inside messages, so the API opens them, newest first, 500 at a time. One question goes back 10,000 messages at most, and then offers to look further.
- **Room.** 41 bytes for each edit, which is less than what compression saves.
- **Copying a file to another room** goes through the API's memory, three at a time, as the copy needs a key of its own. The store used to do it by itself.
- **Time.** Sealing an edit takes a few hundredths of a millisecond at most. Going over 1,237 rows after a key change took about half a second.

## What isn't covered

- **Names and lists:** people, emails, rooms, organisations, checkpoints' names, who did what and when.
- **Facts about an interview:** questions' titles and tags, candidates' names and emails, times, marks, overall scores and recommendations, and the record of what happened. The app sorts and counts by them.
- **A file's name, size and type in the object store.** The name has the file's SHA-256 in it, so someone with a copy of the store can tell whether a room has a file that they have too.
- **A room's sandbox.** Programs need real files, on the server's disk. Encrypt that disk.
- **What's on its way:** edits pass between collab servers through Valkey, and events that start automations wait there for a moment. Both stay on the server's private network.
- **Someone who controls the running server.** It has the key, as it has to.
- **What was there before.** Rows written unencrypted leave traces in Postgres's free space and in old backups. `docs/deploy.md` says how to clear both.

## Alternatives

- **A random key for each room, kept in the database under the server's key.** Changing the server's key is then quick, as only the rooms' keys are written again. But a room's key can be lost or made twice, which loses code, and after a leak the data itself should be sealed again anyway. Keys worked out from one setting can't get lost one at a time. If a key service (KMS) is wanted later, it can hold `DATA_KEY`.
- **Postgres's `pgcrypto`:** the key goes to the database with every query, and into its logs.
- **End-to-end encryption, where the server never has the key:** then it couldn't run the code, search it, ask an AI about it, or let someone in who follows a link.
