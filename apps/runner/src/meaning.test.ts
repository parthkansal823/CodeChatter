import { meaningColumn, type QueryResultSet } from "@codechatter/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { addColumn, embedder, madeFrom, makeSearchable, MeaningError, nearest, nearestRows, nextRows, putIn } from "./meaning.js";

const table = { name: "docs", schema: "public" };
const rows = (...values: Array<Array<string | null>>): QueryResultSet[] => [{ type: "rows", columns: [], rows: values }];
const NOTE = 'Meaning of "body", by m1. Kept by CodeChatter.';

/** A database that answers each question as told, and keeps what it was asked. */
function database(answers: Array<[RegExp, QueryResultSet[] | Error]>) {
  const asked: string[] = [];
  const answer = (sql: string) => {
    asked.push(sql);
    const found = answers.find(([about]) => about.test(sql))?.[1];
    if (found instanceof Error) throw found;
    return found ?? [];
  };
  return {
    asked,
    ask: async (_room: string, _kind: string, sql: string) => answer(sql),
    query: async (_room: string, _kind: string, sql: string) => ({ results: answer(sql), error: null, ms: 1 }),
    load: async (_room: string, _kind: string, input: AsyncIterable<Buffer | string>) => {
      let sql = "";
      for await (const chunk of input) sql += chunk;
      return { results: answer(sql), error: null, ms: 1 };
    },
  };
}
const embed = vi.fn(async (_model: string, texts: string[]) => texts.map((_, index) => [index, 0.5]));
afterEach(() => {
  embed.mockClear();
  vi.unstubAllGlobals();
});

describe("the statements", () => {
  it("find the nearest rows with the filters and page anywhere else has", () => {
    const column = { name: 'the "em"', type: "vector(2)", comment: "" };
    expect(nearestRows(table, column, [1, -0.123456789], { offset: 100, filters: [{ column: "kind", op: "is", value: "it's" }] }, 101)).toBe(
      `with asked as (select '[1,-0.1234568]'::vector as meaning) select round((1 - ("the ""em""" <=> (select meaning from asked)))::numeric, 3) as closeness, * from "public"."docs" where "kind" = 'it''s' and "the ""em""" is not null order by ("the ""em""" <=> (select meaning from asked)) + 0 limit 101 offset 100`,
    );
    expect(nearestRows(table, { ...column, type: "halfvec(2)" }, [1], {}, 5)).toContain("::halfvec as meaning) select ");
  });

  it("add a column that says where it came from, and forgets when the text changes", () => {
    const sql = addColumn(table, "body", "body_embedding", 768, "m1", false);
    expect(sql).toContain(`add column "body_embedding" vector(768)`);
    expect(madeFrom(NOTE)).toEqual({ column: "body", model: "m1" });
    expect(sql).toContain(`is '${NOTE}'`);
    expect(sql).toContain(`before update of "body"`);
    expect(sql).not.toContain("drop column");
    expect(addColumn(table, "body", "body_embedding", 768, "m1", true)).toContain(`drop column if exists "body_embedding"`);
    expect(madeFrom("My own note")).toBeNull();
    expect(meaningColumn("x".repeat(80))).toHaveLength(60);
  });

  it("read a round's worth: so many rows, and so many characters", () => {
    expect(nextRows(table, "body", "body_embedding")).toBe(
      `select at, was, said from (select *, sum(length(said)) over (rows unbounded preceding) - length(said) as before from (select ctid::text as at, md5("body"::text) as was, left("body"::text, 8000) as said from "public"."docs" where "body_embedding" is null and "body" is not null and "body"::text <> '' limit 200) as next) as sized where before < 100000`,
    );
  });

  it("put numbers only in rows whose text is what was read", () => {
    expect(putIn(table, "body", "body_embedding", [{ id: "(0,1)", was: "abc", numbers: [1, 2] }])).toBe(
      `update "public"."docs" as t set "body_embedding" = made.numbers from (values\n('(0,1)'::tid, 'abc', '[1,2]'::vector)\n) as made(id, was, numbers) where t.ctid = made.id and md5(t."body"::text) = made.was;\n`,
    );
  });
});

describe("searching", () => {
  const search = { ...table, near: { column: "body_embedding", text: "warm lamps" } };

  it("asks as the model was trained to be asked, and says how many rows it can't find", async () => {
    const db = database([[/pg_attribute/, rows(["body_embedding", "vector(2)", NOTE.replace("m1", "nomic-embed-text")])], [/select count/, rows(["3"])], [/closeness/, [{ type: "rows", columns: ["id", "closeness"], rows: [["1", "0.9"]] }]]]);
    const found = await nearest(db, embed, "R", search, "nomic-embed-text");
    expect(embed).toHaveBeenCalledWith("nomic-embed-text", ["search_query: warm lamps"]);
    expect(found).toMatchObject({ waiting: 3, error: null, results: [{ rows: [["1", "0.9"]] }] });
    expect(found.query).toMatch(/limit 100$/);
  });

  it("still finds rows when their text column has another name now", async () => {
    const db = database([[/pg_attribute/, rows(["body_embedding", "vector(2)", NOTE])], [/select count/, new Error('column "body" does not exist')], [/closeness/, [{ type: "rows", columns: ["closeness"], rows: [["0.9"]] }]]]);
    expect(await nearest(db, embed, "R", search, "m1")).toMatchObject({ waiting: 0, results: [{ rows: [["0.9"]] }] });
  });

  it("won't compare numbers from two models", async () => {
    const other = database([[/pg_attribute/, rows(["body_embedding", "vector(2)", NOTE])]]);
    await expect(nearest(other, embed, "R", search, "m2")).rejects.toThrow(/read with m1, and this server now uses m2/);
    const own = database([[/pg_attribute/, rows(["body_embedding", "vector(1536)", ""])]]);
    await expect(nearest(own, embed, "R", search, "m2")).rejects.toThrow(/holds 1536 numbers.*makes 2/);
  });

  it("says when the column has gone, or isn't numbers", async () => {
    await expect(nearest(database([]), embed, "R", search, "m1")).rejects.toThrow(MeaningError);
    await expect(nearest(database([[/pg_attribute/, rows(["body_embedding", "text", ""])]]), embed, "R", search, "m1")).rejects.toThrow(/isn't there/);
    expect(embed).not.toHaveBeenCalled();
  });
});

describe("getting a table ready", () => {
  const input = { ...table, column: "body" };
  const body = ["body", "text", ""];

  it("makes the column in the model's size, then reads the first rows", async () => {
    const db = database([[/pg_attribute/, rows(body)], [/ctid::text/, rows(["(0,1)", "aa", "One"], ["(0,2)", "bb", "Two"])], [/select count/, rows(["5"])]]);
    expect(await makeSearchable(db, embed, "R", input, "m1")).toEqual({ column: "body_embedding", done: 2, left: 5 });
    expect(db.asked[1]).toContain("vector(2)");
    expect(db.asked.find((sql) => sql.startsWith("update"))).toContain("('(0,2)'::tid, 'bb', '[1,0.5]'::vector)");
  });

  it("goes on where it stopped, without making it again", async () => {
    const db = database([[/pg_attribute/, rows(body, ["body_embedding", "vector(2)", NOTE])], [/select count/, rows(["0"])]]);
    expect(await makeSearchable(db, embed, "R", input, "m1")).toEqual({ column: "body_embedding", done: 0, left: 0 });
    expect(db.asked.join()).not.toContain("add column");
    expect(embed).not.toHaveBeenCalled();
  });

  it("says how long to wait when the room has used its AI requests", async () => {
    const used = async () => Promise.reject(new MeaningError("Used.", 42));
    const db = database([[/pg_attribute/, rows(body)]]);
    expect(await makeSearchable(db, used, "R", input, "m1")).toEqual({ column: "body_embedding", done: 0, left: null, wait: 42 });
    expect(db.asked).toHaveLength(1);
    await expect(makeSearchable(db, async () => Promise.reject(new MeaningError("No.")), "R", input, "m1")).rejects.toThrow("No.");
  });

  it("starts again with another model only when told to", async () => {
    const answers: Array<[RegExp, QueryResultSet[]]> = [[/pg_attribute/, rows(body, ["body_embedding", "vector(2)", NOTE])]];
    await expect(makeSearchable(database(answers), embed, "R", input, "m2")).rejects.toThrow(/Make them searchable again/);
    const db = database(answers);
    await makeSearchable(db, embed, "R", { ...input, again: true }, "m2");
    expect(db.asked[1]).toContain("drop column");
  });

  it("leaves a column it didn't make alone", async () => {
    const db = database([[/pg_attribute/, rows(body, ["body_embedding", "text", ""])]]);
    await expect(makeSearchable(db, embed, "R", { ...input, again: true }, "m1")).rejects.toThrow(/wasn't made here/);
    expect(db.asked).toHaveLength(1);
  });

  it("says what to do about a PostgreSQL that started before this came", async () => {
    const db = database([[/pg_attribute/, rows(body)], [/create extension/, new Error('ERROR:  extension "vector" is not available')]]);
    await expect(makeSearchable(db, embed, "R", input, "m1")).rejects.toThrow(/Stop it and start it again/);
  });
});

describe("the model", () => {
  const env = { API_INTERNAL_URL: "http://api", SERVICE_SECRET: "x".repeat(32) };
  const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status, headers }));

  it("has its answers put in order", async () => {
    answer(200, { data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] });
    expect(await embedder(env, "R")("m", ["a", "b"])).toEqual([[1], [2]]);
  });

  it("is quoted when it refuses, and not believed when it makes no sense", async () => {
    answer(429, { error: { message: "This room's code has used its 120 AI requests for now." } }, { "retry-after": "42" });
    await expect(embedder(env, "R")("m", ["a"])).rejects.toMatchObject({ message: expect.stringContaining("used its 120"), wait: 42 });
    answer(400, { error: { message: "Too long." } });
    await expect(embedder(env, "R")("m", ["a"])).rejects.toMatchObject({ message: "Too long.", wait: undefined });
    answer(200, { data: [{ embedding: "AAAA" }] });
    await expect(embedder(env, "R")("m", ["a"])).rejects.toThrow(/model for embeddings/);
    answer(200, { data: [] });
    await expect(embedder(env, "R")("m", ["a"])).rejects.toThrow(MeaningError);
  });
});
