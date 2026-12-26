// The console's own logic, without a browser: where SQL statements end, what the editor suggests, results as text,
// the diagram, the history, what the AI is sent and what's read from its answer. Run with tsx, as the canvas engine's tests.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { DatabaseSchema } from "@codechatter/contracts";

import { changesData, queryFrom, queryRequest, schemaText } from "./ask-query";
import { suggest, tablesIn, writtenTable } from "./complete";
import { shortType } from "./engines";
import { erDiagram } from "./er-diagram";
import { withQuery } from "./query-history";
import { numberColumns, toCsv, toJson, toMarkdown } from "./result-export";
import { sampleFor } from "./samples";
import { snippetsFor } from "./snippets";
import { changesEveryRow, splitSql, statementAt } from "./sql-text";

const column = (name: string, type = "integer", more = {}) => ({ name, type, nullable: false, ...more });
const schema: DatabaseSchema = {
  tables: [
    { name: "customers", rows: 2, columns: [column("id", "integer", { key: true }), column("Full name", "varchar(80)")], indexes: [] },
    { name: "orders", rows: 3, columns: [column("id", "integer", { key: true }), column("customer_id", "integer", { references: { table: "customers", column: "id" } }), column("total", "decimal(8, 2)", { nullable: true })], indexes: [] },
    { name: "boxes", schema: "stock", rows: null, columns: [column("label", "text")], indexes: [] },
    { name: "recent", detail: "view", rows: null, columns: [column("id")], indexes: [] },
  ],
};
const labels = (list: { label: string }[]) => list.map((s) => s.label);

describe("SQL as text", () => {
  it("ends statements at semicolons that really end them", () => {
    const sql = "select ';' as a; -- not; here\nselect \"b;c\" /* ; */ from t;\n\ncreate function f() returns int as $$ select 1; $$ language sql; -- done";
    assert.deepEqual(splitSql(sql).map((s) => s.text), ["select ';' as a", "-- not; here\nselect \"b;c\" /* ; */ from t", "create function f() returns int as $$ select 1; $$ language sql"]);
    assert.deepEqual(splitSql("-- only a comment\n;;  "), []);
    assert.equal(splitSql("select 'it''s; fine'").length, 1);
    assert.equal(splitSql("select 'never closed; select 2").length, 1);
  });

  it("finds the statement the cursor is in", () => {
    const sql = "select 1;\nselect 2;\n";
    assert.equal(statementAt(sql, 3)?.text, "select 1");
    assert.equal(statementAt(sql, 12)?.text, "select 2");
    assert.equal(statementAt(sql, sql.length)?.text, "select 2");
    assert.equal(statementAt("  ", 1), null);
  });

  it("notices a change to every row", () => {
    assert.deepEqual(changesEveryRow("delete from pets"), { does: "delete", table: "pets" });
    assert.deepEqual(changesEveryRow("select 1; UPDATE public.\"pets\" set age = 1 -- where id = 1"), { does: "change", table: "public.pets" });
    assert.deepEqual(changesEveryRow("truncate table pets"), { does: "delete", table: "pets" });
    assert.equal(changesEveryRow("delete from pets where id = 1"), null);
    assert.equal(changesEveryRow("update pets set note = 'x' where id = 1"), null);
    assert.equal(changesEveryRow("select 'delete from pets'"), null);
    // Text that only says "where" doesn't make it a condition.
    assert.deepEqual(changesEveryRow("update pets set note = 'somewhere where'"), { does: "change", table: "pets" });
  });
});

describe("what the editor suggests", () => {
  it("knows tables by their names and what the query calls them", () => {
    const named = tablesIn("select * from orders o join customers as c on c.id = o.customer_id where", schema);
    assert.deepEqual([...named.keys()].sort(), ["c", "customers", "o", "orders"]);
    assert.equal(named.get("o")?.name, "orders");
  });

  it("offers a table's columns after its name, and only tables after FROM", () => {
    const query = "select o. from orders o";
    assert.deepEqual(labels(suggest("postgres", schema, "select o.", query)), ["id", "customer_id", "total"]);
    assert.deepEqual(labels(suggest("postgres", schema, "select * from ", "select * from ")), ["customers", "orders", "stock.boxes", "recent"]);
    assert.deepEqual(labels(suggest("postgres", schema, "select * from stock.", "select * from stock.")), ["boxes"]);
    assert.ok(labels(suggest("postgres", schema, "select ", "select  from orders")).slice(0, 3).includes("total"));
  });

  it("quotes names that need it, each database's way", () => {
    const quoted = (engine: "postgres" | "mysql") => suggest(engine, schema, "select c.", "select c. from customers c").find((s) => s.label === "Full name")?.insert;
    assert.equal(quoted("postgres"), '"Full name"');
    assert.equal(quoted("mysql"), "`Full name`");
    assert.equal(writtenTable("duckdb", { name: "data/it's.csv" }, true), "'data/it''s.csv'");
    assert.equal(writtenTable("postgres", { name: "Users", schema: "app" }), 'app."Users"');
  });

  it("speaks MongoDB and Redis too", () => {
    assert.ok(labels(suggest("mongo", schema, "db.", "db.")).includes("orders"));
    assert.ok(labels(suggest("mongo", schema, "db.orders.", "db.orders.")).includes("aggregate"));
    assert.ok(labels(suggest("mongo", schema, "db.orders.find({ ", "")).includes("customer_id"));
    assert.ok(labels(suggest("redis", schema, "HG", "HG")).includes("HGETALL"));
    assert.ok(labels(suggest("redis", schema, "PING\nGET ", "")).includes("customers"));
  });
});

describe("a result as text", () => {
  const table = { columns: ["a", "a", "note"], rows: [["1", null, 'say "hi", ok'], ["20", "", "two\nlines | here"]] };
  it("is CSV that tells NULL from an empty text", () => {
    assert.equal(toCsv(table), 'a,a,note\n1,,"say ""hi"", ok"\n20,"","two\nlines | here"\n');
  });
  it("is JSON that keeps two columns with one name", () => {
    assert.deepEqual(JSON.parse(toJson(table))[1], { a: "20", a_2: "", note: "two\nlines | here" });
  });
  it("is a Markdown table in one piece", () => {
    assert.equal(toMarkdown(table).split("\n")[3], "| 20 |  | two<br>lines \\| here |");
  });
  it("lines up numbers", () => {
    assert.deepEqual(numberColumns({ columns: ["n", "t", "none"], rows: [["1", "x1", null], ["-2.5e3", "2", null]] }), [true, false, false]);
  });
});

describe("the diagram", () => {
  it("draws tables, keys and what refers to what, without views", () => {
    const { text, shown, links } = erDiagram(schema);
    assert.equal(shown, 3);
    assert.equal(links, 1);
    assert.match(text, /t1\["customers"\] \{\n {4}integer id PK\n {4}varchar Full_name\n/);
    assert.match(text, /integer customer_id FK/);
    assert.match(text, /t1 \|\|--o\{ t2 : "customer_id"/);
    assert.doesNotMatch(text, /recent/);
  });
});

describe("queries you ran", () => {
  it("keeps the newest first and each only once", () => {
    const query = (text: string, at: number) => ({ text, at, ms: 1, failed: false });
    const list = [query("a", 1), query("b", 2), query("a", 3)].reduce(withQuery, [] as ReturnType<typeof withQuery>);
    assert.deepEqual(list.map((q) => [q.text, q.at]), [["a", 3], ["b", 2]]);
    assert.equal(withQuery(list, query("x".repeat(30_000), 4)).length, 2);
    let many = list;
    for (let i = 0; i < 80; i++) many = withQuery(many, query(`q${i}`, i));
    assert.equal(many.length, 50);
  });
});

describe("asking the AI for a query", () => {
  it("sends the tables' names and types, and nothing from inside them", () => {
    assert.equal(
      schemaText("postgres", schema, false),
      ['customers(id integer key, Full name varchar(80))', "orders(id integer key, customer_id integer -> customers.id, total decimal(8, 2))", "stock.boxes(label text)", "recent(id integer) view"].join("\n"),
    );
    assert.equal(schemaText("duckdb", { tables: [{ name: "data/a.csv", rows: 3, columns: [column("x")], indexes: [] }] }, true), "'data/a.csv'(x integer) file");
    assert.equal(schemaText("redis", { tables: [{ name: "queue", detail: "list", rows: null, columns: [], indexes: [] }] }, false), "queue list");
    assert.equal(schemaText("mysql", { tables: [] }, false), "no tables yet");
  });
  it("cuts a huge schema at a table, and says so", () => {
    const many = Array.from({ length: 2000 }, (_, i) => ({ name: `table_${i}`, rows: 0, columns: [column("id"), column("some_name", "text")], indexes: [] }));
    const text = schemaText("postgres", { tables: many }, false);
    assert.ok(text.length <= 16_000);
    assert.match(text, /\)\nand more tables not listed$/);
  });
  it("sends the query so far, and the error to mend", () => {
    const { mode, context } = queryRequest("top customers", { id: "postgres", name: "PostgreSQL 18" }, schema, false, { query: "select 1", error: "no" });
    assert.equal(mode, "query");
    assert.deepEqual([context?.database?.engine, context?.database?.query, context?.database?.error], ["PostgreSQL 18", "select 1", "no"]);
    assert.equal("query" in queryRequest("x", { id: "postgres", name: "" }, schema, false, { query: "  ", error: null }).context!.database!, false);
  });
  it("reads the query out of the answer, or why there's none", () => {
    assert.deepEqual(queryFrom('Sure:\n```json\n{"query": "select 1;\\nselect 2;", "why": "Two\\nnumbers."}\n```'), { query: "select 1;\nselect 2;", why: "Two numbers." });
    assert.deepEqual(queryFrom('{"query": "", "why": "There is no table of invoices."}'), { query: null, why: "There is no table of invoices." });
    for (const answer of ["", "select 1", "{", "{}", '{"query": 5}', '{"query": "select 1\\u200b", "why": "x"}', '{"query": "select \\u202e1", "why": "x"}']) assert.equal(queryFrom(answer), null, answer);
  });
  it("says what a query would change, whatever the AI says about it", () => {
    assert.match(changesData("delete from orders")!, /delete every row of orders/);
    assert.match(changesData("drop table orders")!, /deletes a table/);
    assert.match(changesData("db.orders.drop()")!, /deletes a table/);
    for (const query of ["update orders set total = 1 where id = 2", "insert into a values (1)", "db.orders.updateOne({}, {})", "SET greeting hi", "create table x(id int)"]) assert.equal(changesData(query), "This changes the database.", query);
    for (const query of ["select * from orders", "select 'drop table x'", "-- update it\nselect updated from orders", "db.orders.find()", "GET greeting"]) assert.equal(changesData(query), null, query);
  });
});

describe("code that connects", () => {
  it("reads the address from the room's own variables", () => {
    for (const [kind, name] of [["postgres", "POSTGRES_URL"], ["mysql", "MYSQL_URL"], ["mariadb", "MARIADB_URL"], ["mongo", "MONGODB_URL"], ["redis", "REDIS_URL"]] as const) {
      const snippets = snippetsFor(kind);
      assert.ok(snippets.length >= 2);
      for (const { code, install } of snippets) assert.ok(code.includes(name) && install, `${kind}: ${name}`);
    }
  });
});

describe("types", () => {
  it("are written the way people write them", () => {
    const short = { "character varying(20)": "varchar(20)", "timestamp without time zone": "timestamp", "timestamp(3) with time zone": "timestamptz(3)", "double precision": "double", integer: "integer", "character(2)": "char(2)" };
    for (const [full, wanted] of Object.entries(short)) assert.equal(shortType(full), wanted);
  });
});

describe("the sample shop", () => {
  it("is the same shop everywhere", () => {
    assert.equal(splitSql(sampleFor("postgres").load).length, 10);
    assert.match(sampleFor("mongo").load, /"joined": ISODate\("2026-01-05"\)/);
    assert.match(sampleFor("redis").load, /^HSET customer:1 name "Asha Rao"/);
  });
});
