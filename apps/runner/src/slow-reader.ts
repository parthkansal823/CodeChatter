/**
 * What's sent to someone who isn't reading it waits in this process's memory, which is every room's. A program can print without end, and be sent
 * more than it reads, so neither goes faster than it's taken.
 */
import type { Readable, Writable } from "node:stream";
import WebSocket from "ws";

/** What may wait for one person before their program is held back, as with any slow terminal, or for a program before whoever types is. */
const HOLD_AT = 1024 * 1024;
/** What may wait for someone who can't be waited for, as others get it too. */
export const LET_GO_AT = 32 * 1024 * 1024;
/** A program that hasn't read for this long, with so much waiting, isn't going to. */
const STUCK_MS = 2 * 60_000;

/** Sends a program's output, and has the program wait while too much of it is on its way. */
export function sendOutput(ws: WebSocket, output: Readable, chunk: Buffer): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(chunk, { binary: true }, () => {
    if (output.isPaused() && ws.bufferedAmount < HOLD_AT / 2) output.resume();
  });
  if (ws.bufferedAmount > HOLD_AT) output.pause();
}

/** Sends one of many people a message. Whoever isn't taking them any more is let go: they can open it again. */
export function sendOrLetGo(ws: WebSocket, message: string): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(message);
  if (ws.bufferedAmount > LET_GO_AT) ws.terminate();
}

/** Gives a program what someone sends it, and has them wait while it isn't reading. */
export function sendInput(ws: WebSocket, program: Writable, data: string | Buffer, stuckMs = STUCK_MS): void {
  if (program.destroyed) return;
  program.write(data);
  if (program.writableLength < HOLD_AT || ws.isPaused) return;
  ws.pause();
  // Held back, we wouldn't hear that they've gone either.
  const stuck = setTimeout(() => ws.terminate(), stuckMs);
  const goOn = () => {
    clearTimeout(stuck);
    program.off("drain", goOn);
    program.off("close", goOn);
    ws.resume();
  };
  program.on("drain", goOn);
  program.on("close", goOn);
}
