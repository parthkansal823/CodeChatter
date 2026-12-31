import type { Socket } from "socket.io";

/** Far past what anyone types, or pastes into a program, in that time. */
const MOST = 5000;
const WITHIN_MS = 10_000;

/** Ends a connection that sends without stopping: each message is worked through, with everybody else's behind it. */
export function endFloods(socket: Pick<Socket<never, never>, "use" | "disconnect">, ended: () => void, now = Date.now): void {
  let since = now();
  let count = 0;
  socket.use((_message, next) => {
    if (now() - since > WITHIN_MS) {
      since = now();
      count = 0;
    }
    count += 1;
    if (count <= MOST) return next();
    if (count > MOST + 1) return;
    ended();
    socket.disconnect(true);
  });
}
