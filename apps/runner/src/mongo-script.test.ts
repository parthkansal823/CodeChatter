import { describe, expect, it } from "vitest";

import { splitScript, statements } from "./mongo-script.js";

describe("statements", () => {
  it("cuts at semicolons and at the ends of finished lines", () => {
    expect(statements("const n = 5; db.a.find({ a: { $lt: n } })")).toEqual(["const n = 5", "db.a.find({ a: { $lt: n } })"]);
    expect(statements("db.a.drop()\ndb.a.countDocuments()")).toEqual(["db.a.drop()", "db.a.countDocuments()"]);
  });

  it("keeps a chain over several lines together", () => {
    expect(statements("db.a\n  .find({\n    a: 1,\n  })\n  // newest first\n  .sort({ a: -1 })")).toHaveLength(1);
    expect(statements("const x =\n  1\nx")).toEqual(["const x =\n  1", "x"]);
    expect(statements("if (true) {\n  db.a.drop()\n}\nelse {\n  1\n}")).toHaveLength(1);
    expect(statements("for (const x of [1, 2])\n  db.a.insertOne({ x })")).toHaveLength(1);
  });

  it("drops comments, but not what only looks like one", () => {
    expect(statements("db.a.find() // all of them")).toEqual(["db.a.find()"]);
    expect(statements("/* first */ db.a.find()")).toEqual(["db.a.find()"]);
    expect(statements('db.a.find({ url: "http://x;y" })')).toEqual(['db.a.find({ url: "http://x;y" })']);
    expect(statements("db.a.find({ name: /[/;]b\\/\\/c/i })")).toEqual(["db.a.find({ name: /[/;]b\\/\\/c/i })"]);
    expect(statements("const half = 4 / 2; half")).toEqual(["const half = 4 / 2", "half"]);
    expect(statements("`a;\nb`")).toEqual(["`a;\nb`"]);
  });
});

describe("splitScript", () => {
  it("shows the last statement when it has a value", () => {
    expect(splitScript("db.a.drop(); db.a.countDocuments();")).toEqual({ before: ["db.a.drop()"], last: "db.a.countDocuments()" });
    expect(splitScript("db.a.drop(); const x = 1")).toEqual({ before: ["db.a.drop()", "const x = 1"], last: null });
    // A name that only starts like a keyword is an expression.
    expect(splitScript("letters.length").last).toBe("letters.length");
    expect(splitScript("// nothing")).toEqual({ before: [], last: null });
  });
});
