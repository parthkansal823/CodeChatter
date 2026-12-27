import assert from "node:assert/strict";
import { test } from "node:test";

import { writtenRanges } from "@codechatter/workspace-model";
import * as Y from "yjs";

import { AI_ORIGIN } from "../tools/ai/ai-edit";
import { noteAiEdits } from "./ai-edits";

test("says which characters the AI wrote, and nothing about what anyone typed", () => {
  const doc = new Y.Doc();
  doc.clientID = 7;
  const text = doc.getText("t");
  const sent: Array<Record<string, unknown>> = [];
  const stop = noteAiEdits(doc, { sendStateless: (payload: string) => void sent.push(JSON.parse(payload)) });
  text.insert(0, "a + b");
  doc.transact(() => {
    text.delete(2, 1);
    text.insert(2, "-");
    text.insert(5, " # less");
  }, AI_ORIGIN);
  assert.equal(text.toString(), "a - b # less");
  assert.deepEqual(sent, [{ type: "ai-edit", client: 7, clock: 5, length: 8 }]);
  const [, minus, , comment] = writtenRanges(text, 0, text.length);
  assert.deepEqual([minus, comment], [[7, 5, 1], [7, 6, 7]], "the same characters collab is asked about later");

  doc.transact(() => text.delete(0, 2), AI_ORIGIN);
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  other.getText("t").insert(0, "theirs");
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(other), AI_ORIGIN);
  assert.equal(sent.length, 1, "a change that writes nothing, or that came from someone else, isn't noted");
  stop();
  doc.transact(() => text.insert(0, "x"), AI_ORIGIN);
  assert.equal(sent.length, 1);
});
