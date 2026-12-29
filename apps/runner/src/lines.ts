import { Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

import { log } from "./log.js";

/** A line is one event; a step that read a big file can be a long one. Past this it's dropped, not kept in memory. */
const MAX_LINE = 4 * 1024 * 1024;

/**
 * Whole lines out of a stream of bytes from a sandbox. Whatever runs there can write what it likes: a line that never ends isn't kept, and one that
 * can't be used doesn't end the runner, which every room shares.
 */
export class Lines extends Writable {
  private readonly decoder = new StringDecoder("utf8");
  private rest = "";
  private skipping = false;

  constructor(
    private readonly onLine: (line: string) => void,
    private readonly options: { max?: number; onDropped?: () => void } = {},
  ) {
    super();
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void): void {
    const parts = this.decoder.write(chunk).split("\n");
    for (const [index, part] of parts.entries()) {
      if (!this.skipping) this.rest += part;
      if (this.rest.length > (this.options.max ?? MAX_LINE)) {
        this.rest = "";
        this.skipping = true;
        this.use(() => this.options.onDropped?.());
      }
      if (index === parts.length - 1) break;
      if (!this.skipping && this.rest.trim()) this.use(() => this.onLine(this.rest));
      this.rest = "";
      this.skipping = false;
    }
    done();
  }

  private use(work: () => void): void {
    try {
      work();
    } catch (error) {
      log.error("a line from a sandbox couldn't be used", error);
    }
  }
}
