/**
 * Which paths a glob names: `**` any folders, `*` and `?` within a name, `{a,b}` either. People write these patterns and the API tries them on every
 * file that changes, so a path is followed through the pattern once, letter by letter. As a regular expression, `*a*a*a*a*a*b` on a long name would
 * hold the whole server for minutes.
 */

/** A step takes one character ("name": any but a slash; "any": any at all) and goes to `next`; `also` are the steps it may go on to without one. */
type Step = { takes: string | "name" | "any" | null; next: number; also: number[] };

const compiled = new Map<string, Step[]>();

function compile(glob: string): Step[] {
  const kept = compiled.get(glob);
  if (kept) return kept;
  const text = glob.trim().replace(/^\.?\//, "");
  const steps: Step[] = [];
  const add = (takes: Step["takes"], next = steps.length + 1): Step => {
    const step = { takes, next, also: [] };
    steps.push(step);
    return step;
  };
  /** A step that stays where it is for as many characters as it likes, or goes on. */
  const repeat = (takes: "name" | "any") => add(takes, steps.length).also.push(steps.length);
  // A letter that's also the name of a kind of step can't be taken for one: those are longer than a letter.
  const character = (char: string) => (char === "*" ? repeat("name") : char === "?" ? add("name") : add(char));

  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "*" && text[i + 1] === "*") {
      if (text[i + 2] === "/") {
        // Any folders, or none: past it at once, or after a slash.
        const start = add(null);
        repeat("any");
        add("/");
        start.also.push(steps.length - 2, steps.length);
        i += 2;
      } else {
        repeat("any");
        i += 1;
      }
    } else if (char === "{" && text.indexOf("}", i) > 0) {
      const close = text.indexOf("}", i);
      const start = add(null);
      const ends: Step[] = [];
      for (const part of text.slice(i + 1, close).split(",")) {
        start.also.push(steps.length);
        for (const each of part) character(each);
        ends.push(add(null));
      }
      for (const end of ends) end.also.push(steps.length);
      i = close;
    } else character(char);
  }
  if (compiled.size > 500) compiled.clear();
  compiled.set(glob, steps);
  return steps;
}

export function matchesGlob(glob: string, path: string): boolean {
  const steps = compile(glob);
  // Each step is in `at` once however many ways lead to it: that's what keeps this from growing with the pattern's stars.
  let at = new Set<number>();
  const reach = (into: Set<number>, first: number) => {
    const next = [first];
    while (next.length) {
      const step = next.pop()!;
      if (into.has(step)) continue;
      into.add(step);
      next.push(...(steps[step]?.also ?? []));
    }
  };
  reach(at, 0);
  for (let i = 0; i < path.length && at.size; i++) {
    const char = path[i]!;
    const after = new Set<number>();
    for (const each of at) {
      const step = steps[each];
      if (!step || step.takes === null) continue;
      if (step.takes === "any" || (step.takes === "name" ? char !== "/" : step.takes === char)) reach(after, step.next);
    }
    at = after;
  }
  return at.has(steps.length);
}
