import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

/**
 * An answer's body, to read later than now. Node cancels the body of an answer that nothing refers to any more if nobody has begun to read it, which
 * then looks like an answer with nothing in it. Taking hold of it at once stops that.
 */
export const heldBody = (answer: Response): Readable => (answer.body ? Readable.fromWeb(answer.body as WebReadableStream) : Readable.from([]));
