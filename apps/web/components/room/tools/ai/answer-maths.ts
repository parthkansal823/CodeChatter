/**
 * The formulas in an AI's answer, ready to be drawn (components/maths). Besides $a^2$ and $$, many models write \(a^2\) and \[a^2\], which
 * Markdown would show as brackets. Only answers are read that way: in a README, \( is a bracket somebody escaped.
 */
import { MATHS_CLOSE, MATHS_OPEN, mathsAsCode } from "@codechatter/workspace-model/docs/maths";

/** Said about the signs themselves, as when explaining a pattern: "escape \( and \)". */
const NOT_MATHS = /^[\s.,;/|&]*(?:(?:and|or)[\s.,;/|&]*)?$/i;

/** Lines in one formula. An end isn't looked for further on. */
const LONGEST = 100;

const codeSpan = (tex: string) => {
  // A code span is closed by as many backticks as opened it.
  const ticks = "`".repeat(Math.max(0, ...(tex.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  return `${ticks}${MATHS_OPEN}${tex.trim()}${MATHS_CLOSE}${ticks}`;
};

/** A line's \(…\), and any \[…\] with words around it. What's in code stays code. */
const inLine = (line: string) =>
  line.replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)|(?<!\\)\\\((.{1,1000}?)(?<!\\)\\\)|(?<!\\)\\\[(.{1,1000}?)(?<!\\)\\\]/g, (whole, ticks: string | undefined, round: string | undefined, square: string | undefined) => {
    const tex = round ?? square ?? "";
    return ticks || NOT_MATHS.test(tex) ? whole : codeSpan(tex);
  });

/** An answer's Markdown with every formula as code, as mathsAsCode() makes it. One that hasn't all been written yet stays as it is. */
export function answerMaths(answer: string): string {
  // Nearly every answer has none, and one is read again with each word that arrives.
  if (!/\\[([]/.test(answer)) return answer.includes("$") ? mathsAsCode(answer) : answer;
  const lines = answer.split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    // Quotes and lists can be before a fence or a formula: "> ```" and "- \[".
    const [, before = "", opened = "", rest = ""] = /^((?:[ \t]*(?:>|[-*+]|\d{1,9}[.)])(?=\s))*[ \t]*)(`{3,}|~{3,}|\\\[)?(.*)$/.exec(line) ?? [];
    if (fence) {
      if (opened[0] === fence[0] && opened.length >= fence.length && !rest.trim()) fence = null;
      out.push(line);
      continue;
    }
    if (opened && opened !== "\\[" && !(opened[0] === "`" && rest.includes("`"))) {
      fence = opened;
      out.push(line);
      continue;
    }
    if (opened === "\\[") {
      // Up to the line that ends with \], but not past an empty one or into code: a formula has neither.
      let end = i;
      while (end < lines.length && end - i < LONGEST && !/(?<!\\)\\\]/.test(end === i ? rest : lines[end]!) && !(end > i && /^[>\s]*(?:$|`{3}|~{3})/.test(lines[end]!))) end += 1;
      const last = end === i ? rest : (lines[end] ?? "");
      const closing = /^(.*?)(?<!\\)\\\]([\s.,;:]*)$/.exec(last);
      if (closing) {
        const under = before.replace(/[^>\s]/g, " ");
        const tex = (end === i ? [closing[1]!] : [rest, ...lines.slice(i + 1, end).map((one) => one.replace(/^[>\s]*/, "")), closing[1]!.replace(/^[>\s]*/, "")]).map((one) => one.trim()).filter(Boolean);
        if (tex.length) {
          out.push(`${before}\`\`\`math`, ...tex.map((one) => `${under}${one}`), `${under}\`\`\``);
          i = end;
          continue;
        }
      }
    }
    out.push(inLine(line));
  }
  return mathsAsCode(out.join("\n"));
}
