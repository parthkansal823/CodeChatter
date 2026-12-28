/** Waiting for someone's newest edits: a run sends what its sender's browser has, and starts once the runner's copy has it too. */
import * as Y from "yjs";

/** True once the document has every edit in the state vector (base64); false if they don't come in time. */
export function waitForEdits(doc: Y.Doc, stateVectorBase64: string, timeoutMs = 4000): Promise<boolean> {
  if (!stateVectorBase64) return Promise.resolve(true);
  let wanted: Map<number, number>;
  try {
    wanted = Y.decodeStateVector(Buffer.from(stateVectorBase64, "base64"));
  } catch {
    return Promise.resolve(true);
  }
  const hasAll = () => {
    const mine = Y.decodeStateVector(Y.encodeStateVector(doc));
    for (const [client, clock] of wanted) if ((mine.get(client) ?? 0) < clock) return false;
    return true;
  };
  if (hasAll()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onUpdate = () => {
      if (!hasAll()) return;
      clearTimeout(timer);
      doc.off("update", onUpdate);
      resolve(true);
    };
    const timer = setTimeout(() => {
      doc.off("update", onUpdate);
      resolve(false);
    }, timeoutMs);
    doc.on("update", onUpdate);
  });
}
