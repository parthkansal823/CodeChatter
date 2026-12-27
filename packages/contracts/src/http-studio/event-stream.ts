/** Server-sent events (text/event-stream) as they arrive in pieces, read the way the HTML standard says, with a limit on what one event may hold. */

export type ServerEvent = { event: string; data: string; id: string };

/** The most characters one event, or one line of it, may have: a line that never ends would otherwise fill the page. */
export const EVENT_MAX_CHARS = 1024 * 1024;

export class EventStreamParser {
  private rest = "";
  private data: string[] = [];
  private size = 0;
  private event = "";
  /** The last id the stream gave: it stays for the events after it, as in a browser. */
  private id = "";
  private started = false;
  /** The wait before coming back that the server asked for, in milliseconds. */
  retry: number | null = null;
  /** Lines or events left out for being longer than EVENT_MAX_CHARS. */
  tooLong = 0;
  private skipping = false;

  /** The events that this piece of text finishes. */
  push(text: string): ServerEvent[] {
    if (!this.started && text) {
      this.started = true;
      text = text.replace(/^\uFEFF/, "");
    }
    const out: ServerEvent[] = [];
    let buffer = this.rest + text;
    for (;;) {
      const end = buffer.search(/[\r\n]/);
      if (end === -1) break;
      // A \r at the very end may be half of \r\n.
      if (buffer[end] === "\r" && end === buffer.length - 1) break;
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + (buffer[end] === "\r" && buffer[end + 1] === "\n" ? 2 : 1));
      if (this.skipping) this.skipping = false;
      else this.line(line, out);
    }
    if (buffer.length > EVENT_MAX_CHARS) {
      if (!this.skipping) this.tooLong += 1;
      this.skipping = true;
      buffer = buffer.endsWith("\r") ? "\r" : "";
    }
    this.rest = buffer;
    return out;
  }

  private line(line: string, out: ServerEvent[]): void {
    if (line === "") {
      if (this.data.length) out.push({ event: this.event || "message", data: this.data.join("\n"), id: this.id });
      this.data = [];
      this.size = 0;
      this.event = "";
      return;
    }
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "data") {
      this.size += value.length + 1;
      if (this.size <= EVENT_MAX_CHARS) this.data.push(value);
      else if (this.size - value.length - 1 <= EVENT_MAX_CHARS) this.tooLong += 1;
    } else if (field === "event") this.event = value;
    else if (field === "id" && !value.includes("\0")) this.id = value;
    else if (field === "retry" && /^\d+$/.test(value)) this.retry = Number(value);
  }
}
