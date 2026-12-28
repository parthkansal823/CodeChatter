import { RUN_BLOCK_MAX_BYTES } from "@codechatter/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";

import { codeToRun } from "./page-blocks.js";
import { RunError } from "./runs.js";

let page: Y.Doc;
const put = (id: string, language: string | null, code: string) => {
  const block = new Y.XmlElement("codeBlock");
  block.insert(0, [new Y.XmlText(code)]);
  block.setAttribute("blockId", id);
  if (language !== null) block.setAttribute("language", language);
  page.getXmlFragment("content").push([block]);
};
beforeEach(() => (page = new Y.Doc()));

describe("which code of a page runs", () => {
  it("is the block's, named for its language", () => {
    put("one", "python", "print(1)");
    put("two", "C++", "int main() {}");
    expect(codeToRun(page, "one")).toEqual({ code: "print(1)", name: "snippet.py" });
    expect(codeToRun(page, "two").name).toBe("snippet.cpp");
  });

  it("isn't guessed: a block that's gone, copied, empty, too long or in no language is refused, and says why", () => {
    put("copy", "python", "print(1)");
    put("copy", "python", "print('not the one you see')");
    put("empty", "python", "  \n");
    put("long", "python", "#".repeat(RUN_BLOCK_MAX_BYTES + 1));
    put("plain", null, "print(1)");
    put("diagram", "mermaid", "graph TD");
    for (const [id, why] of [["gone", /isn't on the page/], ["copy", /two copies/], ["empty", /no code/], ["long", /up to 100 KB/], ["plain", /Choose the code's language/], ["diagram", /Choose the code's language/]] as const) {
      expect(() => codeToRun(page, id), id).toThrow(RunError);
      expect(() => codeToRun(page, id), id).toThrow(why);
    }
  });
});
