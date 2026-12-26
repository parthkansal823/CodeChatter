// The room's data tables (tables.mjs): node --test sandbox/image/automation/tables.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { answer, cellOf, MOST_ROWS, Tables } from "./tables.mjs";

const fresh = () => {
  const folder = mkdtempSync(join(tmpdir(), "cc-tables-"));
  return { path: join(folder, "tables.db"), done: () => rmSync(folder, { recursive: true, force: true }) };
};

test("a cell as its column keeps it, or what's wrong", () => {
  assert.equal(cellOf({ name: "n", type: "number" }, "42"), 42);
  assert.throws(() => cellOf({ name: "n", type: "number" }, "many"), /n takes a number/);
  assert.equal(cellOf({ name: "b", type: "boolean" }, "yes"), true);
  assert.equal(cellOf({ name: "b", type: "boolean" }, 0), false);
  assert.throws(() => cellOf({ name: "b", type: "boolean" }, "maybe"), /true or false/);
  assert.equal(cellOf({ name: "d", type: "date" }, "2026-12-01T10:00:00+05:30"), "2026-12-01T04:30:00.000Z");
  assert.equal(cellOf({ name: "t", type: "text" }, { a: 1 }), '{"a":1}');
  assert.equal(cellOf({ name: "t", type: "text" }, ""), null);
});

test("tables: made, found by name whatever its case, renamed, and their names checked", () => {
  const { path, done } = fresh();
  const tables = new Tables(path);
  try {
    const made = tables.create("Deploys", [{ name: "service", type: "text" }, { name: "ok", type: "boolean" }]);
    assert.match(made.id, /^table_[0-9a-f]{12}$/);
    assert.equal(tables.find("deploys").id, made.id);
    assert.throws(() => tables.create("DEPLOYS"), /already/);
    assert.throws(() => tables.create("../x"), /name is up to 60/);
    assert.throws(() => tables.create("Two", [{ name: "id" }]), /isn't a column's name/);
    assert.throws(() => tables.create("Two", [{ name: "a" }, { name: "A" }]), /two columns called A/);
    assert.equal(tables.rename(made.id, "Releases").name, "Releases");
    assert.throws(() => tables.find("Deploys"), /no data table called Deploys/);
  } finally {
    tables.close();
    done();
  }
});

test("rows: added (other fields left out), read, changed, matched for add-or-change, and removed", () => {
  const { path, done } = fresh();
  const tables = new Tables(path);
  try {
    tables.create("People", [{ name: "email", type: "text" }, { name: "visits", type: "number" }, { name: "since", type: "date" }]);
    const added = tables.insert("people", [{ email: "a@x.io", visits: "2", extra: "left out" }, { email: "b@x.io", visits: 5 }]);
    assert.deepEqual(added.map((row) => [row.email, row.visits, "extra" in row]), [["a@x.io", 2, false], ["b@x.io", 5, false]]);
    assert.ok(Number.isInteger(added[0].id) && added[0].createdAt && added[0].updatedAt);
    assert.throws(() => tables.insert("people", [{ visits: "lots" }]), /visits takes a number/);
    assert.equal(tables.rows("people").total, 2, "a row that's wrong adds nothing");
    const changed = tables.update("people", (row) => row.visits > 3, { visits: 6 });
    assert.deepEqual(changed.map((row) => [row.email, row.visits]), [["b@x.io", 6]]);
    const upserted = tables.upsert("people", "email", [{ email: "a@x.io", visits: 9 }, { email: "c@x.io", visits: 1 }]);
    assert.deepEqual(upserted.map((row) => [row.email, row.visits, row.action]), [["a@x.io", 9, "changed"], ["c@x.io", 1, "added"]]);
    assert.throws(() => tables.upsert("people", "nope", [{}]), /no column called nope/);
    const page = tables.rows("people", { limit: 2, offset: 1 });
    assert.deepEqual([page.total, page.rows.map((row) => row.email)], [3, ["b@x.io", "c@x.io"]]);
    const removed = tables.delete("people", (row) => row.email === "c@x.io");
    assert.equal(removed.length, 1);
    assert.equal(tables.rows("people").total, 2);
  } finally {
    tables.close();
    done();
  }
});

test("columns added and taken away, with what rows had in them; a table removed with its rows", () => {
  const { path, done } = fresh();
  const tables = new Tables(path);
  try {
    tables.create("Notes", [{ name: "text", type: "text" }]);
    tables.insert("Notes", [{ text: "one" }]);
    tables.addColumn("Notes", { name: "done", type: "boolean" });
    assert.equal(tables.rows("Notes").rows[0].done, undefined);
    tables.update("Notes", null, { done: true });
    tables.removeColumn("Notes", "done");
    assert.equal("done" in tables.rows("Notes").rows[0], false);
    tables.remove("Notes");
    assert.deepEqual(tables.list(), []);
  } finally {
    tables.close();
    done();
  }
});

test("the tool's requests, by row ids, and a table's most rows", () => {
  const { path, done } = fresh();
  try {
    const { table } = answer({ action: "create", name: "Tasks", columns: [{ name: "title", type: "text" }] }, path);
    const { rows } = answer({ action: "add-rows", table: table.id, rows: [{ title: "a" }, { title: "b" }] }, path);
    answer({ action: "change-row", table: table.id, rowId: rows[1].id, values: { title: "B" } }, path);
    answer({ action: "remove-rows", table: table.id, rowIds: [rows[0].id] }, path);
    const read = answer({ action: "rows", table: "tasks" }, path);
    assert.deepEqual(read.rows.map((row) => row.title), ["B"]);
    assert.equal(answer({ action: "list" }, path).tables[0].rows, 1);
    assert.throws(() => answer({ action: "drop everything" }, path), /isn't something/);
    const tables = new Tables(path);
    try {
      assert.throws(() => tables.insert("Tasks", Array.from({ length: MOST_ROWS }, () => ({ title: "x" }))), /up to 10,000 rows/);
    } finally {
      tables.close();
    }
  } finally {
    done();
  }
});
