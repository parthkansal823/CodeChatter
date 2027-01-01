import { describe, expect, it } from "vitest";

import { CELL_CHARS, isCutCell } from "@codechatter/contracts";

import { capped, loadCommand, MAX_ROWS, mongoError, mongoEval, parseMongo, parseMysqlXml, parsePsql, parseQueryOutput, parseValkey, queryCommand, redisRows, sniff, tablesFrom } from "./database-queries.js";

// Outputs captured from the real clients (postgres:18-alpine, mysql:8.4, mongo:8.0, valkey:9-alpine).
const US = "\x1f";
const RS = "\x1e";

describe("parsePsql", () => {
  it("reads a table, keeping a value with a newline whole", () => {
    expect(parsePsql(`id${US}name${RS}2${US}line\nbreak${RS}1${US}\x1a${RS}(2 rows)\n`)).toEqual([
      { type: "rows", columns: ["id", "name"], rows: [["2", "line\nbreak"], ["1", null]] },
    ]);
  });

  it("tells tables from statements' status, in order", () => {
    expect(parsePsql(`a${RS}1${RS}(1 row)\nCREATE TABLE\nb${RS}(0 rows)\nINSERT 0 2\n`)).toEqual([
      { type: "rows", columns: ["a"], rows: [["1"]] },
      { type: "message", text: "CREATE TABLE" },
      { type: "rows", columns: ["b"], rows: [] },
      { type: "message", text: "INSERT 0 2" },
    ]);
  });

  it("caps long results", () => {
    const rows = Array.from({ length: MAX_ROWS + 5 }, (_, i) => String(i)).join(RS);
    const [set] = parsePsql(`n${RS}${rows}${RS}(${MAX_ROWS + 5} rows)\n`);
    expect(set).toMatchObject({ type: "rows", truncated: true });
    expect(set?.type === "rows" && set.rows.length).toBe(MAX_ROWS);
  });

  it("shows the whole rows of an answer that was cut, not its raw text", () => {
    expect(parsePsql(`SET\nid${US}name${RS}1${US}Rex${RS}2${US}Mi`, true)).toEqual([
      { type: "message", text: "SET" },
      { type: "rows", columns: ["id", "name"], rows: [["1", "Rex"]], truncated: true },
    ]);
  });
});

describe("capped", () => {
  it("cuts long values, less when there are only a few rows", () => {
    const long = "x".repeat(CELL_CHARS.few + 10);
    const few = capped(["a"], [[long]]);
    const many = capped(["a"], Array.from({ length: CELL_CHARS.fewRows + 1 }, () => [long]));
    const first = (set: typeof few) => (set.type === "rows" ? set.rows[0]![0]! : "");
    expect(first(few)).toHaveLength(CELL_CHARS.few + 1);
    expect(first(many)).toHaveLength(CELL_CHARS.many + 1);
    expect(isCutCell(first(few)) && isCutCell(first(many))).toBe(true);
    expect(isCutCell("wait…")).toBe(false);
  });
});

describe("parseMysqlXml", () => {
  it("says nothing about a comment on its own, which mysql counts as a statement", () => {
    const answer = (statement: string, body: string) => ["--------------", statement, "--------------", "", body, ""].join("\n");
    const nothing = "Query OK, 0 rows affected";
    expect(parseMysqlXml([answer("-- Who has spent the most", nothing), answer("/* a\nb */", nothing), answer("# c", nothing), answer("-- why\nset @a = 1", nothing), answer("/*!40101 SET NAMES utf8 */", nothing)].join("\n"))).toEqual([
      { type: "message", text: nothing },
      { type: "message", text: nothing },
    ]);
  });

  const out = [
    "--------------",
    "select id, name from t",
    "--------------",
    "",
    '<?xml version="1.0"?>',
    "",
    '<resultset statement="select id, name from t" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
    "  <row>",
    '\t<field name="id">1</field>',
    '\t<field name="name">a\tb &lt;x&amp;y&gt;</field>',
    "  </row>",
    "",
    "  <row>",
    '\t<field name="id">2</field>',
    '\t<field name="name" xsi:nil="true" />',
    "  </row>",
    "</resultset>",
    "2 rows in set",
    "",
    "--------------",
    "update t set id = 4 where id = 2",
    "--------------",
    "",
    "Query OK, 1 row affected",
    "Rows matched: 1  Changed: 1  Warnings: 0",
    "",
    "--------------",
    "select 1 as one where false",
    "--------------",
    "",
    '<?xml version="1.0"?>',
    '<resultset statement="select 1 as one where false" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></resultset>',
    "Empty set",
    "",
    "Bye",
    "",
  ].join("\n");

  it("reads result sets (NULL included) and statements' status", () => {
    expect(parseMysqlXml(out)).toEqual([
      { type: "rows", columns: ["id", "name"], rows: [["1", "a\tb <x&y>"], ["2", null]] },
      { type: "message", text: "Query OK, 1 row affected · Rows matched: 1  Changed: 1  Warnings: 0" },
      { type: "rows", columns: [], rows: [] },
    ]);
  });
});

describe("an answer made to be slow to read", () => {
  /** Four megabytes, as much as is read of one. */
  const many = (text: string) => text.repeat((4 * 1024 * 1024) / text.length);
  const dashes = "-".repeat(14);
  const answer = (statement: string, body: string) => `${dashes}\n${statement}\n${dashes}\n${body}\n`;

  it("is read at once: every room waits for the runner", () => {
    const started = process.threadCpuUsage().user;
    expect(parseMysqlXml(answer("select 1", `<resultset>\n${many("<row>\n")}`))).toMatchObject([{ type: "rows", rows: [] }]);
    parseMysqlXml(answer("select 1", `<resultset>\n<row>\n${many('<field name="a">\n')}</row>`));
    parseMysqlXml(answer("select 1", `<resultset>\n<row>\n${many('<field name="a')}</row>`));
    parseMysqlXml(answer(`select${"\n".repeat(100_000)}1`, "ok"));
    parseMysqlXml(answer(`select ${"/* ".repeat(33_000)}1`, "ok"));
    parseMongo(many("{\n"), "", 1);
    mongoEval(`${";".repeat(100_000)}x`);
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(4_000);
  });
});

describe("parseMongo", () => {
  const answer = (json: string, printed = "") => `${printed}\x01cc-answer\n${json}\n`;

  it("shows documents as a table", () => {
    const docs = JSON.stringify([
      { _id: { $oid: "6ac8d1d02e3db9b8e7d1d198" }, name: "Ada", born: { $date: "1815-12-10T00:00:00Z" } },
      { _id: { $oid: "6ac8d1d02e3db9b8e7d1d199" }, name: "Linus", tags: ["git"] },
    ]);
    expect(parseMongo(answer(docs), "", 0)).toEqual({
      results: [
        {
          type: "rows",
          columns: ["_id", "name", "born", "tags"],
          rows: [
            ["6ac8d1d02e3db9b8e7d1d198", "Ada", "1815-12-10T00:00:00Z", null],
            ["6ac8d1d02e3db9b8e7d1d199", "Linus", null, '["git"]'],
          ],
          ids: ['{"$oid":"6ac8d1d02e3db9b8e7d1d198"}', '{"$oid":"6ac8d1d02e3db9b8e7d1d199"}'],
        },
      ],
      error: null,
    });
  });

  it("shows any other answer as JSON, and an error by its message", () => {
    expect(parseMongo(answer("2"), "", 0)).toEqual({ results: [{ type: "value", text: "2" }], error: null });
    expect(parseMongo(answer('"\\u0001cc-done"'), "", 0)).toEqual({ results: [{ type: "message", text: "Done." }], error: null });
    expect(parseMongo(JSON.stringify({ message: "db.nope.findd is not a function", name: "TypeError" }), "", 1)).toEqual({ results: [], error: "db.nope.findd is not a function" });
  });

  it("keeps what a script printed itself, and finds the error after it", () => {
    expect(parseMongo(answer("null", "hello\n"), "", 0).results).toEqual([
      { type: "value", text: "hello" },
      { type: "value", text: "null" },
    ]);
    expect(mongoError('{ "a": 1 }\n{ "b": 2 }\n{"message":"it broke\\nhere","name":"Error"}\n', "", 1)).toBe("it broke");
  });

  it("runs several statements and shows the last one's value, a cursor's documents up to the limit", () => {
    const script = mongoEval("const n = 1; db.people.find({ a: n }); // all");
    expect(script).toContain("const n = 1;\nconst __cc = (db.people.find({ a: n })\n);");
    expect(script).toContain(`__ccRows.length < ${MAX_ROWS + 1}`);
    expect(mongoEval("show collections;")).toContain("db.getCollectionNames()");
  });
});

describe("parseValkey", () => {
  it("pairs each command with its reply, errors included", () => {
    const out = ['"OK"', '"two words"', "2", `error:"ERR unknown command 'BADCMD', with args beginning with: "`, '["y","x"]', ""].join("\n");
    const query = 'SET a "two words"\nGET a\nLPUSH l x y\nBADCMD\nLRANGE l 0 -1';
    expect(parseValkey(out, query)).toEqual({
      type: "rows",
      columns: ["Command", "Reply"],
      rows: [
        ['SET a "two words"', "OK"],
        ["GET a", "two words"],
        ["LPUSH l x y", "2"],
        ["BADCMD", "(error) ERR unknown command 'BADCMD', with args beginning with: "],
        ["LRANGE l 0 -1", '["y","x"]'],
      ],
    });
  });

  it("reads hashes and sorted sets as pairs", () => {
    expect(redisRows('{"a":"1","b":"2"}', true)).toEqual([["a", "1"], ["b", "2"]]);
    expect(redisRows('["m","1.5","n","2"]', true)).toEqual([["m", "1.5"], ["n", "2"]]);
    expect(redisRows('["x","y"]', false)).toEqual([["x"], ["y"]]);
    // A sorted set and a stream, as valkey-cli 9 gives them.
    expect(redisRows('[["Backpack",9],["Desk lamp",11.5]]', true)).toEqual([["Backpack", "9"], ["Desk lamp", "11.5"]]);
    expect(redisRows('[["2-1",["a","3"]],["1-1",["a","1","b","two"]]]', true)).toEqual([["2-1", '["a","3"]'], ["1-1", '["a","1","b","two"]']]);
    expect(redisRows("[]", true)).toEqual([]);
  });
});

describe("parseQueryOutput", () => {
  it("explains a timeout", () => {
    expect(parseQueryOutput("postgres", { stdout: "", stderr: "", exitCode: 124, cut: false }, "select pg_sleep(60)").error).toMatch(/longer than 30 seconds/);
  });

  it("gives MySQL's error without its prefix", () => {
    const stderr = "ERROR 1064 (42000) at line 1: You have an error in your SQL syntax near 'selec x' at line 1\n";
    expect(parseQueryOutput("mysql", { stdout: "", stderr, exitCode: 1, cut: false }, "selec x").error).toBe("You have an error in your SQL syntax near 'selec x' at line 1");
  });
});

describe("a query's command", () => {
  it("shows psql's own commands as psql prints them", () => {
    expect(queryCommand("postgres", "\\d pets", "pw").cmd).not.toContain("-A");
    expect(queryCommand("postgres", "select 1", "pw").cmd).toContain("-A");
    expect(parseQueryOutput("postgres", { stdout: " Table \n a | b\n", stderr: "", exitCode: 0, cut: false }, "\\d pets").results).toEqual([{ type: "value", text: " Table \n a | b" }]);
  });

  it("says what to do when one huge value is too long to show", () => {
    expect(parseQueryOutput("mongo", { stdout: "[{", stderr: "", exitCode: 141, cut: true }, "db.a.find()").error).toMatch(/fewer rows/);
    // Rows that came whole are shown, and the client being stopped isn't an error.
    expect(parseQueryOutput("postgres", { stdout: `a${RS}1${RS}2`, stderr: "", exitCode: 141, cut: true }, "select").error).toBeNull();
  });

  it("leaves comments out of Redis commands", () => {
    expect(queryCommand("redis", "# note\n\nGET a", "pw").cmd.at(-1)).toBe("GET a");
    expect(parseValkey('"1"\n', "# note\nGET a")).toMatchObject({ rows: [["GET a", "1"]] });
  });
});

describe("loading files", () => {
  it("tells a mongodump archive and a Redis snapshot by their first bytes", () => {
    expect(sniff(Buffer.from([0x1f, 0x8b, 0x08, 0]))).toEqual({ archive: true, rdb: false });
    expect(sniff(Buffer.from("REDIS0011"))).toEqual({ archive: false, rdb: true });
    expect(sniff(Buffer.from("create table t(x int);"))).toEqual({ archive: false, rdb: false });
  });

  it("feeds the client exactly the file's length, so it ends without stdin being closed", () => {
    const { cmd } = loadCommand("postgres", "pw", 1303, false);
    expect(cmd.slice(0, 2)).toEqual(["sh", "-c"]);
    expect(cmd[2]).toMatch(/^head -c "\$1" \| psql .* -f -$/);
    expect(cmd[4]).toBe("1303");
    expect(loadCommand("mongo", "pw", 10, true).cmd[2]).toContain("mongorestore");
    expect(loadCommand("mongo", "pw", 10, false).cmd[2]).toContain("mongosh");
  });
});

describe("table browser", () => {
  it("lists Postgres tables with their schema when it isn't public", () => {
    const rows = { type: "rows" as const, columns: ["table_schema", "table_name", "table_type"], rows: [["public", "notes", "BASE TABLE"], ["sales", "orders", "VIEW"]] };
    expect(tablesFrom("postgres", [rows])).toEqual([{ name: "notes" }, { name: "orders", schema: "sales", detail: "view" }]);
  });
});
