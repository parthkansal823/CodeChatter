/**
 * Work for many rooms, each waiting on its own sandbox: one thing after another within a room, rooms side by side. A sandbox can take a minute to answer,
 * and what's in it is its room's own code, so none may hold the others up.
 */
export class RoomLines {
  /** What each room has to do, the one being done first. A room without any isn't here. Each ends with how to say what came of it. */
  private readonly lines = new Map<string, Array<() => Promise<() => void>>>();
  private readonly ready: string[] = [];
  private going = 0;

  constructor(private readonly atOnce: number) {}

  /** How much a room has to do, with what's being done now. */
  waiting(room: string): number {
    return this.lines.get(room)?.length ?? 0;
  }

  run<T>(room: string, work: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const job = async () => {
        try {
          const value = await work();
          return () => resolve(value);
        } catch (error) {
          return () => reject(error as Error);
        }
      };
      const line = this.lines.get(room);
      if (line) return void line.push(job);
      this.lines.set(room, [job]);
      this.ready.push(room);
      this.next();
    });
  }

  /** The same for every room that has nothing going on here; the others are left for the next time. What each gave, added up. */
  async each<Room extends { id: string }>(rooms: Room[], work: (room: Room) => Promise<number>): Promise<number> {
    const free = rooms.filter(({ id }) => this.waiting(id) === 0);
    return (await Promise.all(free.map((room) => this.run(room.id, () => work(room))))).reduce((sum, count) => sum + count, 0);
  }

  private next(): void {
    while (this.going < this.atOnce && this.ready.length > 0) {
      const room = this.ready.shift()!;
      const line = this.lines.get(room)!;
      this.going += 1;
      void line[0]!().then((tell) => {
        this.going -= 1;
        line.shift();
        if (line.length > 0) this.ready.push(room);
        else this.lines.delete(room);
        tell();
        this.next();
      });
    }
  }
}
