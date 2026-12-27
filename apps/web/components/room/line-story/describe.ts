import { LINE_STORY_LIMITS, type LineStory, type LineStoryMoment } from "@codechatter/contracts";
import type { WrittenRange } from "@codechatter/workspace-model";

/**
 * The story of some lines ("Why is this code here?") in words: which lines a moment wrote and
 * what it wrote on the others, the names in the code to look for in chat, and the question for
 * the AI. No editor and no network here (describe.test.ts).
 */

/** The lines asked about, as they were when asked. */
export type AskedLines = { path: string; fromLine: number; toLine: number; text: string; ranges: WrittenRange[] };

export const lineRange = (from: number, to: number) => (from === to ? `line ${from}` : `lines ${from}–${to}`);

export type Wrote = {
  /** Lines it wrote all of (but spaces), as [first, last]. */
  whole: Array<[from: number, to: number]>;
  /** What it wrote on lines others wrote too. */
  parts: Array<{ line: number; texts: string[] }>;
  /** It wrote only spaces and line breaks. */
  spacing: boolean;
};

/** What a moment wrote of the lines. */
export function wroteWhat(asked: AskedLines, wrote: LineStoryMoment["wrote"]): Wrote {
  const starts: number[] = [];
  asked.ranges.reduce((at, [, , length], index) => ((starts[index] = at), at + length), 0);
  const mine = new Uint8Array(asked.text.length);
  for (const [range, from, length] of wrote) {
    const start = (starts[range] ?? Infinity) + from;
    if (start < mine.length) mine.fill(1, start, start + length);
  }
  const whole: Wrote["whole"] = [];
  const parts: Wrote["parts"] = [];
  let at = 0;
  asked.text.split("\n").forEach((line, index) => {
    const number = asked.fromLine + index;
    const written = pieces(line, mine.subarray(at, at + line.length));
    at += line.length + 1;
    if (!written.length) return;
    // All of it when what's left is only spaces.
    const left = line.split("").filter((character, i) => character.trim() && !mine[at - line.length - 1 + i]).length;
    if (left) parts.push({ line: number, texts: written });
    else {
      const last = whole.at(-1);
      if (last && last[1] === number - 1) last[1] = number;
      else whole.push([number, number]);
    }
  });
  return { whole, parts, spacing: !whole.length && !parts.length };
}

/** The runs of marked characters in a line, trimmed; a run of only spaces isn't one. */
function pieces(line: string, marked: Uint8Array): string[] {
  const out: string[] = [];
  let run = "";
  for (let i = 0; i <= line.length; i++) {
    if (i < line.length && marked[i]) run += line[i];
    else {
      if (run.trim()) out.push(run.trim());
      run = "";
    }
  }
  return out;
}

/** "Wrote lines 3–5 and 8", "Wrote this line": the lines a moment wrote all of. */
export function wholeText(whole: Wrote["whole"], asked: Pick<AskedLines, "fromLine" | "toLine">): string {
  const [first] = whole;
  if (!first) return "";
  if (first[0] === asked.fromLine && first[1] === asked.toLine) return asked.fromLine === asked.toLine ? "Wrote this line" : "Wrote all of it";
  const lines = whole.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`));
  const many = whole.length > 1 || first[0] !== first[1];
  return `Wrote ${many ? "lines" : "line"} ${lines.length > 1 ? `${lines.slice(0, -1).join(", ")} and ${lines.at(-1)}` : lines[0]}`;
}

/** Words of programming languages: chat says them about anything. */
const COMMON = new Set(
  "abstract async await boolean break case catch class const continue default delete double elif else enum except export extends extern false final finally float from function global import interface lambda match module namespace none nonlocal null number object override package pass print private protected public raise readonly return self static string struct super switch then this throw throws true type typeof undefined union unsigned using value void volatile while with yield".split(" "),
);

/** The file's name, and the names in the code (longest first: they say the most). */
export function wordsIn(path: string, text: string): string[] {
  const file = path.slice(path.lastIndexOf("/") + 1);
  const names = [...new Set(text.match(/[\p{L}_$][\p{L}\p{N}_$]{3,59}/gu) ?? [])].filter((name) => !COMMON.has(name.toLowerCase())).sort((a, b) => b.length - a.length);
  return [...new Set([file, ...names])].filter((word) => word.length >= 3 && word.length <= 80).slice(0, LINE_STORY_LIMITS.words);
}

/** Who a moment is by, in words. */
export function writerOf(moment: Pick<LineStoryMoment, "kind" | "by">): string {
  if (moment.kind === "start") return "Here from the start";
  if (moment.kind === "program") return "A program in the sandbox";
  if (moment.kind === "unknown") return "Not known";
  return moment.by?.name ?? "A deleted account";
}

const QUESTION = 3500;

/** The question for the AI, with what's known. The code itself goes with the selection. */
export function questionFor(asked: AskedLines, story: LineStory, comments: Array<{ by: string; text: string }>, when: (at: number) => string): string {
  const known: string[] = [];
  for (const moment of story.moments) {
    const wrote = wroteWhat(asked, moment.wrote);
    const what = wrote.spacing ? "changed only the spacing" : [wholeText(wrote.whole, asked).toLowerCase(), ...wrote.parts.slice(0, 5).map((part) => `wrote ${part.texts.slice(0, 4).map((text) => `\`${text.slice(0, 80)}\``).join(" and ")} on line ${part.line}`)].filter(Boolean).join(", ");
    known.push(moment.kind === "start" ? `- From the start of the project: ${what}.` : `- ${when(moment.from)}, ${writerOf(moment)}${moment.withAi ? " (accepting an AI's change)" : ""}: ${what}.`);
    for (const said of moment.chat) known.push(`  - In chat, ${said.by} at ${when(said.at)}: "${said.text.replace(/\s+/g, " ")}"`);
  }
  for (const comment of comments) known.push(`- A comment on the code, by ${comment.by}: "${comment.text.replace(/\s+/g, " ").slice(0, 280)}"`);
  const start = `Why is this code here? It's ${lineRange(asked.fromLine, asked.toLine)} of ${asked.path}. What the room's history says:\n`;
  const end = "\n\nSay in a few sentences why it's most likely there and what would break without it. Say what the history shows and what you're guessing.";
  let facts = known.join("\n");
  if (start.length + facts.length + end.length > QUESTION) facts = `${facts.slice(0, QUESTION - start.length - end.length - 2)}\n…`;
  return start + facts + end;
}
