/** Turns a formula written in LaTeX into what's shown, with KaTeX. Nothing a formula says can add a link, load a picture or run anything. */
import katex from "katex";

export type DrawnMaths = { html: string } | { problem: string };

const LONGEST = 10_000;

/** KaTeX's reason in plain words: "Expected '}', got 'EOF'" says little to someone writing a formula. */
function reasonFor(raw: string): string {
  const unknown = /^Undefined control sequence: (.+)$/.exec(raw)?.[1];
  if (unknown) return `${unknown} isn't a command that can be drawn here.`;
  const [, wanted, found] = /^Expected '(.+)', got '(.+)'$/.exec(raw) ?? [];
  if (found === "EOF") return `It ends too early: ${wanted} is missing.`;
  if (wanted === "EOF") return `${found} doesn't belong here.`;
  if (wanted) return `There's ${found} where ${wanted} should be.`;
  if (/^Unexpected end of input/.test(raw)) return "It ends too early: a } is missing.";
  if (/^Expected & or/.test(raw)) return "It ends too early: \\end is missing.";
  if (/^Double (super|sub)script/.test(raw)) return `Two ${/super/.test(raw) ? "powers (^)" : "indexes (_)"} in a row: put braces around one of them.`;
  if (/^Too many expansions/.test(raw)) return "A command in it never ends.";
  if (/^Can't use function '\$'/.test(raw)) return "Leave out the $ signs: it's a formula already.";
  return raw.endsWith(".") ? raw : `${raw}.`;
}

export function drawMaths(tex: string, block: boolean): DrawnMaths {
  if (tex.length > LONGEST) return { problem: "It's too long to draw." };
  let refused = "";
  // Asked about each command that makes a link, loads a picture or sets a class or style: always no.
  const trust = ({ command }: { command: string }) => {
    refused = command;
    return false;
  };
  try {
    // Two forms: one to look at, and MathML for screen readers.
    const html = katex.renderToString(tex, { displayMode: block, throwOnError: true, trust, strict: "ignore", maxSize: 20, maxExpand: 500 });
    return refused ? { problem: reasonFor(`Undefined control sequence: ${refused}`) } : { html };
  } catch (error) {
    return { problem: reasonFor(error instanceof katex.ParseError ? error.rawMessage : "This formula can't be drawn.") };
  }
}
