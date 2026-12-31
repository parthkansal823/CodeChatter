/** What may be on its way to one person's program: a large paste, and no more than that when nothing takes it. */
const MOST = 4 * 1024 * 1024;

/**
 * What people type into running programs, passed on in the order it was typed: handlers run side by side, and "Ananya" must not arrive as "Anaany".
 * It waits here for the runner, so there's an end to how much: what comes past it is dropped, as a terminal does when its program isn't reading.
 */
export class TypedInput {
  private readonly lines = new Map<string, { last: Promise<unknown>; waiting: number }>();

  /** Says whether it was taken. */
  add(who: string, size: number, pass: () => Promise<unknown>): boolean {
    const line = this.lines.get(who) ?? { last: Promise.resolve(), waiting: 0 };
    if (line.waiting + size > MOST) return false;
    line.waiting += size;
    line.last = line.last.then(pass).catch(() => {}).then(() => {
      line.waiting -= size;
      if (line.waiting === 0) this.lines.delete(who);
    });
    this.lines.set(who, line);
    return true;
  }
}
