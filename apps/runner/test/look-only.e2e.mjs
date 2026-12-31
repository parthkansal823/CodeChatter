// What someone who may only look can open: the project's data, and nothing else in the room's sandbox. The home folder and /tmp hold what automations, notebooks
// and other programs keep there, which the app shows only to those who may run code. In a disposable public room, deleted at the end, as a visitor to it.
//   node --env-file=../../.env test/look-only.e2e.mjs        (from apps/runner, with the dev stack running)
import Docker from "dockerode";

const APP = process.env.APP_URL ?? "http://localhost:8080";
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const NAMESPACE = (await fetch(`${RUNNER}/healthz`).then((r) => r.json())).namespace ?? process.env.SANDBOX_NAMESPACE ?? "dev";
const SECRET = `kept-${Date.now().toString(36)}`;

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${String(detail).replace(/\s+/g, " ").slice(0, 400)}`}`);
};
async function signIn(email) {
  const answer = await fetch(`${APP}/api/auth/sign-in/email`, { method: "POST", headers: { origin: APP, "content-type": "application/json" }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!answer.ok) throw new Error(`sign-in: ${answer.status}`);
  const cookie = answer.headers.getSetCookie().map((one) => one.split(";")[0]).join("; ");
  return async (method, path, body) => {
    const response = await fetch(`${APP}/api/${path}`, { method, headers: { origin: APP, cookie, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) });
    const text = await response.text();
    return { status: response.status, text, body: /^[[{]/.test(text) ? JSON.parse(text) : null };
  };
}

const [owner, visitor] = [await signIn("test1@codechatter.local"), await signIn("test2@codechatter.local")];
let room = null;
/** A command in the room's sandbox, as the room's user. */
async function inSandbox(script) {
  const exec = await new Docker().getContainer(`cc-${NAMESPACE}-room-${room.toLowerCase()}`).exec({ Cmd: ["sh", "-c", `umask 002; ${script}`], User: "10001", WorkingDir: "/workspace", AttachStdout: true, AttachStderr: true });
  const stream = await exec.start({});
  let text = "";
  stream.on("data", (chunk) => (text += chunk.toString("latin1")));
  await new Promise((resolve) => stream.on("end", resolve));
  return text;
}

try {
  room = (await owner("POST", "rooms", { name: "Only looking", description: "", templateId: "blank", visibility: "public" })).body.id;
  await owner("GET", `rooms/${room}/duckdb`);
  const home = (await inSandbox(`python3 -c "import os; print(os.path.expanduser('~'), end='')"`)).replace(/[^\x20-\x7e]/g, "").trim();
  const made = await inSandbox(`python3 - <<'PY'
import duckdb, json, os, sqlite3
home = os.path.expanduser("~")
os.makedirs(home + "/automations/runs/look-only", exist_ok=True)
for path in (home + "/automations/runs/look-only/run.json", "/tmp/look-only.json"):
    json.dump([{"payload": "${SECRET}"}], open(path, "w"))
open("/workspace/sales.csv", "w").write("region,amount\\nnorth,17\\n")
for path in ("/workspace/shop.duckdb", home + "/other.duckdb"):
    db = duckdb.connect(path); db.execute("create table items as select '${SECRET}' as payload" if path.startswith(home) else "create table items as select 'pen' as payload"); db.close()
for path in ("/workspace/app.db", home + "/other.db"):
    db = sqlite3.connect(path); db.execute("create table items (payload text)"); db.execute("insert into items values (?)", ("${SECRET}" if path.startswith(home) else "pen",)); db.commit(); db.close()
os.symlink("/tmp/look-only.json", "/workspace/link.json")
os.symlink(home, "/workspace/away")
print("made")
PY`);
  check("a public room, with data in the project and in the sandbox's home folder", made.includes("made") && home.startsWith("/"), `${home} ${made}`);
  const look = (path, body) => visitor("POST", `rooms/${room}/${path}`, body);

  // What a visitor may see.
  const data = await look("duckdb/preview", { name: "sales.csv" });
  check("a visitor sees the project's data files", data.status === 200 && data.text.includes("north"), data.text);
  const [duck, lite] = [await look("duckdb/preview", { path: "shop.duckdb", name: "items" }), await look("sqlite/preview", { path: "app.db", name: "items" })];
  check("and its databases", duck.text.includes("pen") && lite.text.includes("pen"), `${duck.text} ${lite.text}`);
  check("but can't write a query", (await look("duckdb/query", { query: "select 1" })).status === 403 && (await look("sqlite/query", { path: "app.db", query: "select 1" })).status === 403);

  // Anything else in the sandbox.
  const run = `${home}/automations/runs/look-only/run.json`;
  const names = [run, `${home}/automations/runs/**/*.json`, `..${run}`, `file:${run}`, `file://${run}`, "/tmp/look-only.json", "link.json", "away/automations/runs/look-only/run.json"];
  const read = [];
  for (const name of names) {
    for (const path of [undefined, "shop.duckdb"]) if ((await look("duckdb/preview", { name, ...(path && { path }) })).text.includes(SECRET)) read.push(path ? `${name} (beside ${path})` : name);
  }
  check("no file outside the project opens as a table", read.length === 0, read.join(", "));
  const said = (await look("duckdb/preview", { name: run })).body;
  check("and it says why", said?.error === "Only files in the project can be looked at here.", JSON.stringify(said));
  const linked = [
    await look("duckdb/preview", { path: "away/other.duckdb", name: "items" }),
    await look("duckdb/schema", { path: "away/other.duckdb" }),
    await look("sqlite/preview", { path: "away/other.db", name: "items" }),
    await look("sqlite/schema", { path: "away/other.db" }),
  ];
  check("nor a database through a link that leads out of it", linked.every((one) => one.status === 409 && /outside the project/.test(one.text)), linked.map((one) => `${one.status} ${one.text}`).join(" | "));
  const listed = (await look("duckdb/schema", {})).body?.tables ?? [];
  check("the data files' columns are read in the project only", listed.find((one) => one.name === "sales.csv")?.columns.length === 2 && !listed.find((one) => one.name === "link.json")?.columns.length, JSON.stringify(listed));
  const refused = [await look("sqlite/preview", { path: "../tmp/x.db", name: "items" }), await look("sqlite/preview", { path: `${home}/other.db`, name: "items" }), await look("latex", { op: "pdf", file: "../tmp/x.tex" })];
  check("addresses that lead out are refused", refused.every((one) => one.status === 400), refused.map((one) => one.status).join());
  const running = [await look("data/summary", { columns: ["n"], rows: [["1"], ["2"]] }), await look("lakehouse", { op: "overview" }), await look("flow", { op: "status" })];
  check("and what runs in the sandbox isn't a visitor's to start", running.every((one) => one.status === 403), running.map((one) => `${one.status} ${one.text.slice(0, 80)}`).join(" | "));

  // Whoever may run code reads what they like, as in the terminal.
  const asked = await owner("POST", `rooms/${room}/duckdb/query`, { query: `select payload from '${run}'` });
  check("the query console still opens any file", asked.text.includes(SECRET), asked.text);
  const throughLink = await owner("POST", `rooms/${room}/sqlite/query`, { path: "away/other.db", query: "select payload from items" });
  check("and a database through a link", throughLink.text.includes(SECRET), throughLink.text);
} catch (error) {
  check("nothing unexpected happened", false, error instanceof Error ? error.stack : String(error));
} finally {
  if (room) check("the room is deleted", (await owner("DELETE", `rooms/${room}`)).status === 204);
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
