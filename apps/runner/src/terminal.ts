import type { TerminalClientMessage, TerminalServerMessage } from "@codechatter/contracts";
import WebSocket from "ws";

import { drained } from "./dev-server.js";
import { cleaningEnv } from "./disk-limit.js";
import { log } from "./log.js";
import { JAIL } from "./plans.js";
import type { RoomSession } from "./room-session.js";
import { sendInput, sendOutput } from "./slow-reader.js";

/** How long to wait for a terminal's first drawing before calling it ready all the same. */
const DRAWN_WITHIN_MS = 5_000;

/**
 * Attach to the session ($1), made first if it's new, at the tab's size ($2 by $3). A new one is attached to once its shell has printed
 * its prompt (the cursor has moved), for two seconds or so at most: until then bash hasn't said what a Ctrl+C does, and one ends it.
 */
const ATTACH = `umask 002
if ! tmux has-session -t "=$1" 2>/dev/null; then
  tmux -u new-session -d -s "$1" -x "$2" -y "$3" "\${CC_NOTICE:+printf '%s' \\"\\$CC_NOTICE\\"; unset CC_NOTICE; exec }bash" \\; set-option -g default-command bash 2>/dev/null
  n=0
  while [ "$(tmux display-message -p -t "=$1:" '#{cursor_x}' 2>/dev/null)" = 0 ] && [ $n -lt 100 ]; do n=$((n+1)); sleep 0.02; done
fi
exec tmux -u attach-session -t "=$1"`;

const send = (ws: WebSocket, message: TerminalServerMessage) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(message));

/**
 * One terminal tab: a TTY exec into a tmux session of its own. tmux keeps the
 * shell alive when the tab closes or the connection drops; opening the same
 * session again reattaches to it, scrollback and running programs included.
 */
export async function openTerminal(ws: WebSocket, session: RoomSession, options: { name: string; cols: number; rows: number }): Promise<void> {
  send(ws, { t: "status", state: "starting" });
  session.terminals += 1;
  let closed = false;
  ws.once("close", () => {
    closed = true;
  });

  let handle;
  try {
    await session.ready(true);
    if (closed) return;
    // Plain (not login) bash, in the first window and any opened later: a login
    // shell's /etc/profile would reset PATH and drop ~/.local/bin and friends,
    // where pip, npm -g, cargo and go install programs.
    handle = await session.sandbox.exec([JAIL, "sh", "-c", ATTACH, "cc-term", options.name, String(options.cols), String(options.rows)], {
      tty: true,
      cols: options.cols,
      rows: options.rows,
      whileFull: true,
      program: true,
      ...(session.sandbox.full && { env: cleaningEnv(session.sandbox.full) }),
    });
  } catch (error) {
    session.terminals -= 1;
    send(ws, { t: "status", state: "closed", message: error instanceof Error ? error.message : "The sandbox could not start." });
    ws.close(1011);
    return;
  }
  if (closed) {
    handle.stream.destroy();
    session.terminals -= 1;
    return;
  }

  const { stream } = handle;
  // Ready once tmux has drawn something, which it does when the shell is at its prompt (ATTACH). What's typed before that
  // reaches a terminal that isn't set up yet, where a Ctrl+C (a task sends one before its command) ends it.
  let ready = false;
  const nowReady = () => {
    clearTimeout(slow);
    if (ready || closed) return;
    ready = true;
    send(ws, { t: "status", state: "ready" });
  };
  const slow = setTimeout(nowReady, DRAWN_WITHIN_MS);
  stream.on("data", (chunk: Buffer) => {
    session.touch();
    nowReady();
    sendOutput(ws, stream, chunk);
  });
  const end = () => {
    clearTimeout(slow);
    send(ws, { t: "status", state: "closed", ...(session.sandbox.full && { message: session.sandbox.full }) });
    ws.close(1000);
  };
  stream.on("end", end);
  stream.on("close", end);

  ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    let message: TerminalClientMessage;
    try {
      message = JSON.parse(data.toString()) as TerminalClientMessage;
    } catch {
      return;
    }
    session.touch();
    if (message.t === "in" && typeof message.d === "string") sendInput(ws, stream, message.d);
    else if (message.t === "resize") {
      const cols = clamp(message.cols, 10, 500);
      const rows = clamp(message.rows, 4, 200);
      handle.resize(cols, rows).catch((error: unknown) => log.warn(`terminal resize: ${String(error)}`));
    }
  });
  ws.on("close", () => {
    clearTimeout(slow);
    session.terminals -= 1;
    session.touch();
    stream.destroy(); // detaches the tmux client; the session lives on
  });
}

/**
 * End one person's terminal sessions, and the programs running in them (tmux hangs up on
 * them). A program they started to outlive its terminal (nohup, a daemon) keeps going until
 * the sandbox restarts: everyone in a sandbox is the same user, so nothing can tell whose it is.
 */
export async function closeTerminals(session: RoomSession, prefix: string): Promise<void> {
  const script = `tmux list-sessions -F '#S' 2>/dev/null | while read -r name; do case "$name" in "$1"*) tmux kill-session -t "=$name";; esac; done`;
  const handle = await session.sandbox.exec([JAIL, "sh", "-c", script, "cc-term", prefix], { tty: false, stdin: false, whileFull: true });
  await drained(handle.stream);
}

const clamp = (value: unknown, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(value) || min)));
