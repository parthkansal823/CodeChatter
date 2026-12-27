/** What an event stream or a WebSocket has said so far: the last of it, kept in this page only, with room for so much and no more. */
import { EventStreamParser } from "@codechatter/contracts";

export const LOG_ENTRIES = 1000;
const LOG_CHARS = 5 * 1024 * 1024;
/** Fast streams are drawn a few times a second, not once for each message. */
const DRAW_MS = 100;

export type LiveEntry = {
  n: number;
  at: number;
  /** An event or message that came, one that was sent, or a note of ours. */
  kind: "in" | "out" | "note";
  text: string;
  /** In bytes. */
  size: number;
  binary?: boolean;
  event?: string;
  id?: string;
  /** A sent message as it was written, with its {{variables}}: what's used again or saved, so a secret's value isn't. */
  written?: string;
};

export type LogTotals = { in: number; out: number; bytesIn: number; bytesOut: number };

const byteLength = (text: string) => new TextEncoder().encode(text).length;

export class LiveLog {
  private list: LiveEntry[] = [];
  private chars = 0;
  private next = 1;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private shown = { entries: this.list, dropped: 0, totals: { in: 0, out: 0, bytesIn: 0, bytesOut: 0 } as LogTotals };
  private dropped = 0;
  private totals: LogTotals = { in: 0, out: 0, bytesIn: 0, bytesOut: 0 };

  add(entry: Omit<LiveEntry, "n" | "at" | "size"> & { size?: number }): void {
    const size = entry.size ?? byteLength(entry.text);
    this.list.push({ ...entry, size, n: this.next++, at: Date.now() });
    this.chars += entry.text.length;
    if (entry.kind === "in") (this.totals.in++, (this.totals.bytesIn += size));
    if (entry.kind === "out") (this.totals.out++, (this.totals.bytesOut += size));
    while (this.list.length > LOG_ENTRIES || (this.chars > LOG_CHARS && this.list.length > 1)) {
      this.chars -= this.list.shift()!.text.length;
      this.dropped += 1;
    }
    this.timer ??= setTimeout(() => this.draw(), DRAW_MS);
  }

  clear(): void {
    this.list = [];
    this.chars = 0;
    this.dropped = 0;
    this.totals = { in: 0, out: 0, bytesIn: 0, bytesOut: 0 };
    this.draw();
  }

  /** Shows what there is now, without waiting. */
  draw(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.shown = { entries: [...this.list], dropped: this.dropped, totals: { ...this.totals } };
    this.listeners.forEach((listener) => listener());
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly snapshot = () => this.shown;
}

/** Puts an event stream's text into a log, an event at a time. */
export function eventReader(log: LiveLog): (text: string) => void {
  const parser = new EventStreamParser();
  let tooLong = 0;
  return (text) => {
    for (const { event, data, id } of parser.push(text)) log.add({ kind: "in", text: data, event, ...(id && { id }) });
    if (parser.tooLong > tooLong) log.add({ kind: "note", text: "An event over 1 MB was left out here. The Body tab has everything that came." });
    tooLong = parser.tooLong;
  };
}

export type LogFilter = { text: string; kind: "all" | "in" | "out" };

export function filterLog(entries: readonly LiveEntry[], { text, kind }: LogFilter): LiveEntry[] {
  const find = text.trim().toLowerCase();
  return entries.filter((entry) => (kind === "all" || entry.kind === kind) && (!find || [entry.text, entry.event, entry.id].some((part) => part?.toLowerCase().includes(find))));
}
