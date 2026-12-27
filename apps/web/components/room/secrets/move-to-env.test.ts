import assert from "node:assert/strict";
import { test } from "node:test";

import { knownSecrets, secretsInCode } from "@codechatter/contracts";

import { allowComment, moveToEnv, runsInBrowser } from "./move-to-env";
import { secretsInFiles } from "./room-secrets";

// In pieces, so this file has nothing a scanner would stop.
const GITHUB = ["ghp_", "R8kd2LmQ9xZp4TnW7vYb3HcJ6fGd1EaU5oRi"].join("");
const RANDOM = ["q7Zp2Lx9", "Vn4Rt8Kd3Wm6"].join("");

/** The file after moving its first secret, and the .env's text. */
function moved(path: string, text: string, files: Record<string, string> = {}) {
  const known = knownSecrets(Object.entries(files).filter(([name]) => name.endsWith(".env")).map(([name, content]) => ({ path: name, text: content })));
  const [found] = secretsInCode(path, text, known);
  assert.ok(found, `nothing found in ${text}`);
  const move = moveToEnv(path, text, found, (one) => files[one] ?? null);
  if (!move) return null;
  let after = text.slice(0, move.start) + move.text + text.slice(move.end);
  if (move.needs) after = after.slice(0, move.needs.at) + move.needs.text + after.slice(move.needs.at);
  return { after, env: (files[move.envPath] ?? "") + move.envAdd, path: move.envPath, name: move.name };
}

test("a key is read from .env in the file's own language", () => {
  const cases: Array<[path: string, before: string, after: string, name: string]> = [
    ["app.js", `const githubToken = "${GITHUB}";`, "const githubToken = process.env.GITHUB_TOKEN;", "GITHUB_TOKEN"],
    ["app.ts", `const token: string = '${GITHUB}'`, "const token: string = process.env.GITHUB_TOKEN!", "GITHUB_TOKEN"],
    ["app.ts", `client.login("${GITHUB}")`, "client.login(process.env.GITHUB_TOKEN!)", "GITHUB_TOKEN"],
    ["View.tsx", `  return <Map apiKey="${RANDOM}" />;`, "  return <Map apiKey={process.env.API_KEY!} />;", "API_KEY"],
    ["app.py", `import sys\nPASSWORD = "${RANDOM}"\n`, 'import os\nimport sys\nPASSWORD = os.environ["PASSWORD"]\n', "PASSWORD"],
    ["app.py", `"""What it does."""\nstripe_secret_key = '${RANDOM}'\n`, '"""What it does."""\nimport os\nstripe_secret_key = os.environ["STRIPE_SECRET_KEY"]\n', "STRIPE_SECRET_KEY"],
    ["app.py", `import os, sys\nconfig = {"client_secret": "${RANDOM}"}`, 'import os, sys\nconfig = {"client_secret": os.environ["CLIENT_SECRET"]}', "CLIENT_SECRET"],
    ["main.go", `package main\n\nimport (\n\t"fmt"\n)\n\nvar apiKey = "${RANDOM}"\n`, 'package main\n\nimport (\n\t"os"\n\t"fmt"\n)\n\nvar apiKey = os.Getenv("API_KEY")\n', "API_KEY"],
    ["a.rb", `client = Client.new(api_key: "${RANDOM}")`, 'client = Client.new(api_key: ENV.fetch("API_KEY"))', "API_KEY"],
    ["Main.java", `String dbPassword = "${RANDOM}";`, 'String dbPassword = System.getenv("DB_PASSWORD");', "DB_PASSWORD"],
    ["deploy.sh", `ACCESS_TOKEN="${RANDOM}"`, 'ACCESS_TOKEN="$ACCESS_TOKEN"', "ACCESS_TOKEN"],
  ];
  for (const [path, before, after, name] of cases) assert.deepEqual(moved(path, before), { after, env: `${name}=${before.includes(GITHUB) ? GITHUB : RANDOM}\n`, path: ".env", name }, path);
});

test("an address with a password in it goes whole", () => {
  const url = `postgres://app:${RANDOM}@db.example.org:5432/shop?sslmode=require`;
  assert.deepEqual(moved("db.js", `connect("${url}")`), { after: "connect(process.env.DATABASE_URL)", env: `DATABASE_URL=${url}\n`, path: ".env", name: "DATABASE_URL" });
});

test("the .env nearest the file is used, and what it has already", () => {
  const files = { ".env": "A=1", "api/.env": `PORT=3000\nTOKEN=${RANDOM}` };
  // The same value is there under a name of its own.
  assert.deepEqual(moved("api/src/app.js", `send("${RANDOM}")`, files), { after: "send(process.env.TOKEN)", env: files["api/.env"], path: "api/.env", name: "TOKEN" });
  // The name is taken by something else; the last line gets its end.
  assert.deepEqual(moved("web/app.js", `const a = { githubToken: "${GITHUB}" }`, { ".env": "GITHUB_TOKEN=other" })?.env, `GITHUB_TOKEN=other\nGITHUB_TOKEN_2=${GITHUB}\n`);
});

test("nothing is offered where it wouldn't come out right", () => {
  assert.equal(moved("app.js", "const url = `postgres://app:" + RANDOM + "@db.example.org/${name}`;"), null);
  assert.equal(moved("app.py", `token = f"${GITHUB}"`), null);
  assert.equal(moved("config.json", `{"token": "${GITHUB}"}`), null);
  assert.equal(moved("notes.md", `the key is ${GITHUB}`), null);
  assert.equal(moved("key.js", 'const key = "-----BEGIN PRIVATE KEY-----"'), null);
});

test("code for the page's visitors can't keep a key at all", () => {
  const vite = { "web/vite.config.ts": "", "web/.env": "" };
  assert.equal(moved("web/src/App.tsx", `const key = "${GITHUB}"`, vite), null);
  assert.notEqual(moved("api/src/app.ts", `const key = "${GITHUB}"`, vite), null);
  const none = () => false;
  assert.equal(runsInBrowser("index.html", "", none), true);
  assert.equal(runsInBrowser("app/page.tsx", '// a page\n"use client";\n', none), true);
  assert.equal(runsInBrowser("app/page.tsx", "export default 1", none), false);
  assert.equal(runsInBrowser("server/index.ts", "", () => true), false);
});

test("a line can say it isn't a secret, in the file's own kind of comment", () => {
  assert.deepEqual(["a.py", "a.ts", "a.sql", "a.html", "a.json"].map(allowComment), ["  # gitleaks:allow", " // gitleaks:allow", " -- gitleaks:allow", " <!-- gitleaks:allow -->", null]);
  assert.deepEqual(secretsInCode("a.ts", `const token = "${GITHUB}";${allowComment("a.ts")}`), []);
});

test("before a room is public: the files with keys in them, by name and never by value", () => {
  const found = secretsInFiles([
    { path: "app.ts", text: `// one\nconst token = "${GITHUB}";` },
    { path: "README.md", text: "Set your password in .env" },
    { path: ".env", text: `PORT=3000\nDB_PASSWORD=dragonfly\nAPI_KEY=${RANDOM}\n` },
    { path: "web/.env", text: "PORT=3000\nNODE_ENV=production\n" },
    { path: ".env.example", text: "API_KEY=your-key-here\n" },
    { path: "server.key", text: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n" },
  ]);
  assert.deepEqual(found, [
    { path: ".env", line: 2, what: ["DB_PASSWORD", "API_KEY"] },
    { path: "server.key", line: 1, what: ["Private key"] },
    { path: "app.ts", line: 2, what: ["GitHub token"] },
  ]);
  assert.ok(!JSON.stringify(found).includes(RANDOM) && !JSON.stringify(found).includes("dragonfly"));
});
