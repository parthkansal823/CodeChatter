import { describe, expect, it } from "vitest";

import { changedFrom, changeRows, mongoChange, mongoChanged, mongoRows, quoteName, quoteValue, redisChange, selectRows, tableName } from "./table-sql.js";

describe("quoting", () => {
  it("keeps a value a value in every database", () => {
    const nasty = "it's \\' or 1=1 --";
    expect(quoteValue("postgres", nasty)).toBe("E'it''s \\\\'' or 1=1 --'");
    expect(quoteValue("mysql", nasty)).toBe("'it''s \\\\'' or 1=1 --'");
    // SQLite and DuckDB read a backslash as itself.
    expect(quoteValue("sqlite", nasty)).toBe("'it''s \\'' or 1=1 --'");
    expect(quoteValue("postgres", "plain")).toBe("'plain'");
    expect(quoteValue("postgres", null)).toBe("null");
    expect(quoteValue("postgres", "")).toBe("''");
  });

  it("quotes names, with their schema", () => {
    expect(quoteName("mariadb", "odd`name")).toBe("`odd``name`");
    expect(tableName("postgres", { schema: "sales", name: 'odd"name' })).toBe('"sales"."odd""name"');
  });
});

describe("a page of rows", () => {
  it("is the plain select when nothing is asked", () => {
    expect(selectRows("postgres", '"pets"', {}, 100)).toBe('select * from "pets" limit 100');
  });

  it("sorts, filters and turns pages", () => {
    expect(
      selectRows("postgres", '"pets"', { offset: 200, sort: [{ column: "age", desc: true }, { column: "id", desc: false }], filters: [{ column: "name", op: "contains", value: "50%_" }, { column: "age", op: "more than", value: "3" }] }, 101),
    ).toBe(`select * from "pets" where "name"::text ilike E'%50\\\\%\\\\_%' and "age" > '3' order by "age" desc, "id" limit 101 offset 200`);
    expect(selectRows("sqlite", '"pets"', { filters: [{ column: "name", op: "starts with", value: "R" }] }, 100)).toBe(`select * from "pets" where cast("name" as text) like 'R%' escape '\\' limit 100`);
    expect(selectRows("mysql", "`pets`", { filters: [{ column: "name", op: "is empty", value: "" }] }, 100)).toBe("select * from `pets` where (`name` is null or cast(`name` as char) = '') limit 100");
  });
});

describe("changing rows", () => {
  it("finds a row by its whole key, NULL included", () => {
    expect(changeRows("postgres", { name: "t" }, { type: "update", key: { a: "1", b: null }, values: { note: null, name: "Max" } })).toBe(`update "t" set "note" = null, "name" = 'Max' where "a" = '1' and "b" is null`);
    expect(changeRows("mysql", { name: "t" }, { type: "delete", keys: [{ id: "1" }, { id: "2" }] })).toBe("delete from `t` where (`id` = '1') or (`id` = '2')");
  });

  it("adds a row of defaults when nothing was filled in", () => {
    expect(changeRows("sqlite", { name: "t" }, { type: "insert", values: {} })).toBe('insert into "t" default values');
    expect(changeRows("mariadb", { name: "t" }, { type: "insert", values: {} })).toBe("insert into `t` () values ()");
    expect(changeRows("duckdb", { name: "t" }, { type: "insert", values: { id: "1" } })).toBe(`insert into "t" ("id") values ('1')`);
  });

  it("reads how many rows changed from each client's words", () => {
    expect(changedFrom("INSERT 0 1")).toBe(1);
    expect(changedFrom("UPDATE 0")).toBe(0);
    expect(changedFrom("DELETE 12")).toBe(12);
    // A row set to what it already was is still a row found.
    expect(changedFrom("Query OK, 0 rows affected · Rows matched: 1  Changed: 0  Warnings: 0")).toBe(1);
    expect(changedFrom("Query OK, 1 row affected")).toBe(1);
    expect(changedFrom("3 rows changed.")).toBe(3);
    expect(changedFrom("Done.")).toBe(0);
  });
});

describe("MongoDB", () => {
  it("looks for what was typed as every kind it could be", () => {
    expect(mongoRows("people", {}, 100)).toBe('db.getCollection("people").find().limit(100)');
    expect(mongoRows("people", { filters: [{ column: "age", op: "is", value: "5" }] }, 100)).toBe('db.getCollection("people").find({ "age": { $in: [5, "5"] } }).limit(100)');
    expect(mongoRows("people", { offset: 100, sort: [{ column: "age", desc: true }], filters: [{ column: "name", op: "contains", value: "a.b" }, { column: "age", op: "less than", value: "9" }] }, 101)).toBe(
      'db.getCollection("people").find({ $and: [{ "name": { $regex: "a\\\\.b", $options: "i" } }, { "age": { $lt: 9 } }] }).sort({ "age": -1 }).skip(100).limit(101)',
    );
  });

  it("writes documents as data, never as code", () => {
    const change = mongoChange("people", { type: "insert", values: { document: '{ "name": "\\"); db.dropDatabase(); (\\"" }' } });
    expect(change).toBe(`db.getCollection("people").insertOne(EJSON.parse(${JSON.stringify(JSON.stringify({ name: '"); db.dropDatabase(); ("' }))}))`);
    expect(() => mongoChange("people", { type: "insert", values: { document: "[1]" } })).toThrow(/JSON object/);
    expect(() => mongoChange("people", { type: "update", key: { _id: "ObjectId(1)" }, values: { document: "{}" } })).toThrow(/_id/);
  });

  it("counts what changed", () => {
    expect(mongoChanged({ acknowledged: true, insertedId: { $oid: "x" } })).toBe(1);
    expect(mongoChanged({ matchedCount: 0, upsertedCount: 0, insertedId: null })).toBe(0);
    expect(mongoChanged({ deletedCount: 2 })).toBe(2);
  });
});

describe("Redis", () => {
  it("sets and deletes keys as arguments", () => {
    expect(redisChange({ type: "update", key: { key: "a b" }, values: { value: "x; y" } })).toEqual(["SET", "a b", "x; y", "XX", "KEEPTTL"]);
    expect(redisChange({ type: "delete", keys: [{ key: "a" }, { key: "b" }] })).toEqual(["DEL", "a", "b"]);
    expect(() => redisChange({ type: "insert", values: { key: "a", value: null } })).toThrow(/text/);
  });
});
