/** What a room template is made of. */

/** A starter file; `tests` pre-fills the Tests tab for it (input and expected output). */
export type TemplateFile = { path: string; content: string; tests?: Array<{ input: string; expected: string }> };

export const lines = (...rows: string[]) => rows.join("\n") + "\n";
