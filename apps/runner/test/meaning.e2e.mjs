// Finding rows by meaning in a room's PostgreSQL (src/meaning.ts): pgvector is there, also for a database from before it, with its data; a text
// column is read a round at a time; the nearest rows come first, with filters and pages; text that changes waits to be read again; and two models'
// numbers are never compared. The real database in E2ETST's sandbox, through the runner and the API, with a stand-in for the model on Ollama's port
// (AI_PROVIDER=ollama, and Ollama itself not running), which knows a few words' meanings.
//   node --env-file=../../.env test/meaning.e2e.mjs        (from apps/runner, with the dev stack running)
// Against another runner (RUNNER_URL, such as one on Kubernetes), give APP_URL too for the API that uses it, or that part is left out.
import { createServer } from "node:http";

import { signServiceToken } from "@codechatter/auth/service-token";
import Docker from "dockerode";

const ROOM = process.env.E2E_ROOM ?? "E2ETST";
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const APP = process.env.APP_URL ?? "http://localhost:8080";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");
const { driver, namespace = "dev" } = await fetch(`${RUNNER}/healthz`).then((r) => r.json());

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).replace(/\s+/g, " ").slice(0, 500)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What a text is about, as numbers: animals, money, weather, and a little of everything. */
const TOPICS = [/cat|kitten|dog|puppy|pet/gi, /invoice|refund|money|paid|charge/gi, /rain|storm|sunny|snow/gi];
const MODEL = "nomic-embed-text";
const OTHER = "stand-in-embed-small";
const read = [];
const model = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.url.startsWith("/api/tags")) return res.end(JSON.stringify({ models: [{ name: `${MODEL}:latest`, model: `${MODEL}:latest` }] }));
    if (!req.url.endsWith("/embeddings")) return res.writeHead(404).end("{}");
    const { input, model: asked } = JSON.parse(body);
    const texts = [input].flat();
    read.push(...texts);
    const data = texts.map((text, index) => ({ object: "embedding", index, embedding: [...TOPICS.map((topic) => (text.match(topic) ?? []).length), 0.1].concat(asked.startsWith(OTHER) ? [0] : []) }));
    res.end(JSON.stringify({ object: "list", model: asked, data, usage: { prompt_tokens: texts.length, total_tokens: texts.length } }));
  });
});
await new Promise((resolve, reject) => {
  model.once("error", () => reject(new Error("Something is on port 11434 (Ollama?). This test puts its own model there: stop it first.")));
  model.listen(11434, resolve);
});

const call = async (method, path, body) => {
  const res = await fetch(`${RUNNER}/rooms/${ROOM}/${path}`, {
    method,
    headers: { authorization: `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const sql = async (query) => {
  const { body } = await call("POST", "databases/postgres/query", { query });
  if (body?.error !== null) throw new Error(`${String(query).slice(0, 80)}: ${body?.error}`);
  return body.results.flatMap((set) => (set.type === "rows" ? set.rows : []));
};
async function started() {
  await call("POST", "databases/postgres");
  for (let i = 0; i < 90; i += 1) {
    const list = (await call("GET", "databases")).body;
    const one = list?.find(({ kind }) => kind === "postgres");
    if (one?.state === "running") return;
    if (one?.state === "failed") throw new Error(`PostgreSQL didn't start: ${JSON.stringify(one.detail)}`);
    await sleep(1_000);
  }
  throw new Error("PostgreSQL took too long to start.");
}
const round = (more = {}) => call("POST", "databases/postgres/meaning", { name: "zz_tickets", column: "body", model: MODEL, ...more });
const find = (text, more = {}) => call("POST", "databases/postgres/nearest", { name: "zz_tickets", near: { column: "body_embedding", text }, model: MODEL, ...more });
const cell = (answer, column) => {
  const set = answer.body?.results?.[0];
  return set?.rows.map((row) => row[set.columns.indexOf(column)]) ?? [];
};

try {
  await started();
  await sql(`drop table if exists zz_tickets, zz_long, zz_big, "zz Odd ""table"; drop extension if exists vector cascade`);

  if (driver === "docker") {
    // As rooms' databases were made before: no pgvector mounted. It's also what a sandbox image without it gives.
    await sql("drop table if exists zz_before; create table zz_before (id int primary key); insert into zz_before values (7)");
    const docker = new Docker();
    const name = `cc-${namespace}-postgres-${ROOM.toLowerCase()}`;
    const info = await docker.getContainer(name).inspect();
    await call("POST", "databases/postgres/stop"); // Which removes the container and keeps the data.
    const network = Object.keys(info.NetworkSettings.Networks)[0];
    const old = await docker.createContainer({
      name,
      Image: info.Config.Image,
      Cmd: info.Config.Cmd,
      Env: info.Config.Env,
      User: info.Config.User,
      Labels: { ...info.Config.Labels, "codechatter.config": info.Config.Labels["codechatter.config"].replace(/-?cc-pgvector-.*$/, "") },
      HostConfig: { ...info.HostConfig, Mounts: info.HostConfig.Mounts.filter(({ Target }) => Target !== "/opt/pgvector") },
      NetworkingConfig: { EndpointsConfig: { [network]: { Aliases: ["postgres"] } } },
    });
    await old.start();
    let ready = false;
    for (let i = 0; i < 40 && !ready; i += 1) {
      ready = await sql("select 1").then(() => true, () => sleep(500));
    }
    check("PostgreSQL starts and answers without pgvector's files", ready);
    await sql("create table zz_tickets (id int, body text); insert into zz_tickets values (1, 'a cat')");
    const refused = await round();
    check("searching there says to start the database again", refused.status === 409 && /Stop it and start it again/.test(refused.body?.error ?? ""), refused);
    await sql("drop table zz_tickets");
    await call("POST", "databases/postgres/stop");
    await started();
    const kept = await sql("select id from zz_before");
    const mounts = (await docker.getContainer(name).inspect()).HostConfig.Mounts;
    check("started again, it has pgvector, read-only, and the data it had", kept[0]?.[0] === "7" && mounts.some(({ Target, ReadOnly }) => Target === "/opt/pgvector" && ReadOnly), { kept, mounts });
    await sql("drop table zz_before");
  }

  await sql(`create table zz_tickets (id int primary key, body text, area text, score numeric);
    insert into zz_tickets select n, 'Nothing much happened today, number ' || n, 'other', n from generate_series(100, 399) n;
    insert into zz_tickets values (1, 'My cat had a kitten and the dog is a pet', 'home', 1), (2, 'The invoice was paid twice, I want a refund', 'billing', 2),
      (3, 'A storm with rain and snow', 'home', 3), (4, 'The puppy ate my invoice', 'billing', 4), (5, null, 'home', 5), (6, '', 'home', 6),
      (7, 'It''s "quoted" \\ back\\slash $$ {1} NULL cat', 'home', 7)`);

  // Getting it ready, a round at a time.
  const first = await round();
  check("the first round reads 200 rows and says how many are left", first.status === 200 && first.body.column === "body_embedding" && first.body.done === 200 && first.body.left === 105, first);
  const part = await find("kitten");
  check("a search meanwhile says how many rows are still waiting", part.status === 200 && part.body.waiting === 105, part);
  let last = first;
  for (let i = 0; i < 5 && last.body?.left > 0; i += 1) last = await round();
  check("asked again until none are left; empty text and no text aren't waited for", last.status === 200 && last.body.left === 0, last);
  check("the model was told what's being stored", read.some((text) => text.startsWith("search_document: My cat had")), read.slice(0, 3));
  check("awkward text reached the model as it's written", read.includes(`search_document: It's "quoted" \\ back\\slash $$ {1} NULL cat`), read.filter((text) => text.includes("quoted")));

  // Finding.
  const pets = await find("a pet kitten");
  check("the nearest rows come first", cell(pets, "id").slice(0, 2).sort().join() === "1,7" && cell(pets, "id")[2] === "4", cell(pets, "id").slice(0, 5));
  const closeness = cell(pets, "closeness").map(Number);
  check("each row says how close it is, and they go down", closeness[0] > 0.9 && closeness.every((one, i) => i === 0 || one <= closeness[i - 1]), closeness.slice(0, 6));
  check("rows with no text aren't among them", !cell(pets, "id").some((id) => id === "5" || id === "6") && pets.body.waiting === 0, pets.body.waiting);
  check("the question is told from what's stored", read.includes("search_query: a pet kitten"));
  check("it shows the SQL it ran, which runs as it is", (await sql(pets.body.query)).length === cell(pets, "id").length, pets.body.query?.slice(0, 300));
  const billing = await find("pets", { filters: [{ column: "area", op: "is", value: "billing" }] });
  check("filters stay: only billing, the puppy first", cell(billing, "id").join() === "4,2", billing);
  const second = await find("a pet kitten", { offset: 100 });
  check("the next page starts where the first ended", cell(second, "id").length === 100 && !cell(second, "id").some((id) => cell(pets, "id").includes(id)), cell(second, "id"));

  // With an index a search only looks at so many rows (40, unless told otherwise): pages would end early, and filters lose rows.
  await sql(`create table zz_big (id int primary key, v vector(4));
    insert into zz_big select n, (select array_agg(random() + g * 0 + n * 0)::vector from generate_series(1, 4) g) from generate_series(1, 20000) n;
    create index on zz_big using hnsw (v vector_cosine_ops); analyze zz_big`);
  const indexed = await find("a pet kitten", { name: "zz_big", near: { column: "v", text: "a pet kitten" } });
  check("every row is looked at, also when the room's code made an index", cell(indexed, "id").length === 100, cell(indexed, "id").length);

  // Text that changes.
  await sql("update zz_tickets set body = 'Sunny, then rain' where id = 1; update zz_tickets set score = 9 where id = 7");
  const changed = await find("a pet kitten");
  check("a row whose text changed waits, and one whose other columns did doesn't", changed.body.waiting === 1 && cell(changed, "id")[0] === "7" && !cell(changed, "id").includes("1"), changed.body.waiting);
  const again = await round();
  check("one more round reads just that row", again.body.done === 1 && again.body.left === 0, again);
  check("and it's found by what it says now", cell(await find("rain"), "id").slice(0, 2).includes("1"));
  await sql("insert into zz_tickets (id, body, body_embedding) values (8, 'made by code', '[5,0,0,0.1]'); update zz_tickets set body = 'made by code, again', body_embedding = '[6,0,0,0.1]' where id = 8");
  check("numbers the room's own code writes with the text are kept", (await sql("select body_embedding from zz_tickets where id = 8"))[0]?.[0] === "[6,0,0,0.1]");

  // Two models.
  const wrong = await find("cat", { model: OTHER });
  check("another model's question is refused, in plain words", wrong.status === 409 && /Make them searchable again/.test(wrong.body?.error ?? ""), wrong);
  const wrongRound = await round({ model: OTHER });
  check("and so is adding its numbers beside the first's", wrongRound.status === 409 && /Make them searchable again/.test(wrongRound.body?.error ?? ""), wrongRound);
  const over = await round({ again: true });
  check("reading them all again starts over", over.body.done === 200 && over.body.left === 106, over);
  await sql("alter table zz_tickets drop column body_embedding; alter table zz_tickets add column body_embedding text");
  const taken = await round();
  check("a column of that name that's someone else's isn't touched", taken.status === 409 && /Rename it first/.test(taken.body?.error ?? ""), taken);

  // Names that need care, and columns that aren't there.
  await sql(`create table "zz Odd ""table" ("the ""text'" text); insert into "zz Odd ""table" values ('a dog'), ('a storm')`);
  const odd = { name: 'zz Odd "table' };
  const oddRound = await round({ ...odd, column: `the "text'` });
  check("awkward names are quoted", oddRound.status === 200 && oddRound.body.done === 2 && oddRound.body.left === 0, oddRound);
  const oddFind = await find("puppy", { ...odd, near: { column: oddRound.body.column, text: "puppy" } });
  check("and searched", cell(oddFind, `the "text'`)[0] === "a dog", oddFind);
  const none = await find("cat", { near: { column: "nothing_here", text: "cat" } });
  check("a column that isn't there is said so", none.status === 409 && /isn't there/.test(none.body?.error ?? ""), none);
  const hostile = await find(`cat'); drop table zz_tickets; --`, { ...odd, near: { column: oddRound.body.column, text: `cat'); drop table zz_tickets; --` } });
  check("what's asked can't be SQL", hostile.status === 200 && (await sql("select count(*) from zz_tickets"))[0][0] !== "0", hostile);
  check("no empty question", (await find("   ")).status === 400);

  // Long text: a round is so many characters too, and only the start of each is read.
  await sql(`create table zz_long (body text); insert into zz_long select repeat('dog ', 3000) from generate_series(1, 20)`);
  read.length = 0;
  const long = await round({ name: "zz_long" });
  check("a round of long texts stops sooner", long.body.done === 13 && long.body.left === 7 && read.at(-1).length < 8_100, long);

  // Secrets: what's read goes through the gateway's shield.
  read.length = 0;
  const key = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dcX"].join("_");
  await sql(`insert into "zz Odd ""table" values ('the dog''s key is ${key}')`);
  await round({ ...odd, column: `the "text'` });
  check("a key in a row isn't shown to the model", read.length > 0 && !read.some((text) => text.includes(key)), read);

  // Through the API: who may.
  const signIn = async (email) => {
    const res = await fetch(`${APP}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: APP }, body: JSON.stringify({ email, password: "codechatter123" }) });
    if (!res.ok) throw new Error(`Couldn't sign in as ${email}: ${res.status}`);
    const cookie = res.headers.getSetCookie().map((one) => one.split(";")[0]).join("; ");
    return async (path, body) => {
      const answer = await fetch(`${APP}/api/rooms/${ROOM}/databases/postgres/${path}`, { method: "POST", headers: { "content-type": "application/json", cookie, origin: APP }, body: JSON.stringify(body) });
      return { status: answer.status, body: await answer.json().catch(() => null) };
    };
  };
  if (!process.env.RUNNER_URL || process.env.APP_URL) {
    const owner = await signIn("test1@codechatter.local");
    const viaApi = await owner("meaning", { ...odd, column: `the "text'`, again: true });
    check("the API picks the server's embedding model", viaApi.status === 200 && viaApi.body.done === 3, viaApi);
    const found = await owner("nearest", { ...odd, near: { column: oddRound.body.column, text: "puppy" } });
    check("and finds rows with it", found.status === 200 && cell(found, `the "text'`)[0].includes("dog"), found);
  }
  const stranger = await fetch(`${APP}/api/rooms/${ROOM}/databases/postgres/nearest`, { method: "POST", headers: { "content-type": "application/json", origin: APP }, body: JSON.stringify({ ...odd, near: { column: "x", text: "puppy" } }) });
  check("someone not signed in is refused", stranger.status === 401, stranger.status);
} finally {
  await sql(`drop table if exists zz_tickets, zz_before, zz_long, zz_big, "zz Odd ""table"; drop function if exists codechatter_meaning_changed cascade`).catch(() => {});
  await call("POST", "databases/postgres/stop");
  model.close();
  model.closeAllConnections();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
