/** An AI diagram's text: the Mermaid code read out of the answer, what to ask when it doesn't draw, and what to call its file. */

const TYPES = /^(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|journey|mindmap|timeline|gitGraph|quadrantChart|requirementDiagram|C4\w+|block(?:-beta)?|sankey(?:-beta)?|xychart(?:-beta)?|architecture(?:-beta)?)\b/;

/** Its first line that isn't a comment, a directive or front matter says what kind it is. */
const startsADiagram = (code: string) => TYPES.test(code.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/^(?:\s*%%[^\n]*\n)+/, "").trimStart());

/** The diagram in an answer, with whatever was said around it left out; null when there isn't one. Works on half an answer too, as it streams. */
export function diagramFrom(answer: string): string | null {
  const text = answer.replace(/\r\n?/g, "\n");
  const blocks = [...text.matchAll(/^[ \t]*(`{3,}|~{3,})[ \t]*([\w-]*)[^\n]*\n([\s\S]*?)(?:^[ \t]*\1[ \t]*$|$(?![\s\S]))/gm)].map((match) => ({ language: match[2]!.toLowerCase(), code: match[3]!.trim() }));
  // A model may forget the word "mermaid" on the block, or the block.
  const found = blocks.find((block) => block.language === "mermaid" && block.code) ?? blocks.find((block) => startsADiagram(block.code));
  if (found) return found.code;
  return blocks.length === 0 && startsADiagram(text.trim()) ? text.trim() : null;
}

/** The one follow-up when a diagram doesn't draw. */
export function repairQuestion(problem: { message: string; line: number | null } | null): string {
  if (!problem) return "There was no Mermaid diagram in that answer. Reply with only the diagram, in one ```mermaid block.";
  return `Mermaid couldn't draw that${problem.line ? ` (line ${problem.line})` : ""}: ${problem.message}\nFix it and reply with the whole diagram again, in one \`\`\`mermaid block. Put any label with punctuation in double quotes.`;
}

/** "diagrams/user-signs-up.mmd" from the words asked with, or the file it's of; numbered when that's taken. Never over another file. */
export function diagramPath(from: string, taken: (path: string) => boolean): string {
  const words = from.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  let name = "";
  for (const word of words.slice(0, 6)) {
    if (name.length + word.length > 40) break;
    name += (name && "-") + word;
  }
  name ||= words[0]?.slice(0, 40) || "diagram";
  for (let n = 1; ; n++) {
    const path = `diagrams/${name}${n === 1 ? "" : `-${n}`}.mmd`;
    if (!taken(path)) return path;
  }
}
