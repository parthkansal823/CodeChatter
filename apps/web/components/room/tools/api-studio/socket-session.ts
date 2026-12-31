/**
 * One person's end of a WebSocket request: connecting (through the API, /ws/request), what's sent and what comes, and how it ended. It lives as long
 * as API Studio is open, so looking at another request doesn't end it. Nothing here is shared: the address and the saved messages are the request's.
 */
import {
  closeCodeText,
  LIVE_LIMITS,
  oauthSetup,
  resolveSocket,
  ROOM_ACCESS_CLOSE,
  SocketConnectInput,
  socketHttpUrl,
  substituteVariables,
  type HttpSendErrorCode,
  type OAuthToken,
  type SocketEndedBy,
  type SocketServerMessage,
} from "@codechatter/contracts";
import { randomId } from "@codechatter/workspace-model";
import type * as Y from "yjs";

import { applySetCookies, redactCookieValues, requestCookies } from "./cookies";
import { problemFrom } from "./execute";
import { LiveLog } from "./live-log";
import { getCookieJar, getSelectedEnvironment, getValues, recordHistory, setCookieJar, variableLookup } from "./local-store";
import { readEnvironments, readRequest } from "./model";
import { tokenFor } from "./oauth-session";
import { sendRequest } from "./send-request";

export type SocketOpen = Extract<SocketServerMessage, { type: "open" }>;
/** `failed`: it never opened. */
export type SocketEnd = { by: SocketEndedBy | "lost"; code: number; reason: string } | { by: "failed"; code: HttpSendErrorCode | null; reason: string };
export type SocketState = { phase: "idle" | "connecting" | "open" | "closed"; url: string; warnings: string[]; open: SocketOpen | null; end: SocketEnd | null; since: number };

const IDLE: SocketState = { phase: "idle", url: "", warnings: [], open: null, end: null, since: 0 };
const NOT_ALLOWED = "You can look at this room but not send requests. Ask the owner for run access.";

export type SocketPlace = { doc: Y.Doc; roomId: string; userId: string; requestId: string };

const namesOf = (missing: string[]) => missing.map((name) => `{{${name}}}`).join(", ");

type DraftState = { text: string; format: "text" | "json"; /** The saved message it came from. */ from: string | null };

class Draft {
  private state: DraftState = { text: "", format: "text", from: null };
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly snapshot = () => this.state;

  set(patch: Partial<DraftState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
}

export class SocketSession {
  readonly log = new LiveLog();
  /** The message box: each person's own, and followed apart from the rest, as it changes with every key. */
  readonly draft = new Draft();
  private state = IDLE;
  private socket: WebSocket | null = null;
  /** Getting an OAuth token, before there's a socket. */
  private asking: AbortController | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly place: SocketPlace) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly snapshot = () => this.state;

  private set(patch: Partial<SocketState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private environment() {
    const { doc, roomId, userId } = this.place;
    const picked = getSelectedEnvironment(roomId, userId);
    const env = readEnvironments(doc).find((one) => one.id === picked) ?? null;
    return { key: env?.id ?? "", lookup: variableLookup(env, getValues(roomId, userId, env?.id ?? "")) };
  }

  async connect(): Promise<void> {
    if (this.state.phase === "connecting" || this.state.phase === "open") return;
    const { doc, roomId, userId, requestId } = this.place;
    const fail = (reason: string) => this.set({ ...IDLE, phase: "closed", end: { by: "failed", code: null, reason }, since: Date.now() });
    const request = readRequest(doc, requestId);
    if (!request) return fail("This request was deleted.");
    const { key, lookup } = this.environment();
    const missingInUrl = substituteVariables(request.url, lookup).missing;
    if (missingInUrl.length) return fail(`No value for ${namesOf(missingInUrl)}. Pick an environment, or add ${missingInUrl.length > 1 ? "them" : "it"} under Environments.`);
    let oauth: OAuthToken | null = null;
    if (request.auth.type === "oauth2") {
      const { setup, problems } = oauthSetup(request.auth, lookup);
      if (problems.length) return fail(problems.join(" "));
      const asking = new AbortController();
      this.asking = asking;
      this.set({ ...IDLE, phase: "connecting", url: request.url, since: Date.now() });
      try {
        oauth = await tokenFor({ roomId, userId, envKey: key }, setup, (input) => sendRequest(roomId, input, null, null), asking.signal);
      } catch (error) {
        // Stopped by the person, who has been told.
        return asking.signal.aborted ? undefined : fail(problemFrom(error));
      } finally {
        if (this.asking === asking) this.asking = null;
      }
      if (asking.signal.aborted) return;
    }
    const { input, missing, problems } = resolveSocket(request, lookup, oauth);
    if (problems.length) return fail(problems.join(" "));

    // Its cookies are the ones the same server would get over HTTP.
    const useJar = request.useCookieJar !== false;
    const jar = getCookieJar(roomId, userId, key);
    const web = socketHttpUrl(input.url) ?? input.url;
    const cookies = requestCookies(jar, web, input.headers, useJar);
    const wire = SocketConnectInput.safeParse({ ...input, headers: cookies.headers });
    if (!wire.success) return fail(wire.error.issues.map((issue) => issue.message).join(" "));
    const safe = (text: string) => redactCookieValues(text, [...jar.map((cookie) => cookie.value), ...Object.values(cookies.cookies), ...(oauth ? [oauth.access] : [])]);
    const warnings = [...(missing.length ? [`No value for ${namesOf(missing)}. They were sent as written.`] : []), ...(cookies.warning ? [cookies.warning] : [])].map(safe);

    const started = Date.now();
    this.log.clear();
    this.set({ phase: "connecting", url: safe(input.url), warnings, open: null, end: null, since: started });
    const socket = new WebSocket(`${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/ws/request?room=${roomId}`);
    this.socket = socket;
    let answered = false;
    const record = (error: string | null) =>
      recordHistory(roomId, userId, { id: randomId(), at: started, requestId, name: safe(request.name), method: "GET", protocol: "ws", url: safe(request.url), status: error === null ? 101 : null, error: error && safe(error), timeMs: Date.now() - started, size: 0 });
    const end = (how: SocketEnd) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.set({ phase: "closed", end: how, since: Date.now() });
      this.log.draw();
      if (how.by === "failed") record(how.reason);
      socket.close();
    };
    socket.onopen = () => {
      answered = true;
      socket.send(JSON.stringify(wire.data));
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      const said = JSON.parse(String(event.data)) as SocketServerMessage;
      if (said.type === "message") this.log.add({ kind: "in", text: said.data, size: said.size, binary: said.binary });
      else if (said.type === "failed") end({ by: "failed", code: said.code, reason: said.message });
      else if (said.type === "closed") end({ by: said.by, code: said.code, reason: said.reason });
      else {
        const received = applySetCookies(getCookieJar(roomId, userId, key), said.headers, web);
        if (useJar) setCookieJar(roomId, userId, key, received.jar);
        this.set({ phase: "open", open: said, warnings: [...warnings, ...received.warnings], since: Date.now() });
        record(null);
      }
    };
    socket.onclose = (event) => {
      if (event.code === ROOM_ACCESS_CLOSE.code) end({ by: "access", code: event.code, reason: "" });
      // Refused before it was a WebSocket at all: a browser doesn't say why, and the right to send is nearly always it.
      else if (!answered) end({ by: "failed", code: null, reason: navigator.onLine ? "CodeChatter didn't let this connect. Check that you're signed in and may run things in this room." : "You're offline. Check your connection and try again." });
      else end({ by: "lost", code: event.code, reason: "" });
    };
  }

  /** Sends a message as written, with its variables filled in. */
  send(written: string): void {
    if (this.state.phase !== "open" || !this.socket) return;
    const { text, missing } = substituteVariables(written, this.environment().lookup);
    // The API would end the whole connection over it.
    if (new Blob([text]).size > LIVE_LIMITS.messageBytes) return this.log.add({ kind: "note", text: "That message is over 1 MB, so it wasn't sent." });
    this.socket.send(JSON.stringify({ type: "send", text }));
    this.log.add({ kind: "out", text, written });
    if (missing.length) this.log.add({ kind: "note", text: `No value for ${namesOf(missing)}: sent as written.` });
  }

  close(): void {
    if (this.state.phase === "open" && this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type: "close" }));
    else this.dispose();
  }

  /** Lets go at once: the person has left, or lost the right to be here. */
  dispose(): void {
    const { socket, asking } = this;
    this.socket = null;
    this.asking = null;
    if (!socket && !asking) return;
    asking?.abort();
    socket?.close();
    this.set({ phase: "closed", end: { by: "you", code: 1000, reason: "" }, since: Date.now() });
  }
}

/** How it ended, as a title and a sentence. */
export function endText(end: SocketEnd, opened: boolean): { title: string; text: string; bad: boolean } {
  switch (end.by) {
    case "failed":
      return { title: "Couldn't connect", text: end.reason, bad: true };
    case "you":
      return { title: opened ? "Disconnected" : "Cancelled", text: opened ? "You closed the connection." : "You stopped before it connected.", bad: false };
    case "server":
      return { title: `Closed by the server (${end.code})`, text: `${closeCodeText(end.code)}${end.reason ? ` It said: ${end.reason}` : ""}`, bad: end.code !== 1000 && end.code !== 1001 };
    case "size":
      return { title: "Disconnected at the limit", text: "A connection carries messages of up to 1 MB each, 20 MB and 20,000 messages in all. Connect again to go on.", bad: true };
    case "time":
      return { title: "Disconnected after 30 minutes", text: "That's how long one connection may stay open. Connect again to go on.", bad: false };
    case "access":
      return { title: "Disconnected", text: `Your access changed. ${NOT_ALLOWED}`, bad: true };
    case "lost":
      return { title: "Connection lost", text: "The connection to CodeChatter dropped. Check your network and connect again.", bad: true };
  }
}
