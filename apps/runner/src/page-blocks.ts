/**
 * Run for a code block on one of the room's Docs pages. The browser says which block, never what's in it: the code is read here from the shared
 * page, so what runs is what everyone in the room can see. It's written to the sandbox's /tmp, beside the room's files and never among them.
 */
import { signServiceToken } from "@codechatter/auth/service-token";
import { blockLanguage, RUN_BLOCK_MAX_BYTES, type RunBlock } from "@codechatter/contracts";
import { roomDocName } from "@codechatter/workspace-model";
import { codeBlocksById } from "@codechatter/workspace-model/docs/fragment";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

import { Collector, ended } from "./databases.js";
import { JAIL } from "./plans.js";
import { RunError } from "./runs.js";
import { exitCodeOnceEnded, type RoomSandbox } from "./sandbox.js";
import { waitForEdits } from "./state-vector.js";

const SYNC_MS = 10_000;
/** One folder is enough: a room runs one thing at a time. */
const FOLDER = "/tmp/cc-doc";

export type BlockCode = { code: string; /** What the sandbox calls it, for its language: snippet.py. */ name: string; upToDate: boolean };

/** Which code a page's block is to run, or why it can't. */
export function codeToRun(page: Y.Doc, id: string): { code: string; name: string } {
  const [block, another] = codeBlocksById(page.getXmlFragment("content"), id);
  if (!block) throw new RunError("That code isn't on the page any more.");
  if (another) throw new RunError("This page has two copies of that code. Change either of them, then run it again.");
  const language = blockLanguage(block.language);
  if (!language) throw new RunError("Choose the code's language first.");
  if (!block.code.trim()) throw new RunError("There's no code in it yet.");
  if (Buffer.byteLength(block.code) > RUN_BLOCK_MAX_BYTES) throw new RunError(`Code on a page can be up to ${RUN_BLOCK_MAX_BYTES / 1024} KB. Put it in a file and run that.`);
  return { code: block.code, name: `snippet.${language.extension}` };
}

/** Opens the page for a moment, waits for the sender's last edits, and reads the block. */
export async function readPageBlock(options: { collabUrl: string; secret: string; roomId: string; block: RunBlock; stateVector: string }): Promise<BlockCode> {
  const name = roomDocName(options.roomId, "page", options.block.page);
  const doc = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({ url: options.collabUrl, WebSocketPolyfill: WebSocket as never });
  const provider = new HocuspocusProvider({ websocketProvider: socket, name, document: doc, token: () => signServiceToken(options.secret, { aud: "collab", sub: name }, 300) });
  let timer: NodeJS.Timeout | undefined;
  try {
    const synced = new Promise<void>((resolve, reject) => {
      provider.on("synced", () => resolve());
      timer = setTimeout(() => reject(new RunError("The page couldn't be read. Try again.")), SYNC_MS);
    });
    provider.attach();
    await synced;
    const upToDate = await waitForEdits(doc, options.stateVector);
    return { ...codeToRun(doc, options.block.id), upToDate };
  } finally {
    clearTimeout(timer);
    provider.destroy();
    socket.destroy();
    doc.destroy();
  }
}

/** Puts the code in the sandbox, in place of the last block's. Programs in it start in the room's folder and can import its modules. */
export async function placeBlock(sandbox: RoomSandbox, { code, name }: Pick<BlockCode, "code" | "name">): Promise<{ file: string; before: string }> {
  const bytes = Buffer.from(code.endsWith("\n") ? code : `${code}\n`, "utf8");
  // The exec's stdin can't be closed on its own on every Docker, so the code is read by its size. $1 is that, $2 the file's name.
  const script = `umask 002; rm -rf ${FOLDER} && mkdir -p ${FOLDER} && ln -s /workspace/node_modules ${FOLDER}/node_modules && head -c "$1" > "${FOLDER}/$2"`;
  const handle = await sandbox.exec([JAIL, "sh", "-c", script, "cc-doc", String(bytes.length), name], { tty: false, stdin: true });
  const stderr = new Collector(4 * 1024);
  handle.demux(new Collector(1024), stderr);
  const finished = ended(handle.stream);
  handle.stream.write(bytes);
  await finished;
  const exit = await exitCodeOnceEnded(handle);
  handle.stream.destroy();
  if (exit !== 0) throw new RunError(`The code couldn't be put in the sandbox: ${stderr.text().trim().slice(0, 300) || `exit code ${exit}`}`);
  return { file: `${FOLDER}/${name}`, before: 'PYTHONPATH="/workspace${PYTHONPATH:+:$PYTHONPATH}"; export PYTHONPATH; ' };
}
