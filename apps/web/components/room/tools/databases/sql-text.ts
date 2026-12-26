/** Reading SQL as text: where each statement is, which one the cursor is in, and which would change every row of a table. */

export type Statement = { text: string; start: number; end: number };

/** The statements in a script, without their semicolons. Quotes, comments and Postgres's $$ bodies are kept whole. */
export function splitSql(sql: string): Statement[] {
  const found: Statement[] = [];
  let start = 0;
  /** Whether anything but spaces and comments has come since `start`. */
  let said = false;
  const end = (at: number) => {
    if (said) {
      const from = start + (sql.slice(start, at).length - sql.slice(start, at).trimStart().length);
      found.push({ text: sql.slice(from, at).trimEnd(), start: from, end: at });
    }
    start = at + 1;
    said = false;
  };
  for (let i = 0; i < sql.length; i++) {
    const char = sql[i]!;
    if (char === "-" && sql[i + 1] === "-") {
      const line = sql.indexOf("\n", i);
      i = line < 0 ? sql.length : line;
    } else if (char === "/" && sql[i + 1] === "*") {
      const close = sql.indexOf("*/", i + 2);
      i = close < 0 ? sql.length : close + 1;
    } else if (char === "'" || char === '"' || char === "`") {
      said = true;
      const close = sql.indexOf(char, i + 1);
      // A doubled quote inside closes and opens again, which comes to the same thing.
      i = close < 0 ? sql.length : close;
    } else if (char === "$") {
      said = true;
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 64))?.[0];
      if (tag) {
        const close = sql.indexOf(tag, i + tag.length);
        i = close < 0 ? sql.length : close + tag.length - 1;
      }
    } else if (char === ";") end(i);
    else if (char.trim()) said = true;
  }
  end(sql.length);
  return found;
}

/** The statement at a place in the text: the one it's in, or the one just before it. */
export function statementAt(sql: string, offset: number): Statement | null {
  const all = splitSql(sql);
  return all.find((statement) => offset <= statement.end && offset >= statement.start) ?? all.filter((statement) => statement.end <= offset).at(-1) ?? all[0] ?? null;
}

const bare = (sql: string) =>
  sql
    .replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/\s+/g, " ")
    .trim();

/** An UPDATE or DELETE with no WHERE changes every row, which is hardly ever meant. The table's name, or null when nothing here does. */
export function changesEveryRow(sql: string): { does: "delete" | "change"; table: string } | null {
  for (const { text } of splitSql(sql)) {
    const statement = bare(text);
    const match = /^(?:delete from|update|truncate(?: table)?) (?:only )?((?:["`]?[\w$]+["`]?\.)?["`]?[\w$ ]+?["`]?)(?: |$)/i.exec(statement);
    if (!match || /\b(?:where|limit)\b/i.test(statement)) continue;
    return { does: /^update/i.test(statement) ? "change" : "delete", table: match[1]!.replace(/["`]/g, "") };
  }
  return null;
}
