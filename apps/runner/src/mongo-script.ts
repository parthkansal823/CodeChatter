/**
 * MongoDB queries as people write them: several statements, comments and all. mongosh
 * prints only a script's last value, and can't print a cursor, so the last statement has
 * to be told from the ones before it (`splitScript`) to be read and shown.
 */

/** Statements that have no value of their own to show. */
const NO_VALUE = /^(?:const|let|var|function|async\s+function|class|if|for|while|do|switch|try|throw|return|use|show|\{)(?![\w$])/;
/** A line starting with one of these goes on with the line before it. */
const CONTINUES = /^(?:[.,)\]}?:&|=<>+*/%^([`-]|(?:else|catch|finally|instanceof|in)\b)/;
/** A line ending with one of these isn't finished. */
const UNFINISHED = /(?:[.,([{?:&|=<>+*/%^!~-]|\b(?:else|do|return|typeof|new|await|in|of|instanceof))$/;
/** `if (…)`, `for (…)` or `while (…)` with its body still to come on the next line. */
const HEADER = /^(?:if|for|while)\s*\(/;

/** The script without comments, cut at the end of each statement. Strings, templates and patterns are kept whole. */
export function statements(code: string): string[] {
  const found: string[] = [];
  let current = "";
  let depth = 0;
  const end = () => {
    if (current.trim()) found.push(current.trim());
    current = "";
  };
  for (let i = 0; i < code.length; i++) {
    const char = code[i]!;
    const next = code[i + 1];
    if (char === "/" && next === "/") {
      while (i + 1 < code.length && code[i + 1] !== "\n") i++;
      continue;
    }
    if (char === "/" && next === "*") {
      const close = code.indexOf("*/", i + 2);
      i = close < 0 ? code.length : close + 1;
      current += " ";
      continue;
    }
    const pattern = char === "/" && /(?:^|[(,=:[!&|?{};+]|\b(?:return|typeof))$/.test(current.trimEnd());
    if (char === '"' || char === "'" || char === "`" || pattern) {
      const from = i;
      let inClass = false;
      for (i++; i < code.length; i++) {
        if (code[i] === "\\") i++;
        else if (pattern && code[i] === "[") inClass = true;
        else if (pattern && code[i] === "]") inClass = false;
        else if (code[i] === char && !inClass) break;
        else if (code[i] === "\n" && char !== "`") break; // unfinished: mongosh says so
      }
      current += code.slice(from, i + 1);
      continue;
    }
    if ("([{".includes(char)) depth++;
    if (")]}".includes(char)) depth = Math.max(0, depth - 1);
    if (char === ";" && depth === 0) {
      end();
      continue;
    }
    if (char === "\n" && depth === 0) {
      const line = current.trim();
      const rest = code.slice(i + 1).replace(/^(?:\s+|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, "");
      if (line && !CONTINUES.test(rest) && !UNFINISHED.test(line) && !(HEADER.test(line) && line.endsWith(")"))) {
        end();
        continue;
      }
    }
    current += char;
  }
  end();
  return found;
}

/** What runs first, and the last statement when it has a value to show. */
export function splitScript(code: string): { before: string[]; last: string | null } {
  const all = statements(code);
  const last = all.at(-1);
  if (last === undefined || NO_VALUE.test(last)) return { before: all, last: null };
  return { before: all.slice(0, -1), last };
}
