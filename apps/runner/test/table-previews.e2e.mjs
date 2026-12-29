// What someone who may only look at a room gets from its databases' table browser, and what they can't: the names, sorting and filters they send are data, for
// each database's own client too, never a command. A room of its own, removed at the end, with a real MySQL and MariaDB in it.
//   node --env-file=../../.env test/table-previews.e2e.mjs        (from apps/runner, with the dev stack running)
import { execFileSync } from "node:child_process";

const BASE = process.env.APP_URL ?? "http://localhost:8080";
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const NAMESPACE = process.env.SANDBOX_NAMESPACE ?? "dev";
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).replace(/\s+/g, " ").slice(0, 400)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function person(email) {
  const response = await fetch(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { origin: BASE, "content-type": "application/json" }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!response.ok) throw new Error(`sign-in ${email}: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((one) => one.split(";")[0]).join("; ");
  return async (path, method = "GET", json) => {
    const answer = await fetch(`${BASE}${path}`, { method, signal: AbortSignal.timeout(120_000), headers: { origin: BASE, cookie, ...(json !== undefined && { "content-type": "application/json" }) }, ...(json !== undefined && { body: JSON.stringify(json) }) });
    const text = await answer.text();
    return { status: answer.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
  };
}

const [owner, viewer] = await Promise.all([person("test1@codechatter.local"), person("test2@codechatter.local")]);
const two = (await viewer("/api/me")).body.user.id;
let room = null;
try {
  const created = await owner("/api/rooms", "POST", { name: `Table previews ${Date.now().toString(36)}`, templateId: "blank" });
  room = created.body.id;
  await viewer("/api/rooms/join", "POST", { code: room, inviteToken: created.body.inviteToken });
  await owner(`/api/rooms/${room}/people/${two}`, "PATCH", { role: "viewer" });
  check("theyMayOnlyLook", (await viewer(`/api/rooms/${room}`)).body.role === "viewer");

  for (const kind of ["mysql", "mariadb"]) {
    await owner(`/api/rooms/${room}/databases/${kind}`, "POST", {});
    let state = null;
    for (let i = 0; i < 90 && state !== "running"; i++) {
      await sleep(2000);
      const list = (await owner(`/api/rooms/${room}/databases`)).body;
      state = (Array.isArray(list) ? list : (list.databases ?? [])).find((one) => one.kind === kind)?.state;
    }
    check(`${kind}: isUp`, state === "running", state);
    const ask = (who, path, json) => who(`/api/rooms/${room}/databases/${kind}/${path}`, "POST", json);
    const container = `cc-${NAMESPACE}-${kind}-${room.toLowerCase()}`;
    await ask(owner, "query", { query: "create table pets (name varchar(80), note varchar(80)); insert into pets values ('Rex', 'a\\\\b'), ('Kit', null)" });
    const rows = await ask(viewer, "preview", { name: "pets", filters: [{ column: "note", op: "contains", value: "\\" }] });
    check(`${kind}: aViewerSeesARow`, rows.status === 200 && rows.body.results?.[0]?.rows?.length === 1, rows.body);
    // A backslash is an ordinary character in a quoted name, and mysql's client has commands of its own that start with one.
    const run = await ask(viewer, "preview", { name: "a\\", filters: [{ column: " \\! id > /tmp/cc-ran; #", op: "is", value: "x" }] });
    const ran = execFileSync("docker", ["exec", container, "sh", "-c", "cat /tmp/cc-ran 2>/dev/null || true"]).toString().trim();
    check(`${kind}: andRunsNothingWithAName`, ran === "", `${ran} ${JSON.stringify(run.body)}`);
    for (const sent of [{ name: "pets", sort: [{ column: "a\\" }, { column: " \\! id > /tmp/cc-ran2; #" }] }, { name: "pets", schema: "a\\", filters: [{ column: "`\\! id > /tmp/cc-ran2; #", op: "is", value: "x" }] }, { name: "pets", filters: [{ column: "name", op: "is", value: "\\' \\! id > /tmp/cc-ran2; #" }] }, { name: "pets\n\\! id > /tmp/cc-ran2" }, { name: "pets\nsystem id > /tmp/cc-ran2\n" }]) await ask(viewer, "preview", sent);
    const later = execFileSync("docker", ["exec", container, "sh", "-c", "cat /tmp/cc-ran2 2>/dev/null || true"]).toString().trim();
    check(`${kind}: norWithASortASchemaOrAValue`, later === "", later);
  }
} catch (error) {
  check("completedWithoutError", false, `${error.stack ?? error}`);
} finally {
  if (room) check("theRoomIsGone", (await owner(`/api/rooms/${room}`, "DELETE")).status < 300);
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
