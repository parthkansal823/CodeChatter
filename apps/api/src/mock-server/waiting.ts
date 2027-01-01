/**
 * Answers of a mock server that wait before they're sent, so that a page's loading state can be seen (mock-server.ts). Anyone with the address can ask, and
 * each one keeps a connection and its text meanwhile, so there's an end to how many wait at once.
 */
export const MOST_WAITING = { room: 60, all: 400, bytes: 32 * 1024 * 1024 } as const;

export class WaitingAnswers {
  private readonly rooms = new Map<string, number>();
  private all = 0;
  private bytes = 0;

  constructor(private readonly most: { room: number; all: number; bytes: number } = MOST_WAITING) {}

  /** Null when there are too many. What it gives is called once, when the answer no longer waits. */
  add(roomId: string, bytes: number): (() => void) | null {
    const here = this.rooms.get(roomId) ?? 0;
    if (here >= this.most.room || this.all >= this.most.all || this.bytes + bytes > this.most.bytes) return null;
    this.rooms.set(roomId, here + 1);
    this.all += 1;
    this.bytes += bytes;
    let over = false;
    return () => {
      if (over) return;
      over = true;
      const left = this.rooms.get(roomId)! - 1;
      if (left) this.rooms.set(roomId, left);
      else this.rooms.delete(roomId);
      this.all -= 1;
      this.bytes -= bytes;
    };
  }
}
