/** The AI's room summary as a chat message: a line saying what it is, then the summary in the plain text the chat shows (code kept), within the chat's length. */
import { MAX_MESSAGE_LENGTH } from "@codechatter/contracts";

const CUT = "\n…\n(Cut to fit the chat.)";
const FENCE = /^\s*(`{3,}|~{3,})/;

/** Markdown outside code, as plain lines. The chat draws ``` blocks and `inline code`, and nothing else. */
function plainLine(line: string): string {
  const code: string[] = [];
  // Inline code is put aside first: `**kwargs` isn't bold.
  const text = line.replace(/(`+)(?!`)(.*?[^`])\1(?!`)/g, (whole) => `\u0000${code.push(whole) - 1}\u0000`);
  return text
    .replace(/^(\s*)#{1,6}\s+(.*?)\s*#*\s*$/, "$1$2")
    .replace(/^(\s*)>\s?/, "$1")
    .replace(/^(\s*)[*+]\s+/, "$1- ")
    .replace(/^\s*([-*_])(?:\s*\1){2,}\s*$/, "")
    .replace(/!?\[([^\]]*)\]\((\S+?)(?:\s+"[^"]*")?\)/g, (_, label: string, url: string) => (!label || label === url ? url : `${label} (${url})`))
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(?<![\w*])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![\w*])/g, "$1")
    .replace(/(?<!\w)_(?=[^\s_])(.+?)(?<=[^\s_])_(?!\w)/g, "$1")
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "$1")
    .replace(/\u0000(\d+)\u0000/g, (_, index: string) => code[Number(index)]!);
}

export function plainSummary(markdown: string): string {
  let fence: string | null = null;
  const lines: string[] = [];
  for (const line of markdown.replace(/\r\n?/g, "\n").replace(/\u0000/g, "").split("\n")) {
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) {
        fence = null;
        lines.push("```");
      } else lines.push(line);
      continue;
    }
    if (mark) {
      fence = mark;
      lines.push(`\`\`\`${line.trim().slice(mark.length).trim()}`);
      continue;
    }
    const text = plainLine(line).trimEnd();
    // One blank line between paragraphs is enough; code keeps all of its own.
    if (text || lines.at(-1)) lines.push(text);
  }
  // An answer that stopped inside a block: close it, or the rest of the chat message would be code.
  if (fence) lines.push("```");
  return lines.join("\n").trim();
}

/** "Room summary, last hour, asked by Ana", then the summary. `period` is the window's label ("Last hour"). */
export function summaryMessage(markdown: string, { period, name }: { period?: string | undefined; name: string }): { body: string; cut: boolean } {
  const first = ["Room summary", ...(period ? [period.toLowerCase()] : []), `asked by ${name.replace(/\s+/g, " ").trim()}`].join(", ");
  const whole = `${first}\n\n${plainSummary(markdown)}`;
  if (whole.length <= MAX_MESSAGE_LENGTH) return { body: whole, cut: false };
  const close = "\n```";
  let kept = whole.slice(0, MAX_MESSAGE_LENGTH - CUT.length - close.length);
  // Back to the end of a line, unless that would lose a lot of one very long line.
  const lineEnd = kept.lastIndexOf("\n");
  if (lineEnd > kept.length - 400) kept = kept.slice(0, lineEnd);
  else if (/[\uD800-\uDBFF]$/.test(kept)) kept = kept.slice(0, -1);
  const open = kept.split("\n").filter((line) => line.startsWith("```")).length % 2 === 1;
  return { body: `${kept.trimEnd()}${open ? close : ""}${CUT}`, cut: true };
}
