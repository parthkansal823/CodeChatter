/** The code read out of an AI's answer about a design, and the page that shows it without running anything. */

export type Target = "html" | "react";
/** `whole`: false when the answer stops partway through the code. */
export type Answered = { code: string; whole: boolean };

const LANGUAGES: Record<Target, RegExp> = { html: /^(?:html?|xhtml)$/i, react: /^(?:[jt]sx?|javascript|typescript|react|javascriptreact|typescriptreact)$/i };
const LOOKS_LIKE: Record<Target, RegExp> = {
  html: /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype|html|head|body|style|main|div|section|header|nav|article|form|button)\b/i,
  react: /^\s*(?:["']use client["'];?\s*)?(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*(?:import\s|export\s|const\s+\w+\s*=|(?:async\s+)?function\s+\w+)/,
};

type Block = { language: string; code: string; whole: boolean };

function blocksIn(text: string): Block[] {
  const blocks: Block[] = [];
  let open: { fence: string; language: string; lines: string[] } | null = null;
  for (const line of text.split("\n")) {
    const fence = /^[ \t]*(`{3,}|~{3,})[ \t]*([\w+-]*)/.exec(line);
    if (open) {
      if (fence?.[1]!.startsWith(open.fence) && !fence[2]) {
        blocks.push({ language: open.language, code: open.lines.join("\n"), whole: true });
        open = null;
      } else open.lines.push(line);
    } else if (fence) open = { fence: fence[1]!, language: fence[2]!, lines: [] };
  }
  if (open) blocks.push({ language: open.language, code: open.lines.join("\n"), whole: false });
  return blocks.filter((block) => block.code.trim());
}

/** The code in an answer, without what was said around it; null when there's none. Works on half an answer too, as it streams. */
export function codeFrom(answer: string, target: Target): Answered | null {
  const text = answer.replace(/\r\n?/g, "\n");
  const blocks = blocksIn(text);
  // A model may leave the language off the block, or the block off the code.
  const found = blocks.find((block) => LANGUAGES[target].test(block.language)) ?? blocks.find((block) => LOOKS_LIKE[target].test(block.code));
  if (found) {
    const code = target === "html" ? withStyles(found.code, blocks) : found.code;
    return { code: code.replace(/^\n+|\s+$/g, ""), whole: found.whole };
  }
  return blocks.length === 0 && LOOKS_LIKE[target].test(text) ? { code: text.trim(), whole: true } : null;
}

/** One file is what gets saved: CSS given in a block of its own goes into the page. */
function withStyles(html: string, blocks: Block[]): string {
  const css = blocks.filter((block) => /^css$/i.test(block.language)).map((block) => block.code.trim());
  if (css.length === 0 || /<style\b/i.test(html)) return html;
  const style = `<style>\n${css.join("\n")}\n</style>\n`;
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, () => `${style}</head>`) : style + html;
}

/** Tags that load, run or lead somewhere. Fetching a name (<link rel="dns-prefetch">) isn't something the policy below stops, so they go. */
const ACTIVE = "(?:script|link|meta|base|iframe|frame|frameset|object|embed|portal|fencedframe)(?![a-z0-9-])";
/** Nothing runs and nothing is fetched. `sandbox=""` on the frame keeps to that too, and gives the page an origin of its own. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'";

/** The page as a frame's srcdoc. Only for an iframe with an empty `sandbox`. */
export function previewDocument(html: string): string {
  const quiet = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(new RegExp(`</?${ACTIVE}[^<>]*>`, "gi"), "")
    // One that was hidden in pieces of another, or never closed: its name is changed, wherever it is.
    .replace(new RegExp(`<(/?)(?=${ACTIVE})`, "gi"), "<$1x-");
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta name="referrer" content="no-referrer">${quiet.replace(/^\s*<!doctype[^>]*>/i, "")}`;
}

/** Whether the page has something the preview leaves out, which whoever saves it should have read. */
export const hasScript = (html: string): boolean => /<script\b|<[a-z][^>]*\son[a-z]+\s*=|\bjavascript:/i.test(html);
