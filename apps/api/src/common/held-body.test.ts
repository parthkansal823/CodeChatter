import { describe, expect, it } from "vitest";

import { heldBody } from "./held-body.js";

describe("an answer read later", () => {
  it("is held from the start, so it isn't cancelled meanwhile", async () => {
    const answer = new Response("one two");
    const body = heldBody(answer);
    expect(answer.body!.locked).toBe(true);
    let text = "";
    for await (const chunk of body) text += Buffer.from(chunk as Uint8Array).toString();
    expect(text).toBe("one two");
  });
});
