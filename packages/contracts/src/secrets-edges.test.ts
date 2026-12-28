/** The secret finder where one thing turns into another: the lengths, the edges of a text, the order things come in. Written from what mutation testing found nobody would notice breaking. */
import { describe, expect, it } from "vitest";

import { AGENT_LIMITS, agentMay, ChangeFiles, CreateAgentToken, ReadFiles, RoomPath } from "./agent-access.js";
import { isTellingSecret, knownSecrets, MAX_FINDINGS, placeSecrets, readSettings, redactSecrets, REMOVED_SECRET, secretPlaces, secretsInCode, secretsToPeople, swapSecrets } from "./secrets.js";

// Made up, and in parts, so this file isn't one itself.
const GITHUB = (n = "") => ["ghp_", `R8kd2LmQ9xZp4TnW7vYb3HcJ6fGd1EaU5${n.padStart(3, "z")}`].join("");
const env = (text: string, path = ".env") => knownSecrets([{ path, text }]);
const hide = (text: string, known: ReturnType<typeof env>) => swapSecrets(text, secretPlaces(text, { known }), (_, what) => `[${what}]`);

describe("a settings file, read", () => {
  it("says where each value is, however it's written", () => {
    const text = ["export A=one two # said", "B: yaml style", "  C = 'single # not a comment'", 'D="with \\" a quote"', "E=`tick`", "F=", "G=x#y", "#H=commented", "# I = prose, not a setting", "[default]", "[section] and more", "J=last"].join("\n");
    expect(readSettings(text).map(({ name, value }) => [name, value])).toEqual([
      ["A", "one two"],
      ["B", "yaml style"],
      ["C", "single # not a comment"],
      ["D", 'with \\" a quote'],
      ["E", "tick"],
      ["G", "x#y"],
      ["H", "commented"],
      [null, "[section] and more"],
      ["J", "last"],
    ]);
    for (const { value, start, end } of readSettings(text)) expect(text.slice(start, end)).toBe(value);
  });

  it("finds a line that isn't a setting where it is, spaces before it or not", () => {
    const text = "\n   machine host password hunter2  \nA=1";
    const [line] = readSettings(text);
    expect(line).toMatchObject({ name: null, value: "machine host password hunter2", start: 4 });
    expect(text.slice(line!.start, line!.end)).toBe(line!.value);
  });

  it("goes on after a value over several lines, and ends with one nobody closed", () => {
    expect(readSettings('A="1\n2" trailing\nB=3').map(({ value }) => value)).toEqual(["1\n2", "3"]);
    expect(readSettings('A="1').map(({ value, start, end }) => [value, start, end])).toEqual([["1", 3, 4]]);
  });
});

describe("what's known from a room's files", () => {
  it("is every line of a key, not its header, and the whole of the file it's in", () => {
    const key = ["-----BEGIN PRIVATE KEY-----", "MIIEvQIBADANBgkqhkiG9w0B", "short7!", "8letters", "-----END PRIVATE KEY-----"].join("\n");
    const known = env(key, "certs/server.key");
    expect([...known.values.keys()]).toEqual(expect.arrayContaining(["MIIEvQIBADANBgkqhkiG9w0B", "8letters"]));
    expect([...known.values.keys()].some((each) => each.includes("-----") || each === "short7!")).toBe(false);
    expect(known.values.get("8letters")).toBe("server.key");
    expect(secretPlaces(key, { path: "certs/server.key" })).toMatchObject([{ start: 0, end: key.length, what: "server.key" }]);
  });

  it("is what else the room keeps by name, but not what can't be a secret", () => {
    const known = knownSecrets([], [{ name: "Shop's database", value: "tr0ub4dor&3" }, { name: "PORT", value: "3000" }, { name: "MODE", value: "production" }, { name: "SITE", value: "https://shop.example.com/a" }]);
    expect(known.values.get("tr0ub4dor&3")).toBe("Shop's database");
    expect(new Set(known.values.values())).toEqual(new Set(["Shop's database"]));
  });

  it("is a line without a name too, called by its file", () => {
    expect(hide("it said machine-pw-91 to me", env("machine-pw-91", "home/.netrc"))).toBe("it said [.netrc] to me");
  });

  it("starts at six characters, and shorter ones are hidden only after their name", () => {
    expect(hide("say ab12cd now", env("APP_TOKEN=ab12cd"))).toBe("say [APP_TOKEN] now");
    const short = env("APP_TOKEN=ab12c");
    expect(hide("say ab12c now", short)).toBe("say ab12c now");
    expect(hide("APP_TOKEN: ab12c", short)).toBe("APP_TOKEN: [APP_TOKEN]");
    expect(hide("OTHER_TOKEN is ab12c", short)).toBe("OTHER_TOKEN is ab12c");
  });

  it("is known as JSON and as base64 writes it", () => {
    const value = 'q"8Zt3\\Lw';
    const known = knownSecrets([], [{ name: "K", value }]);
    expect(hide(JSON.stringify({ a: value }), known)).toBe('{"a":"[K]"}');
    expect(hide(`x ${btoa(value).replace(/=+$/, "")} y`, known)).toBe("x [K] y");
    // Seven characters in base64 are ten: too few to look for by themselves.
    expect([...knownSecrets([], [{ name: "K", value: "q8Zt3Lw" }]).values.keys()]).toEqual(["q8Zt3Lw"]);
    expect([...knownSecrets([], [{ name: "K", value: "q8Zt3Lw9" }]).values.keys()]).toEqual(["q8Zt3Lw9", btoa("q8Zt3Lw9").replace(/=+$/, "")]);
  });

  it("is an address's password, and what's made up in its path, on their own", () => {
    const known = env("HOOK=https://hooks.example.com/services/in/q9Zt3Lw9Vx2Np7Rk4Bm6?team=design\nDB=mysql://shop:k7:Rw2pLx@db/shop");
    expect(hide("got q9Zt3Lw9Vx2Np7Rk4Bm6 back", known)).toBe("got [HOOK] back");
    expect(hide("password k7:Rw2pLx refused", known)).toBe("password [DB] refused");
    for (const plain of ["services", "design", "shop"]) expect(known.values.has(plain), plain).toBe(false);
    // Without a password or anything made up in it, an address is only an address.
    expect(env("SITE=https://shop.example.com/products/list-of-all-the-things").values.size).toBe(0);
  });

  it("is any long line of a value over several", () => {
    const known = env('CERT="first piece q8Zt3Lw9Vx2Np7Rk\nshort one\nthird piece m4Bk7Yh2Wd9Sf3Gj"');
    expect(hide("log: third piece m4Bk7Yh2Wd9Sf3Gj.", known)).toBe("log: [CERT].");
    expect(hide("a short one", known)).toBe("a short one");
  });

  it("leaves out what's another setting's name, a small number and this machine", () => {
    const known = env(["A_TOKEN=$OTHER", "B_TOKEN=${OTHER}", "LEVEL=12.5", "HOST=127.0.0.1", "ANY=0.0.0.0", "DEBUG=off"].join("\n"));
    expect(known.values.size + known.named.size).toBe(0);
    // The same number is one when its name says so.
    expect(hide("LOGIN_PIN=4711", env("LOGIN_PIN=4711"))).toBe("LOGIN_PIN=[LOGIN_PIN]");
    expect(hide("order 4711 came", env("LOGIN_PIN=4711"))).toBe("order 4711 came");
  });

  it("takes a value under an ordinary name for a secret only if it looks made up", () => {
    const names = (text: string) => env(text).values.size > 0;
    expect(names("REGION=q8Zt3Lw9Vx2N")).toBe(true);
    expect(names("REGION=q8Zt3Lw9Vx2")).toBe(false);
    expect(names("REGION=qkZtmLwpVxsN")).toBe(false);
    expect(names("MAIL=q8Zt3Lw9Vx2N@example.com")).toBe(false);
    expect(names("FOLDER=/srv/q8Zt3Lw9Vx2N")).toBe(false);
    expect(names("TITLE=q8Zt3 Lw9Vx2N7")).toBe(false);
  });
});

describe("a known secret in a text", () => {
  const known = env("API_TOKEN=q8Zt3Lw9Vx2Np7");

  it("is hidden each time, also right at the ends", () => {
    expect(hide("q8Zt3Lw9Vx2Np7,q8Zt3Lw9Vx2Np7", known)).toBe("[API_TOKEN],[API_TOKEN]");
  });

  it("isn't found inside a longer word when it's short, and is when it's long", () => {
    expect(hide("Aq8Zt3Lw9Vx2Np7 q8Zt3Lw9Vx2Np7_", known)).toBe("Aq8Zt3Lw9Vx2Np7 q8Zt3Lw9Vx2Np7_");
    expect(hide("Aq8Zt3Lw9Vx2Np7Rk", env("API_TOKEN=q8Zt3Lw9Vx2Np7Rk"))).toBe("A[API_TOKEN]");
  });

  it("is hidden when the edge of the text cuts it, down to eight characters", () => {
    expect(hide("w9Vx2Np7 it ended", known)).toBe("[API_TOKEN] it ended");
    expect(hide("9Vx2Np7 it ended", known)).toBe("9Vx2Np7 it ended");
    expect(hide("it began q8Zt3Lw9", known)).toBe("it began [API_TOKEN]");
    expect(hide("it began q8Zt3Lw", known)).toBe("it began q8Zt3Lw");
    // A piece that's only letters is a word until it's twelve long.
    const words = env("PASSPHRASE=correcthorsebattery");
    expect(hide("eats correcthors", words)).toBe("eats correcthors");
    expect(hide("eats correcthorse", words)).toBe("eats [PASSPHRASE]");
    // And one that goes on as another word isn't a piece.
    expect(hide("w9Vx2Np7Z it ended", known)).toBe("w9Vx2Np7Z it ended");
  });

  it("is one place where two meet, as long as both", () => {
    const both = knownSecrets([], [{ name: "ONE", value: "aa11bb22cc33dd44ee" }, { name: "TWO", value: "33dd44ee55ff66gg77" }]);
    const text = "x aa11bb22cc33dd44ee55ff66gg77 y";
    expect(secretPlaces(text, { known: both })).toEqual([{ start: 2, end: 30, what: "ONE" }]);
    // Side by side, they stay two.
    expect(secretPlaces("aa11bb22cc33dd44ee33dd44ee55ff66gg77", { known: both })).toHaveLength(2);
  });

  it("comes in the text's order, whatever the order they're known in", () => {
    const two = knownSecrets([], [{ name: "ONE", value: "aa11bb22cc33dd44ee" }, { name: "TWO", value: "33dd44ee55ff66gg77" }]);
    expect(hide("33dd44ee55ff66gg77 then aa11bb22cc33dd44ee", two)).toBe("[TWO] then [ONE]");
  });
});

describe("what looks made up", () => {
  it("is long enough, mixed enough and without spaces", () => {
    expect(isTellingSecret("q8Zt3Lw9Vx2N")).toBe(true);
    expect(isTellingSecret("q8Zt3Lw9Vx2")).toBe(false);
    expect(isTellingSecret("q8Zt3 Lw9Vx2N")).toBe(false);
    expect(isTellingSecret("qkztmlwpvxsn")).toBe(false); // one kind of character
    expect(isTellingSecret("QKZTMLWPVXSN")).toBe(false);
    expect(isTellingSecret("829304716502")).toBe(false);
    expect(isTellingSecret("a1a1a1a1a1a1")).toBe(false); // the same two again and again
  });

  it("asks more of a longer one", () => {
    const eleven = "a1b2c3d4e5f"; // 11 different characters
    const long = "a1b2c3d4a1b2c3d4a1b2"; // 20, of 8 different ones: just under 3 bits each
    const nearly = "a1b2c3d4e5a1b2c3d4e5"; // 20, of 10: 3.3 bits
    expect(isTellingSecret(`${eleven}g`)).toBe(true);
    expect(isTellingSecret(nearly.slice(0, 19))).toBe(true);
    expect(isTellingSecret(nearly)).toBe(false);
    expect(isTellingSecret(long)).toBe(false);
  });
});

describe("the scan of files", () => {
  it("gives them in the file's order, whichever rule found them, up to the most", () => {
    const password = 'const apiKey = "kT9rQ2vX7mZp4LwN";';
    expect(placeSecrets([{ path: "a.ts", content: `${password}\n${GITHUB()}` }]).map(({ line }) => line)).toEqual([1, 2]);
    const many = (count: number) => placeSecrets([{ path: "a.ts", content: Array.from({ length: count }, (_, n) => GITHUB(String(n))).join("\n") }]);
    expect(many(MAX_FINDINGS)).toHaveLength(MAX_FINDINGS);
    expect(many(MAX_FINDINGS + 5)).toHaveLength(MAX_FINDINGS);
    expect(many(3).map(({ line, start }) => [line, start])).toEqual([[1, 0], [2, 41], [3, 82]]);
  });

  it("lets a line through that says so, and only that line", () => {
    const lines = (...all: string[]) => placeSecrets([{ path: "a.ts", content: all.join("\n") }]).map(({ line }) => line);
    expect(lines(`${GITHUB("1")} // gitleaks:allow`, GITHUB("2"))).toEqual([2]);
    expect(lines(GITHUB("1"), `${GITHUB("2")} // gitleaks:allow`)).toEqual([1]);
    expect(lines(GITHUB("1"), "// gitleaks:allow")).toEqual([1]);
  });
});

describe("a key written in code", () => {
  const known = env("API_TOKEN=q8Zt3Lw9Vx2Np7\nDB_PASSWORD=dragonfly\nMONGO=mongodb://root:hunter42x@db/shop\nLOCAL=mongodb://root:password@db/shop");
  const found = (text: string, path = "src/app.ts") => secretsInCode(path, text, known).map(({ from, kind }) => [from, kind]);

  it("is found by the room's own value, and by its shape, in order, and each once", () => {
    const text = `const a = "${GITHUB()}";\nuse("q8Zt3Lw9Vx2Np7");`;
    expect(secretsInCode("src/app.ts", text, known).map(({ from, start, end }) => [from, text.slice(start, end)])).toEqual([[null, GITHUB()], ["API_TOKEN", "q8Zt3Lw9Vx2Np7"]]);
    expect(found('const apiKey = "q8Zt3Lw9Vx2Np7"')).toEqual([["API_TOKEN", "Hard-coded secret"]]);
    expect(found('use("q8Zt3Lw9Vx2Np7"); // gitleaks:allow')).toEqual([]);
    expect(found('// gitleaks:allow\nuse("q8Zt3Lw9Vx2Np7");\n// gitleaks:allow')).toHaveLength(1);
    expect(secretsInCode(".env", "API_TOKEN=q8Zt3Lw9Vx2Np7", known)).toEqual([]);
    expect(secretsInCode("src/app.ts", 'const a = "b";')).toEqual([]);
  });

  it("is a word or an address only when it's the whole of a string", () => {
    expect(found('login("dragonfly")')).toEqual([["DB_PASSWORD", "Hard-coded secret"]]);
    expect(found("a dragonfly landed")).toEqual([]);
    expect(found('say("dragonfly wings")')).toEqual([]);
    expect(found("connect('mongodb://root:hunter42x@db/shop')").map(([from]) => from)).toContain("MONGO");
    // Everyone's password isn't worth a warning.
    expect(found("connect('mongodb://root:password@db/shop')").filter(([from]) => from === "LOCAL")).toEqual([]);
  });
});

describe("a warning before a message is sent", () => {
  const known = env("API_TOKEN=q8Zt3Lw9Vx2Np7\nDB_PASSWORD=dragonfly");
  it("is about keys, and passwords that look made up, not about words after password:", () => {
    expect(secretsToPeople(GITHUB(), known)).toHaveLength(1);
    expect(secretsToPeople("the password is dragonfly", known)).toHaveLength(1);
    expect(secretsToPeople('password: "sunflower"', known)).toHaveLength(0);
    expect(secretsToPeople('password: "x9Kd4Lm7Qp2Z"', known)).toHaveLength(1);
    expect(secretsToPeople("nothing at all", known)).toHaveLength(0);
  });

  it("takes them out where they needn't come back", () => {
    expect(redactSecrets(`a ${GITHUB()} b`)).toBe(`a ${REMOVED_SECRET} b`);
    expect(redactSecrets("")).toBe("");
  });
});

describe("what an agent's token may say", () => {
  const token = (more: object = {}) => CreateAgentToken.safeParse({ name: "Nod", ...more });

  it("is what's asked for, or the least", () => {
    expect(token().data).toEqual({ name: "Nod", access: "read", rooms: null, days: 90 });
    expect(token({ rooms: ["TEAM22"], access: "run", days: 7 }).data).toMatchObject({ rooms: ["TEAM22"], access: "run", days: 7 });
    for (const wrong of [{ name: "" }, { name: "   " }, { name: "a".repeat(AGENT_LIMITS.nameChars + 1) }, { name: "a\nb" }, { name: "a\u202eb" }, { rooms: [] }, { rooms: ["team22"] }, { rooms: ["TEAM222"] }, { rooms: ["XTEAM22"] }, { days: 1 }, { days: 1000 }, { access: "admin" }])
      expect(token(wrong).success, JSON.stringify(wrong)).toBe(false);
  });

  it("lets it do that and what's less, never more", () => {
    expect([agentMay("read", "read"), agentMay("edit", "read"), agentMay("run", "edit")]).toEqual([true, true, true]);
    expect([agentMay("read", "edit"), agentMay("edit", "run"), agentMay("read", "run")]).toEqual([false, false, false]);
  });
});

describe("files an agent asks for", () => {
  it("have paths in the room, however they start and end", () => {
    for (const [given, meant] of [["a.ts", "a.ts"], ["./a.ts", "a.ts"], ["/src/a.ts", "src/a.ts"], ["src//", "src"], [".env", ".env"], ["..a/b..", "..a/b.."], ["a b/é.ts", "a b/é.ts"]] as const) expect(RoomPath.parse(given), given).toBe(meant);
    for (const wrong of ["", "/", ".", "..", "../a", "a/../b", "a/./b", "a//b", "a\\b", "a\nb", "a\0b", "a".repeat(501)]) expect(RoomPath.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
  });

  it("are at least one, and a change names each once", () => {
    expect(ReadFiles.safeParse({ paths: [] }).success).toBe(false);
    expect(ReadFiles.safeParse({ paths: Array.from({ length: AGENT_LIMITS.filesAtOnce + 1 }, (_, n) => `f${n}`) }).success).toBe(false);
    expect(ChangeFiles.parse({ remove: [{ path: "a" }] })).toEqual({ write: [], remove: [{ path: "a" }] });
    const why = (input: unknown) => ChangeFiles.safeParse(input).error?.issues.map(({ message }) => message);
    expect(why({})).toEqual(["Say what to change."]);
    expect(why({ write: [{ path: "a", content: "" }], remove: [{ path: "./a" }] })).toEqual(["The same file is there twice."]);
    expect(why({ write: [{ path: "a", content: "", was: "x" }] })).toEqual(["isn't a file's version"]);
    expect(ChangeFiles.safeParse({ write: [{ path: "a", content: "", was: null }] }).success).toBe(true);
    expect(ChangeFiles.safeParse({ write: [{ path: "a", content: "", was: "0".repeat(64) }] }).success).toBe(true);
    expect(ChangeFiles.safeParse({ write: [{ path: "a", content: "x".repeat(AGENT_LIMITS.writeChars + 1) }] }).success).toBe(false);
  });
});
