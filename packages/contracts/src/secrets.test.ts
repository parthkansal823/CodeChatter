import { describe, expect, it } from "vitest";

import { isPrivateFile, knownSecrets, maskSecret, MAX_FINDINGS, placeSecrets, readSettings, scanSecrets, secretPlaces, secretsInCode, secretsToPeople, swapSecrets, TooMuchToLookThrough, type KnownSecrets } from "./secrets.js";

// Made-up secrets in each provider's shape; built from parts so this file isn't one itself.
const AWS_ID = ["AKIA", "Z7QK2M4XW9PLR3TB"].join("");
const AWS_SECRET = ["kT9rQ2vX7mZp4LwN8sYb", "3HcJ6fGd1EaU5oRi0VtK"].join("");
const GITHUB = ["ghp_", "R8kd2LmQ9xZp4TnW7vYb3HcJ6fGd1EaU5oRi"].join("");
const STRIPE = ["sk_live_", "51HqZ8kLmQ9xZp4TnW7vYb3HcJ"].join("");
const GOOGLE = ["AIza", "SyD8kLmQ9xZp4TnW7vYb3HcJ6fGd1EaU5oR"].join("");
const one = (path: string, content: string) => scanSecrets([{ path, content }]);
const kinds = (path: string, content: string) => one(path, content).map((f) => f.kind);

describe("scanSecrets", () => {
  it("finds well-known token shapes, with the line and only the ends shown", () => {
    const found = one("src/config.ts", `const region = "eu-west-1";\nconst id = "${AWS_ID}";\nconst gh = "${GITHUB}";\n`);
    expect(found).toEqual([
      { path: "src/config.ts", line: 2, kind: "AWS access key ID", preview: "AKIA…R3TB" },
      { path: "src/config.ts", line: 3, kind: "GitHub token", preview: `ghp_…${GITHUB.slice(-4)}` },
    ]);
    expect(kinds("pay.py", `stripe.api_key = "${STRIPE}"`)).toEqual(["Stripe live key"]);
    for (const kind of ["agent", "scim"]) expect(kinds("ci.env.md", `token cc${kind}_${"Qz7-_kT9rQ"}${"b".repeat(12)}${"X4mZp8LwN2sYv6HcJ1fGd"}`)).toEqual(["CodeChatter token"]);
    expect(kinds("index.html", `<script src="https://maps.googleapis.com/maps/api/js?key=${GOOGLE}"></script>`)).toEqual(["Google API key"]);
    expect(kinds("notify.js", `fetch("https://hooks.slack.com/services/T0ABCDEF1/B0ABCDEF2/${"kT9rQ2vX7mZp4LwN8sYb"}")`)).toEqual(["Slack webhook"]);
  });

  it("finds a private key, showing its header", () => {
    const found = one("deploy/id_rsa", "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----\n");
    expect(found).toEqual([{ path: "deploy/id_rsa", line: 1, kind: "Private key", preview: "-----BEGIN OPENSSH PRIVATE KEY-----" }]);
    expect(kinds("README.md", "Public keys start with -----BEGIN PUBLIC KEY-----.")).toEqual([]);
  });

  it("finds an AWS secret key by its name, and one token once even where two rules match", () => {
    expect(kinds("credentials", `[default]\naws_secret_access_key = ${AWS_SECRET}\n`)).toEqual(["AWS secret access key"]);
    // GITHUB_TOKEN=ghp_... is a GitHub token, not also an .env secret.
    expect(kinds(".env", `GITHUB_TOKEN=${GITHUB}\n`)).toEqual(["GitHub token"]);
    // The same key twice in a file counts once.
    expect(kinds("a.ts", `"${AWS_ID}" + "${AWS_ID}"`)).toEqual(["AWS access key ID"]);
  });

  it("finds made-up values in .env files, not placeholders or other settings", () => {
    const env = [
      "APP_NAME=Laravel",
      "APP_KEY=base64:jVWX4qdo9Ge1AQdRoWbK6bauN2BEMibe67KI212lZjQ=",
      "DB_PASSWORD=Zq8!vR2#mK9pL4",
      "JWT_SECRET=changeme",
      "API_TOKEN=${API_TOKEN}",
      "SMTP_PASSWORD=",
      "export SESSION_SECRET='h7Gk2pQ9zX4mW8vN3bR6'",
    ].join("\n");
    expect(one(".env", env).map((f) => [f.line, f.kind])).toEqual([
      [3, "Secret in an .env file"],
      [7, "Secret in an .env file"],
    ]);
    expect(kinds(".env.production", "DB_PASSWORD=Zq8!vR2#mK9pL4")).toEqual(["Secret in an .env file"]);
    // The same line outside an .env file isn't a quoted assignment, so it's left alone.
    expect(kinds("notes.txt", "DB_PASSWORD=Zq8!vR2#mK9pL4")).toEqual([]);
  });

  it("finds hard-coded secrets in code, not words, placeholders or reads from the environment", () => {
    expect(kinds("app.py", `client_secret = "q8Zt3Lw9Vx2Np7Rk4Bm6"`)).toEqual(["Hard-coded secret"]);
    expect(kinds("config.json", `{ "apiKey": "Xk29fLq8Zt3Lw9Vx2Np7" }`)).toEqual(["Hard-coded secret"]);
    expect(kinds("main.go", "password := `Pq7!xZ2mL9vR4kW8`")).toEqual(["Hard-coded secret"]);
    expect(kinds("app.py", `password = "correcthorsebattery"`)).toEqual([]);
    expect(kinds("app.py", `api_key = "your-api-key-here"`)).toEqual([]);
    expect(kinds("app.ts", "const secret = process.env.SESSION_SECRET;")).toEqual([]);
    expect(kinds("form.tsx", `<input type="password" name="password" placeholder="Password" />`)).toEqual([]);
    expect(kinds("app.ts", `const apiKey = "\${process.env.KEY}";`)).toEqual([]);
    // Names, words and word-like test values.
    expect(kinds("ai.ts", `const keyName = useOpenAi ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY";`)).toEqual([]);
    expect(kinds("settings.py", `SECRET_KEY = "development-only-not-secret"`)).toEqual([]);
    expect(kinds("seed.ts", `const PASSWORD = "codechatter123";`)).toEqual([]);
    expect(kinds("run.sh", `MYSQL_PWD="$CC_PASSWORD" mysql`)).toEqual([]);
  });

  it("lets documentation and test values in a real token's shape through", () => {
    expect(kinds("README.md", `aws_access_key_id = ${["AKIA", "IOSFODNN7EXAMPLE"].join("")}`)).toEqual([]);
    expect(kinds("token.test.ts", `const token = "${["ghp_", "abcdefghijklmnopqrstuvwxyz0123456789"].join("")}";`)).toEqual([]);
  });

  it("finds a password in a database URL, unless the database is local", () => {
    expect(kinds("db.ts", `connect("postgres://app:Zq8vR2mK9pL4xT7w@db.example.com:5432/app")`)).toEqual(["Password in a database URL"]);
    expect(kinds("db.ts", `connect("mongodb+srv://app:Zq8vR2mK9pL4xT7w@cluster0.ab1cd.mongodb.net/app")`)).toEqual(["Password in a database URL"]);
    expect(kinds("compose.yaml", "DATABASE_URL: postgres://postgres:Zq8vR2mK9pL4xT7w@db:5432/app")).toEqual([]);
    expect(kinds("db.ts", `connect("postgres://app:Zq8vR2mK9pL4xT7w@localhost:5432/app")`)).toEqual([]);
    expect(kinds("db.ts", `connect("postgres://app:password@db.example.com/app")`)).toEqual([]);
  });

  it("skips lines marked as allowed, binary files and deletions", () => {
    expect(kinds("test.ts", `const fake = "${AWS_ID}"; // gitleaks:allow`)).toEqual([]);
    expect(kinds("test.py", `KEY = "${AWS_ID}"  # pragma: allowlist secret`)).toEqual([]);
    expect(kinds("image.bin", `\0\0${AWS_ID}`)).toEqual([]);
    expect(scanSecrets([{ path: "gone.ts", content: null }])).toEqual([]);
  });

  it("keeps the files' order and stops at the cap", () => {
    const files = [
      { path: "b.ts", content: `x = "${GITHUB}"` },
      { path: "a.ts", content: `\n\ny = "${AWS_ID}"` },
    ];
    expect(scanSecrets(files).map((f) => `${f.path}:${f.line}`)).toEqual(["b.ts:1", "a.ts:3"]);
    const many = Array.from({ length: 80 }, (_, i) => ({ path: `k${i}.ts`, content: `"AKIA${String(i).padStart(16, "Q")}"` }));
    expect(scanSecrets(many)).toHaveLength(MAX_FINDINGS);
  });
});

describe("maskSecret", () => {
  it("shows a secret's ends only, less of a short one", () => {
    expect(maskSecret(AWS_ID)).toBe("AKIA…R3TB");
    expect(maskSecret("Zq8!vR2#mK9pL4")).toBe("Zq8…L4");
    expect(maskSecret("abcdefgh")).toBe("a…");
  });
});

const ENV = [
  "# The app",
  "PORT=3000",
  "NODE_ENV=production",
  "PUBLIC_URL=https://shop.example.com",
  "",
  'STRIPE_KEY="' + STRIPE + '" # live',
  "DB_PASSWORD=dragonfly",
  "DATABASE_URL=postgres://shop:p%40ssW0rd!x@db.example.com:5432/shop",
  "ADMIN_USER=asha",
  "# OLD_TOKEN=q8Zt3Lw9Vx2Np7",
  "HOOK=https://hooks.example.com/in/q9Zt3Lw9Vx2Np7Rk4Bm6",
  "GREETING='Hello there'",
  'MULTI="first line 0123456789 abcdef',
  'second line 9876543210 fedcba"',
  "JWT_SECRET=${OTHER}",
].join("\n");
const known = knownSecrets([{ path: ".env", text: ENV }]);
const hide = (text: string, options: { path?: string; known?: KnownSecrets } = { known }) => swapSecrets(text, secretPlaces(text, options), () => "[x]");

describe("a settings file", () => {
  it("is known by its name", () => {
    for (const path of [".env", "api/.env.local", ".envrc", ".dev.vars", "certs/server.key", "home/id_rsa", ".streamlit/secrets.toml"]) expect(isPrivateFile(path), path).toBe(true);
    for (const path of [".env.example", "env.ts", "src/keyboard.ts", "secrets.ts", ".environment.md"]) expect(isPrivateFile(path), path).toBe(false);
  });

  it("is read as its settings: quotes, comments, several lines, what's commented out", () => {
    const settings = Object.fromEntries(readSettings(ENV).map(({ name, value }) => [name, value]));
    expect(settings.PORT).toBe("3000");
    expect(settings.STRIPE_KEY).toBe(STRIPE);
    expect(settings.OLD_TOKEN).toBe("q8Zt3Lw9Vx2Np7");
    expect(settings.MULTI).toBe("first line 0123456789 abcdef\nsecond line 9876543210 fedcba");
    for (const { value, start, end } of readSettings(ENV)) expect(ENV.slice(start, end)).toBe(value);
    expect(readSettings("NAME=O'Brien\nB=2\nC='open\nD=4").map(({ value }) => value)).toEqual(["O'Brien", "2", "open", "4"]);
    expect(readSettings("machine api.example.com login me password hunter2")).toMatchObject([{ name: null }]);
  });

  it("keeps its names and what can't be a secret, and hides every other value", () => {
    const seen = hide(ENV, { path: ".env" });
    expect(seen).toContain("PORT=3000");
    expect(seen).toContain("NODE_ENV=production");
    expect(seen).toContain("PUBLIC_URL=https://shop.example.com");
    expect(seen).toContain("JWT_SECRET=${OTHER}");
    expect(seen).toContain('STRIPE_KEY="[x]" # live');
    expect(seen).toContain("ADMIN_USER=[x]");
    expect(seen).toContain("HOOK=[x]");
    for (const secret of [STRIPE, "dragonfly", "ssW0rd", "asha", "q8Zt3", "q9Zt3", "Hello", "first line", "second line"]) expect(seen, secret).not.toContain(secret);
    expect(hide("whatever it says", { path: "certs/server.key" })).toBe("[x]");
    expect(hide("PASSWORD_PIN=1234", { path: ".env" })).toBe("PASSWORD_PIN=[x]");
  });
});

describe("a room's own secrets", () => {
  it("are found wherever they turn up", () => {
    expect(hide("connecting with dragonfly…")).toBe("connecting with [x]…");
    expect(hide('{"token": "q8Zt3Lw9Vx2Np7"}')).not.toContain("q8Zt3");
    expect(hide("hook q9Zt3Lw9Vx2Np7Rk4Bm6 called")).toBe("hook [x] called");
    expect(hide("password is p%40ssW0rd!x here")).toBe("password is [x] here");
  });

  it("are found in the forms they're often printed in", () => {
    const secrets = knownSecrets([{ path: ".env", text: "API_SECRET=a b/c+d=e9f8\n" }]);
    expect(hide("?key=a%20b%2Fc%2Bd%3De9f8", { known: secrets })).toBe("?key=[x]");
    expect(hide(`Authorization: ${Buffer.from("a b/c+d=e9f8").toString("base64")}`, { known: secrets })).not.toContain("YSBiL2");
  });

  it("are found cut in half by the edge of a text", () => {
    expect(hide(`${STRIPE.slice(10)} was refused`)).toBe("[x] was refused");
    expect(hide(`it said ${STRIPE.slice(0, 16)}`)).toBe("it said [x]");
  });

  it("don't spoil what has nothing to do with them", () => {
    expect(hide("dragonflys and asha and the port 3000 in production")).toBe("dragonflys and asha and the port 3000 in production");
    expect(hide("ADMIN_USER=asha")).toBe("ADMIN_USER=[x]");
    expect(hide('"ADMIN_USER": "asha"')).toBe('"ADMIN_USER": "[x]"');
    const defaults = knownSecrets([{ path: ".env", text: "POSTGRES_PASSWORD=postgres\nREDIS_TOKEN=abc\nAPP_NAME=shop\n" }]);
    expect(defaults.values.size).toBe(0);
    expect(hide("image: postgres:17, abc, shop", { known: defaults })).toBe("image: postgres:17, abc, shop");
  });
});

describe("what an AI is sent", () => {
  it("has no keys, headers or passwords in it", () => {
    for (const [text, secret] of [
      ["curl -H 'Authorization: Bearer q8Zt3Lw9Vx2Np7Rk4Bm6'", "q8Zt3"],
      ["mysql --password=hunter22", "hunter22"],
      ["DB_PASSWORD=hunter22 node app.js", "hunter22"],
      ["is KEY=Kx7-my5mnxv2-q9Zt right?", "my5mnxv2"],
      ['const password = "dragonfly";', "dragonfly"],
      ["redis://:hunter22@cache:6379", "hunter22"],
      ["postgres://app:shopdb@shopdb:5432/shopdb", ":shopdb@"],
      ["-----BEGIN PRIVATE KEY-----\\nMIIabc\\n-----END PRIVATE KEY-----", "MIIabc"],
    ] as const) expect(hide(text, {}), text).not.toContain(secret);
    expect(hide("password: hunter22", { path: "config.yaml" })).toBe("password: [x]");
  });

  it("is otherwise the code as it is", () => {
    for (const fine of [
      "const { password, token } = await req.json();",
      "MAX_TOKENS=100000",
      'passwordLabel: "Password"',
      'apiKeyHeader = "x-api-key"',
      'password: "Password"',
      "password: z.string().min(8),",
      'secretName: "db-credentials"',
      'const url = "https://example.com/a?b=c";',
      "API_KEY=$API_KEY npm start",
      "PRIMARY_KEY=customer_identifier",
      "AUTH_URL=https://login.example.com/oauth2/v1",
      "Bearer authentication-is-used",
      "secret: process.env.SESSION_SECRET,",
    ]) expect(hide(fine, { path: "app.ts" })).toBe(fine);
  });

  it("never hides a mark a second time", () => {
    const marked = "DB_PASSWORD=HIDDEN_SECRET_0A1B2C3D";
    expect(secretPlaces(marked, { path: ".env", known })).toEqual([]);
    expect(scanSecrets([{ path: "a.ts", content: 'const password = "HIDDEN_SECRET_0A1B2C3D"' }])).toEqual([]);
  });

  it("is looked through quickly, whatever it is", () => {
    for (const text of ["a".repeat(400_000), "a.".repeat(200_000), "-eyJaaaaaaaaaa".repeat(20_000), "A ".repeat(200_000), "password ".repeat(40_000), "a://".repeat(80_000), "-----BEGIN ".repeat(30_000), "KEY=".repeat(80_000), "KEY".repeat(130_000), "PASSWD".repeat(70_000), `password="${"<".repeat(400_000)}"`]) {
      const started = process.threadCpuUsage().user;
      secretPlaces(text, { path: "a.yaml", known });
      placeSecrets([{ path: ".env", content: text }]);
      expect((process.threadCpuUsage().user - started) / 1000, text.slice(0, 20)).toBeLessThan(1500);
    }
  });

  it("is looked through quickly, whatever the room's own .env has in it", () => {
    const started = process.threadCpuUsage().user;
    const settings = knownSecrets([{ path: ".env", text: `KEY=${"a".repeat(200_000)}\nNOTE=b${" #".repeat(200_000)}\rx\n${Array.from({ length: 1_300 }, (_, i) => `TOKEN_${i}=s3cr3t-${i}-abcdefXYZ`).join("\n")}` }]);
    expect(settings.values.size).toBeGreaterThan(2_000);
    for (let i = 0; i < 2_000; i += 1) secretPlaces("a short text of someone's", { known: settings });
    // Two seconds here, and over a minute before each was gone through once.
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(10_000);
  }, 60_000);

  it("stops at the time it was given, rather than say that a text is clean", () => {
    const long = knownSecrets([{ path: ".env", text: `KEY=${"a".repeat(200_000)}` }]);
    const started = process.threadCpuUsage().user;
    expect(() => secretPlaces(`${"a".repeat(400_000)}b`, { known: long, until: performance.now() + 100 })).toThrow(TooMuchToLookThrough);
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(1_000);
    expect(secretPlaces("password", { known: long, until: performance.now() + 100 })).toEqual([]);
  });
});

describe("a warning to people", () => {
  const known = knownSecrets([{ path: ".env", text: `STRIPE_KEY=${STRIPE}\nADMIN_PASSWORD=dragonfly\nDATABASE_URL=postgres://postgres:postgres@db/app\nREPORTS_URL=postgres://rep:dragonfly9@db/app\nPORT=3000\n` }]);
  const inCode = (text: string, path = "app.ts") => secretsInCode(path, text, known).map(({ kind, from }) => [kind, from]);

  it("finds a key by its shape, and says when it's the room's own", () => {
    expect(inCode(`const token = "${GITHUB}";`)).toEqual([["GitHub token", null]]);
    expect(inCode(`charge("${STRIPE}")`)).toEqual([["Stripe live key", "STRIPE_KEY"]]);
    expect(inCode(`STRIPE_KEY=${STRIPE}`, ".env")).toEqual([]);
  });

  it("takes an ordinary word for a password only when it's a whole string", () => {
    expect(inCode(`login("admin", "dragonfly")`)).toEqual([["Hard-coded secret", "ADMIN_PASSWORD"]]);
    expect(inCode("// a dragonfly lands\nclass Dragonfly { dragonfly = 1 }")).toEqual([]);
    expect(inCode(`login("admin", "dragonfly") // gitleaks:allow`)).toEqual([]);
  });

  it("leaves an address with everyone's password alone", () => {
    expect(inCode(`connect("postgres://postgres:postgres@db/app")`)).toEqual([]);
    expect(inCode(`connect("postgres://rep:dragonfly9@db/app")`)).toEqual([["Hard-coded secret", "REPORTS_URL"]]);
  });

  it("asks about a message with a key in it, not about the word password", () => {
    const what = (text: string) => secretsToPeople(text, known).map((place) => place.what);
    expect(what(`use ${GITHUB} for now`)).toEqual(["GitHub token"]);
    expect(what("the admin one is dragonfly")).toEqual(["ADMIN_PASSWORD"]);
    expect(what(`API_KEY=${["q7Zp2Lx9", "Vn4Rt8Kd"].join("")}`)).toEqual(["Password or key"]);
    expect(what("password: you set it in settings, API_KEY=changeme, basic authentication works, PORT is 3000")).toEqual([]);
  });
});
