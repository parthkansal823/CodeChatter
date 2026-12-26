"use client";

import type { TerminalClientMessage, TerminalServerMessage } from "@codechatter/contracts";
import type { Terminal } from "@xterm/xterm";
import { RotateCw, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useRoom } from "@/components/room/room-context";
import { lastLines } from "@/components/room/terminal/ask-command";
import { AskCommand } from "@/components/room/terminal/ask-command-box";
import { useCandidateAiOff } from "@/components/room/tools/interview/use-interview";
import { useAiStatus } from "@/components/room/use-ai-status";
import { XtermView } from "@/components/room/xterm-view";
import { Button } from "@/components/ui/button";

type Status = "connecting" | "ready" | "closed";

/**
 * One terminal tab: a tmux session in the room's sandbox, over
 * /ws/terminal (same origin, so the session cookie authenticates it). tmux
 * keeps the shell alive, so reconnecting brings back the same session.
 */
/**
 * Your terminal `n`, the room's shared dev server session (`shared="dev"`, everyone sees
 * the same screen), or your Task terminal (`shared="task"`), which types each new `input`
 * (a task's command line) once it's connected.
 */
export function TerminalView({ n = 1, shared, input }: { n?: number; shared?: "dev" | "task"; input?: { text: string; id: number } | null }) {
  const { room, can } = useRoom();
  const [status, setStatus] = useState<Status>("connecting");
  const [message, setMessage] = useState<string | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const reconnect = useRef<() => void>(() => {});
  const terminal = useRef<Terminal | null>(null);
  // Asking the AI for a command, in your own terminals: the shared ones belong to what's running in them.
  const candidateAiOff = useCandidateAiOff();
  const askable = useAiStatus().data?.configured === true && can("room.chat") && !candidateAiOff && !shared;
  const [asking, setAsking] = useState(false);
  const canAsk = useRef(false);
  useEffect(() => {
    canAsk.current = askable && status === "ready";
  });

  const send = (message: TerminalClientMessage) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(message));
  };

  // A task's command line, typed once per run when the terminal is ready (now, or once it connects):
  // Ctrl+C first, to stop the last task, and the line a moment later (the shell drops what's typed with it).
  const typed = useRef(0);
  const inputId = input?.id ?? 0;
  const inputText = input?.text ?? "";
  useEffect(() => {
    if (status !== "ready" || !inputId || typed.current === inputId) return;
    typed.current = inputId;
    send({ t: "in", d: "\x03" });
    // Not cancelled by a cleanup: React may clean up and run this again, and the line must still go once.
    setTimeout(() => send({ t: "in", d: inputText }), 300);
  }, [status, inputId, inputText]);

  const onReady = (term: Terminal) => {
    let disposed = false;
    terminal.current = term;
    term.attachCustomKeyEventHandler((event) => {
      // Ctrl+I, as in VS Code. A terminal hears it as Tab, which has its own key.
      const ours = canAsk.current && event.key.toLowerCase() === "i" && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;
      if (!ours) return true;
      event.preventDefault();
      if (event.type === "keydown") setAsking(true);
      return false;
    });
    const connect = () => {
      setStatus("connecting");
      setMessage(null);
      const { protocol, host } = window.location;
      const params = new URLSearchParams({
        room: room.id,
        ...(shared ? { shared } : { n: String(n) }),
        cols: String(term.cols),
        rows: String(term.rows),
      });
      const ws = new WebSocket(`${protocol === "https:" ? "wss" : "ws"}://${host}/ws/terminal?${params}`);
      ws.binaryType = "arraybuffer";
      socket.current = ws;
      ws.onmessage = (event) => {
        if (typeof event.data !== "string") {
          term.write(new Uint8Array(event.data as ArrayBuffer));
          return;
        }
        const status = JSON.parse(event.data) as TerminalServerMessage;
        if (status.state === "ready") {
          setStatus("ready");
          // Sizes may have changed while the sandbox was starting.
          send({ t: "resize", cols: term.cols, rows: term.rows });
          term.focus();
        } else if (status.state === "closed") {
          setStatus("closed");
          if (status.message) setMessage(status.message);
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        setStatus("closed");
      };
    };
    reconnect.current = connect;
    connect();
    return () => {
      disposed = true;
      socket.current?.close();
    };
  };

  const screen = () => {
    const buffer = terminal.current?.buffer.active;
    if (!buffer) return "";
    const lines: string[] = [];
    for (let y = Math.max(0, buffer.length - 200); y < buffer.length; y++) {
      const line = buffer.getLine(y);
      const text = line?.translateToString(true) ?? "";
      if (line?.isWrapped && lines.length) lines[lines.length - 1] += text;
      else lines.push(text);
    }
    return lastLines(lines);
  };
  const closeAsk = () => {
    setAsking(false);
    terminal.current?.focus();
  };

  return (
    <div className="relative h-full">
      <XtermView
        label={`Terminal ${n}`}
        onReady={onReady}
        onData={(d) => send({ t: "in", d })}
        onResize={(cols, rows) => send({ t: "resize", cols, rows })}
      />
      {askable && status === "ready" && !asking && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Ask the AI for a command"
          title="Ask the AI for a command (Ctrl+I)"
          className="absolute top-1 right-3 bg-background/80 text-muted-foreground"
          onClick={() => setAsking(true)}
        >
          <Sparkles />
        </Button>
      )}
      {askable && status === "ready" && asking && (
        <AskCommand
          screen={screen}
          onClose={closeAsk}
          // Ctrl+U first, so it doesn't join on to something half typed.
          type={(command, run) => send({ t: "in", d: `\x15${command}${run ? "\r" : ""}` })}
        />
      )}
      {status !== "ready" && (
        <div className="absolute inset-0 flex items-center justify-center bg-background/70 p-6 text-center">
          {status === "connecting" ? (
            <p className="text-sm text-muted-foreground" role="status">
              Starting the sandbox…
            </p>
          ) : (
            <div className="max-w-sm">
              <p className="text-sm font-medium">Terminal disconnected</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {message ??
                  "Your session is still running in the sandbox. Reconnect to pick up where you left off."}
              </p>
              <Button className="mt-3" size="sm" variant="outline" onClick={() => reconnect.current()}>
                <RotateCw /> Reconnect
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
