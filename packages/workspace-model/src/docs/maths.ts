/**
 * Maths in Markdown: $a^2$ in a line, and $$ on lines of its own around a formula. A Markdown parser would take the backslashes and
 * underscores in it for its own, so mathsAsCode() turns each formula into code first: a "math" code block, or `code` between MATHS_OPEN and
 * MATHS_CLOSE. Whoever reads the parsed text turns those back into maths.
 */

/** Private-use characters: nobody types them, and no font draws them. */
export const MATHS_OPEN = "\uE0F0";
export const MATHS_CLOSE = "\uE0F1";

/** The formula in code that mathsAsCode() made, or null for ordinary code. */
export const mathsIn = (code: string): string | null => (code.startsWith(MATHS_OPEN) && code.endsWith(MATHS_CLOSE) ? code.slice(1, -1) : null);

const asCode = (tex: string) => {
  // A code span is closed by as many backticks as opened it.
  const longest = Math.max(0, ...(tex.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = "`".repeat(longest + 1);
  return `${ticks}${MATHS_OPEN}${tex}${MATHS_CLOSE}${ticks}`;
};

/** An amount with words after it: "$5 or 10$" is money. */
const MONEY = /^\d[\d.,]*\s+[a-z]{2}/i;

/**
 * A line's formulas. "$5 and $10" is money, and "$HOME/$USER" a path: a formula has no space inside its dollars, and no letter or digit right
 * after them (as on GitHub).
 */
function inLine(line: string): string {
  let out = "";
  for (let i = 0; i < line.length; ) {
    const character = line[i]!;
    if (character === "\\") {
      out += line.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (character === "`") {
      const ticks = /^`+/.exec(line.slice(i))![0];
      // Code stays code. Without an end, they're only backticks.
      const end = new RegExp(`(?<!\`)${ticks}(?!\`)`).exec(line.slice(i + ticks.length));
      const length = end ? ticks.length * 2 + end.index : ticks.length;
      out += line.slice(i, i + length);
      i += length;
      continue;
    }
    if (character === "$") {
      const rest = line.slice(i);
      const found = /^\$\$(?!\s)((?:\\.|[^\\$])+?)(?<!\s)\$\$/.exec(rest) ?? /^\$(?![\s$])((?:\\.|[^\\$])+?)(?<!\s)\$(?![\w$])/.exec(rest);
      if (found && !MONEY.test(found[1]!)) {
        out += asCode(found[1]!);
        i += found[0].length;
        continue;
      }
      // Not a formula's start, so its neighbours aren't either.
      const dollars = /^\$+/.exec(rest)![0];
      out += dollars;
      i += dollars.length;
      continue;
    }
    out += character;
    i += 1;
  }
  return out;
}

/** Markdown with every formula as code (above). Code blocks are left as they are. */
export function mathsAsCode(markdown: string): string {
  const lines = markdown.split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    // Quotes and lists can be before a fence: "> ```" and "- ```".
    const [, before = "", opened, info = ""] = /^((?:[ \t]*(?:>|[-*+]|\d{1,9}[.)])(?=\s|$|[`~$>]))*[ \t]*)(`{3,}|~{3,}|\$\$)(.*)$/.exec(line) ?? [];
    if (fence) {
      if (opened && opened[0] === fence[0] && opened.length >= fence.length && !info.trim()) fence = null;
      out.push(line);
      continue;
    }
    if (opened && opened !== "$$" && !(opened[0] === "`" && info.includes("`"))) {
      fence = opened;
      out.push(line);
      continue;
    }
    if (opened === "$$") {
      const under = before.replace(/[^>\s]/g, " ");
      const single = /^(.*\S)\s*\$\$\s*$/.exec(info);
      const end = info.trim() ? -1 : lines.findIndex((other, at) => at > i && /^[>\s]*\$\$\s*$/.test(other));
      const tex = single && !single[1]!.includes("$$") ? [`${under}${single[1]!.trim()}`] : end > i ? lines.slice(i + 1, end) : null;
      if (tex) {
        const ticks = tex.some((one) => one.includes("```")) ? "`````" : "```";
        out.push(`${before}${ticks}math`, ...tex, `${under}${ticks}`);
        if (!single) i = end;
        continue;
      }
    }
    out.push(inLine(line));
  }
  return out.join("\n");
}
