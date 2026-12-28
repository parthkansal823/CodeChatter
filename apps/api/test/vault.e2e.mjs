// Code, chat, interviews, files and keys encrypted (ADR 0013), on a real Postgres and object store, in a database and a bucket of its own: what was written before there was a key gets
// sealed by the API, nothing readable is left in any table, the key is changed and the old one forgotten, a row changed meanwhile isn't overwritten,
// and servers with the wrong key, or none in production, don't start. Rooms themselves working with it on is what every other suite checks.
//   node --env-file=../../.env test/vault.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { objectStoreFromEnv, signRequest } from "@codechatter/auth/s3";
import { blobKey } from "@codechatter/contracts";
import { createDb, plainLength, schema, Vault } from "@codechatter/db";
import { asc, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";

import { RoomFiles } from "../dist/blobs/room-files.js";
import { InterviewVault } from "../dist/interviews/interview-vault.js";
import { MessagesService } from "../dist/messages/messages.service.js";
import { ResealService } from "../dist/vault/reseal.service.js";
import { SecretBox } from "../dist/vault/secret-box.js";
import { sealToken } from "../dist/vault/token-box.js";

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${String(detail).slice(0, 600)}`}`);
};

const [KEY_A, KEY_B] = [randomBytes(32).toString("hex"), randomBytes(32).toString("hex")];
const idOf = (key) => new Vault(key).ids[0];
const AUTH = process.env.BETTER_AUTH_SECRET;
const name = `codechatter_vault_${randomBytes(4).toString("hex")}`;
const main = createDb(process.env.DATABASE_URL, { max: 1 });
const url = new URL(process.env.DATABASE_URL);
url.pathname = `/${name}`;
const valkey = new URL(process.env.VALKEY_URL);
valkey.pathname = "/5"; // not the dev stack's queues
const children = new Set();
const handles = [];
const open = (dataKey) => {
  const handle = createDb(url.href, { max: 4, dataKey });
  handles.push(handle);
  return handle;
};
// Never the dev stack's bucket: a server here has keys of its own.
const bucket = name.replaceAll("_", "-");
const store = objectStoreFromEnv({ ...process.env, S3_BUCKET: bucket });
if (!store) throw new Error("This needs the dev object store (S3_* in .env).");
const filesOf = (handle) => new RoomFiles(store, handle.vault);
const jobOn = (handle) => new ResealService(handle, { NODE_ENV: "test" }, new SecretBox(handle.vault, AUTH), filesOf(handle));

/** A server of this repository's on that database: what it printed, once it has stopped or `until` is so. */
async function start(service, port, env, until = async () => false, most = 40_000) {
  const cwd = fileURLToPath(new URL(`../../${service}/`, import.meta.url));
  const args = service === "api" ? ["dist/main.js"] : ["--import", "tsx", "src/main.ts"];
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, DATABASE_URL: url.href, VALKEY_URL: valkey.href, API_PORT: String(port), COLLAB_PORT: String(port), S3_BUCKET: bucket, LOG_LEVEL: "warn", NODE_ENV: "test", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(child);
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (said += chunk));
  const ended = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
  let code = null;
  ended.then((value) => (code = value ?? -1));
  for (const stop = Date.now() + most; Date.now() < stop && code === null && !(await until().catch(() => false)); ) await sleep(500);
  const running = code === null;
  if (running) child.kill();
  await ended;
  children.delete(child);
  return { running, code, said };
}

const SECRETS = { address: "https://chat.example.com/services/kumquat-61", task: "sort the pomegranates", answer: "by hand, tamarind first", expected: "lychee-3306", judged: "explains persimmon well",  code: "const launch = 'dragonfly-7731';", chat: "the staging password is marmalade-42", asked: "why does tangerine-19 fail", key: "sk-quince-5512", github: "token-papaya-88", hook: "whsec-mulberry-3", variable: "variable-kumquat-6", connection: "db-damson-90" };
/** Every table, as text, read by someone with a copy of the database. */
async function readable(handle) {
  const tables = await handle.sql`select table_name from information_schema.tables where table_schema = 'public'`;
  const seen = new Set();
  for (const { table_name } of tables) {
    const rows = await handle.sql.unsafe(`select t::text as row from "${table_name}" t`);
    const all = rows.map(({ row }) => row).join("\n").toLowerCase();
    for (const [what, secret] of Object.entries(SECRETS)) if (all.includes(secret.toLowerCase()) || all.includes(Buffer.from(secret).toString("hex"))) seen.add(`${what} in ${table_name}`);
  }
  return [...seen].sort();
}

try {
  await main.sql.unsafe(`create database "${name}"`);
  const before = open("");
  await migrate(before.db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/drizzle", import.meta.url)) });

  // As a server without a DATA_KEY wrote it.
  const { aiTraces, checkpoints, dataKeys, docSnapshots, docUpdates, githubTokens, interviewAnswers, interviewQuestions, interviewRuns, interviews, interviewScorecards, messages, notifications, orgAi, organization, roomRepos, rooms, user, webhooks } = schema;
  const { db } = before;
  const [ROOM, ORG, PERSON] = ["VAULT1", "vault-org", "vault-person"];
  const DOC = `room:${ROOM}:files`;
  const now = new Date();
  const code = Buffer.from(`${SECRETS.code}\n`.repeat(200));
  await db.insert(user).values({ id: PERSON, name: "Vault", email: "vault@codechatter.local" });
  await db.insert(organization).values({ id: ORG, name: "Vault", slug: ORG, createdAt: now });
  await db.insert(rooms).values({
    id: ROOM, orgId: ORG, name: "Vault", createdBy: PERSON,
    settings: {
      sandboxImage: "full",
      automationVariables: { FRUIT: { value: SECRETS.variable, by: "Asha", at: 1 } },
      automationConnections: { db: { piece: "postgres", type: "custom", sealed: sealToken(AUTH, SECRETS.connection, "automation-connection v1"), shown: {} } },
    },
  });
  await db.insert(docSnapshots).values({ docName: DOC, seq: 1, state: code });
  await db.insert(docUpdates).values([...Array.from({ length: 1_200 }, (_, i) => ({ docName: DOC, origin: "test", userId: PERSON, update: Buffer.from(`${i} ${SECRETS.code}`) }))]);
  await db.insert(checkpoints).values(Array.from({ length: 25 }, () => ({ roomId: ROOM, docName: DOC, seq: 1, kind: "manual", state: code })));
  await db.insert(roomRepos).values({ roomId: ROOM, owner: "o", name: "n", branch: "main", commitSha: "abc", files: code, webhookSecret: sealToken(AUTH, SECRETS.hook) });
  await db.insert(messages).values([SECRETS.chat, "hello"].map((body) => ({ roomId: ROOM, userId: PERSON, body })));
  await db.insert(notifications).values({ userId: PERSON, type: "mention", roomId: ROOM, payload: { path: "app.py", excerpt: SECRETS.chat } });
  await db.insert(aiTraces).values({ roomId: ROOM, userId: PERSON, source: "chat", model: "m", status: "ok", totalMs: 1, error: SECRETS.asked, input: [{ role: "user", content: SECRETS.asked }], output: SECRETS.code });
  await db.insert(orgAi).values({ orgId: ORG, provider: "openai", model: "m", vision: false, keySealed: sealToken(AUTH, SECRETS.key, "org-ai-key v1"), keyHint: "5512" });
  await db.insert(githubTokens).values({ userId: PERSON, login: "asha", sealed: sealToken(AUTH, SECRETS.github) });
  await db.insert(webhooks).values({ orgId: ORG, url: SECRETS.address, secretSealed: sealToken(AUTH, SECRETS.hook), headerName: "Authorization", headerSealed: sealToken(AUTH, SECRETS.hook), events: ["room.created"] });
  const plain = new InterviewVault(before.vault);
  const asked = {
    prompt: SECRETS.task, modelAnswer: SECRETS.answer, choices: [{ id: "a", text: SECRETS.answer, correct: true }], starterFiles: [{ path: "main.py", content: SECRETS.code }],
    tests: [{ id: "t1", input: "1", expected: SECRETS.expected, hidden: true }], rubric: [{ id: "r1", label: SECRETS.judged }],
  };
  const sitting = { title: "Fruit", prompt: asked.prompt, file: "main.py", starterFiles: asked.starterFiles, tests: asked.tests, rubric: asked.rubric, timeLimitMs: 1_000 };
  const paper = [{ id: "q1", bankId: null, kind: "coding", title: "Fruit", prompt: asked.prompt, marks: 1, tests: asked.tests }];
  await db.insert(interviewQuestions).values({ ...plain.sealQuestion(ORG, asked), orgId: ORG, title: "Fruit", file: "main.py" });
  const [{ id: SITTING }] = await db.insert(interviews).values({
    ...plain.sealPaper(ROOM, { question: sitting, paper }), ...plain.sealAiReview(ROOM, { summary: SECRETS.judged }),
    orgId: ORG, roomId: ROOM, candidateName: "Asha", durationMinutes: 60, language: "python", candidateTokenHash: "hash", linkExpiresAt: now,
  }).returning({ id: interviews.id });
  await db.insert(interviewAnswers).values({ interviewId: SITTING, questionId: "q2", ...plain.sealAnswer(SITTING, { choiceIds: ["a"], text: SECRETS.answer }) });
  const printed = [{ id: "t1", hidden: true, verdict: "passed", stdout: SECRETS.expected, stderr: "", timeMs: 1 }];
  await db.insert(interviewRuns).values({ interviewId: SITTING, path: "main.py", ...plain.sealRun(SITTING, { results: printed, compileError: SECRETS.code }) });
  await db.insert(interviewScorecards).values({ interviewId: SITTING, interviewerId: PERSON, ...plain.sealScorecard(SITTING, { scores: [{ id: "r1", score: 4, note: SECRETS.judged }], notes: SECRETS.judged }) });
  const PICTURE = blobKey(ROOM, "ab".repeat(32));
  await store.ensureBucket();
  for (const key of [PICTURE, "rooms/THEIRS/one"]) await filesOf(before).put(key, code, "image/png");
  const was = await readable(before);
  check("without a key, a copy of the database shows code and chat", ["code in doc_updates", "code in checkpoints", "chat in messages", "chat in notifications", "variable in rooms", "address in webhooks", "expected in interview_questions", "expected in interviews", "answer in interview_answers", "expected in interview_runs", "judged in interview_scorecards"].every((one) => was.includes(one)), was.join(", "));

  // Servers that mustn't start, and one that seals what's there by itself. A key is in use from the first one's start.
  const a = open(KEY_A);
  const done = async (id) => Boolean((await a.db.select().from(dataKeys).where(eq(dataKeys.id, id)))[0]?.doneAt);
  const [sealing, bare] = await Promise.all([
    start("api", 4032, { DATA_KEY: KEY_A }, () => done(idOf(KEY_A))),
    start("api", 4033, { DATA_KEY: "", NODE_ENV: "production", SMTP_HOST: "smtp.example.com" }),
  ]);
  check("the API seals what was written before, by itself", sealing.running && (await done(idOf(KEY_A))), sealing.said.slice(-500));
  check("in production it doesn't start without a key, and says how to make one", !bare.running && bare.code !== 0 && bare.said.includes("openssl rand -hex 32"), bare.said.slice(-500));
  const inStore = async (key) => (await store.get(key)).body.includes(SECRETS.code);
  check("the files in the object store too, but not another installation's", !(await inStore(PICTURE)) && (await inStore("rooms/THEIRS/one")));
  const left = await readable(a);
  check("nothing readable is left in any table", left.length === 0, left.join(", "));

  const read = async (handle) => {
    const { vault } = handle;
    const box = new SecretBox(vault, "another-auth-secret-that-is-long-enough");
    const [room] = await handle.db.select().from(rooms).where(eq(rooms.id, ROOM));
    const [update] = await handle.db.select().from(docUpdates).where(eq(docUpdates.docName, DOC)).orderBy(asc(docUpdates.seq)).limit(1);
    const [snapshot] = await handle.db.select().from(docSnapshots);
    const [checkpoint] = await handle.db.select().from(checkpoints).limit(1);
    const [repo] = await handle.db.select().from(roomRepos);
    const [trace] = await handle.db.select().from(aiTraces);
    const [ai] = await handle.db.select().from(orgAi);
    const [github] = await handle.db.select().from(githubTokens);
    const [hook] = await handle.db.select().from(webhooks);
    const [notice] = await handle.db.select().from(notifications);
    const picture = await filesOf(handle).get(PICTURE);
    const kept = new InterviewVault(vault);
    const [inBank] = (await handle.db.select().from(interviewQuestions)).map(kept.question);
    const [interview] = (await handle.db.select().from(interviews)).map(kept.interview);
    const [answer] = (await handle.db.select().from(interviewAnswers)).map(kept.answer);
    const [run] = (await handle.db.select().from(interviewRuns)).map(kept.run);
    const [card] = (await handle.db.select().from(interviewScorecards)).map(kept.scorecard);
    const chat = await new MessagesService(handle).search(ROOM, { q: "MARMALADE staging" });
    return {
      picture: picture.body.equals(code) && picture.contentType === "image/png",
      update: Buffer.from(vault.openBytes("doc", DOC, update.update)).toString() === `0 ${SECRETS.code}`,
      snapshot: Buffer.from(vault.openBytes("doc", DOC, snapshot.state)).equals(code),
      checkpoint: Buffer.from(vault.openBytes("checkpoint", ROOM, checkpoint.state)).equals(code),
      repository: Buffer.from(vault.openBytes("repository", ROOM, repo.files)).equals(code),
      chat: chat.messages.length === 1 && chat.messages[0].body === SECRETS.chat,
      notification: notice.payload.path === "app.py" && vault.openText("notification", PERSON, notice.payload.excerpt) === SECRETS.chat,
      trace: JSON.parse(vault.openText("trace", ROOM, trace.input))[0].content === SECRETS.asked && vault.openText("trace", ROOM, trace.output) === SECRETS.code && vault.openText("trace", ROOM, trace.error) === SECRETS.asked,
      ai: box.open("org-ai", ORG, ai.keySealed) === SECRETS.key,
      bank: Object.entries(asked).every(([part, value]) => isDeepStrictEqual(inBank[part], value)),
      interview: isDeepStrictEqual([interview.question, interview.paper, interview.aiReview.summary], [sitting, paper, SECRETS.judged]),
      answers: answer.text === SECRETS.answer && answer.choiceIds[0] === "a",
      runs: isDeepStrictEqual(run.results, printed) && run.compileError === SECRETS.code,
      scorecards: card.notes === SECRETS.judged && card.scores[0].note === SECRETS.judged,
      github: box.open("github-token", PERSON, github.sealed) === SECRETS.github,
      webhookAddress: vault.openText("webhook-url", ORG, hook.url) === SECRETS.address,
      webhooks: box.open("webhook", ORG, hook.secretSealed) === SECRETS.hook && box.open("webhook-header", ORG, hook.headerSealed) === SECRETS.hook && box.open("github-webhook", ROOM, repo.webhookSecret) === SECRETS.hook,
      settings: room.settings.sandboxImage === "full" && room.settings.automationVariables.FRUIT.by === "Asha" && box.open("variable", ROOM, room.settings.automationVariables.FRUIT.value) === SECRETS.variable && box.open("connection", ROOM, room.settings.automationConnections.db.sealed) === SECRETS.connection,
    };
  };
  const wrong = (got) => Object.entries(got).filter(([, ok]) => !ok).map(([what]) => what).join(", ");
  const withA = await read(a);
  check("everything opens again, even after BETTER_AUTH_SECRET is changed", !wrong(withA), wrong(withA));
  const [size] = await a.db.select({ plain: plainLength(checkpoints.state), kept: sql`octet_length(${checkpoints.state})::int` }).from(checkpoints).limit(1);
  check("a checkpoint says its real size, and takes less room than that", size.plain === code.length && size.kept < code.length / 3, JSON.stringify(size));

  const [api, collab] = await Promise.all([start("api", 4033, { DATA_KEY: KEY_B }), start("collab", 4034, { DATA_KEY: KEY_B })]);
  check("the API doesn't start with another key, and says which is missing", !api.running && api.code !== 0 && api.said.includes(idOf(KEY_A)), api.said.slice(-500));
  check("nor does collab", !collab.running && collab.code !== 0 && collab.said.includes(idOf(KEY_A)), collab.said.slice(-500));
  check("neither prints a key", [KEY_A, KEY_B].every((key) => !api.said.includes(key) && !collab.said.includes(key)));

  // Changing the key: DATA_KEY=new,old.
  const both = open(`${KEY_B},${KEY_A}`);
  await both.db.insert(dataKeys).values({ id: idOf(KEY_B) }).onConflictDoNothing();
  // One from a server that still had the old key alone.
  await filesOf(a).put(blobKey(ROOM, "cd".repeat(32)), code, "image/png");
  const [first, second] = [jobOn(both), jobOn(both)];
  check("while it's changing, the page says to keep the old key", (await first.state()).olderKeys[0] === idOf(KEY_A));
  const began = performance.now();
  const did = await Promise.all([first.run(), second.run()]);
  const took = performance.now() - began;
  check("two servers don't both do it", did.filter((one) => one.done).length === 1 && did.some((one) => one.sealed === 0), JSON.stringify(did));
  const sealed = Math.max(...did.map((one) => one.sealed));
  check(`${sealed} things went under the new key`, sealed >= 1_239 && did.every((one) => one.unreadable === 0), JSON.stringify(did));
  console.log(`      in ${Math.round(took)} ms`);
  const keys = (await both.db.select().from(dataKeys)).map((row) => row.id);
  check("the old key is forgotten once nothing needs it", keys.length === 1 && keys[0] === idOf(KEY_B), keys.join(", "));
  const withB = await read(open(KEY_B));
  check("and everything opens with the new key alone", !wrong(withB), wrong(withB));

  // Someone writes to a row between its being read and written back.
  const b = open(`${KEY_A},${KEY_B}`);
  const real = b.sql.begin.bind(b.sql);
  let raced = false;
  b.sql.begin = async (work) => {
    if (!raced) {
      raced = true;
      await both.db.update(orgAi).set({ keySealed: both.vault.sealText("org-ai", ORG, "sk-newer") });
    }
    return real(work);
  };
  const again = await jobOn(b).run();
  const [kept] = await b.db.select().from(orgAi);
  check("a row changed meanwhile keeps the change, and is sealed on the next pass", raced && again.done && new SecretBox(b.vault, AUTH).open("org-ai", ORG, kept.keySealed) === "sk-newer" && String(kept.keySealed).startsWith(`cc1:${idOf(KEY_A)}`), JSON.stringify({ raced, again }));

  // Something moved into another room, by someone who can write to the database but doesn't have the key.
  await b.db.insert(rooms).values({ id: "VAULT2", orgId: ORG, name: "Theirs", createdBy: PERSON });
  await b.sql`insert into messages (room_id, user_id, body) select 'VAULT2', user_id, body from messages where room_id = ${ROOM}`;
  const moved = await new MessagesService(b).list("VAULT2", { limit: 10 });
  check("a message copied into another room can't be read there", moved.length === 2 && moved.every((message) => message.body === "This message can't be read."), JSON.stringify(moved.map((message) => message.body)));
} catch (error) {
  check("the suite ran to the end", false, error.stack);
} finally {
  for (const child of children) child.kill();
  await Promise.allSettled(handles.map((handle) => handle.close()));
  await store.deletePrefix("rooms/").catch(() => {});
  const gone = new URL(`${process.env.S3_ENDPOINT.replace(/\/+$/, "")}/${bucket}`);
  const { host: _, ...headers } = signRequest({ method: "DELETE", url: gone, payloadHash: "UNSIGNED-PAYLOAD", region: process.env.S3_REGION || "us-east-1", accessKey: process.env.S3_ACCESS_KEY, secretKey: process.env.S3_SECRET_KEY });
  const answer = await fetch(gone, { method: "DELETE", headers });
  check("its bucket is removed", answer.status === 204, `${answer.status} ${await answer.text()}`);
  await main.sql.unsafe(`drop database if exists "${name}" with (force)`).catch((error) => check("its database is removed", false, error.message));
  await main.close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
