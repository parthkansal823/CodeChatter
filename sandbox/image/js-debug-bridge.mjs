// The room's JavaScript and TypeScript debugger (apps/runner/src/debug.ts): js-debug, VS Code's
// Node debugger, as one Debug Adapter Protocol session on stdin and stdout, as the runner
// talks to every debugger.
//
// js-debug serves on a TCP port. Its first session only launches the program; every Node
// process and worker thread that comes of it (the program, what an npm script starts, what
// that starts) is a session of its own, which it asks for with "startDebugging" and expects on
// another connection. This bridge opens them all and makes them one: each gets the room's
// breakpoints and exception filters before it runs a line, their threads are listed together,
// and a request goes to the process it's about. Threads, frames and variables are numbered by
// each session from the start, so they're numbered again here, one number each.
import { spawn } from "node:child_process";
import { connect, createServer } from "node:net";

const SERVER = "/usr/local/lib/js-debug/src/dapDebugServer.js";
/** The bridge's own requests are numbered from here, apart from the runner's. */
const OWN = 1_000_000_000;
/** Processes that only start the program: npm and the like, by js-debug's names for them ("npm [37]"). */
const STARTERS = /^(npm|npx|pnpm|yarn|corepack|nodemon|npm-cli\.js|npx-cli\.js|cli\.[mc]?js) \[/;
/** How long a process that carried on has to stop again (a step) before the room goes to another one that's paused. */
const STEP_MS = 300;
/** What asks a program to go on: if it goes on to its end, it did as asked. */
const CARRY_ON = new Set(["continue", "next", "stepIn", "stepOut", "disconnect", "terminate"]);

function reader(onMessage) {
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) return;
      const length = Number(/content-length: *(\d+)/i.exec(buffer.subarray(0, end).toString())?.[1]);
      if (!Number.isFinite(length)) {
        buffer = buffer.subarray(end + 4);
        continue;
      }
      if (buffer.length < end + 4 + length) return;
      const body = buffer.subarray(end + 4, end + 4 + length).toString();
      buffer = buffer.subarray(end + 4 + length);
      onMessage(JSON.parse(body));
    }
  };
}

function frame(message) {
  const body = Buffer.from(JSON.stringify(message));
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]);
}

const toRunner = (message) => process.stdout.write(frame(message));

const port = await new Promise((resolve) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port: free } = probe.address();
    probe.close(() => resolve(free));
  });
});
const server = spawn(process.execPath, [SERVER, String(port), "127.0.0.1"], { stdio: ["ignore", "ignore", "inherit"] });
const quit = () => {
  server.kill();
  process.exit(0);
};
server.on("exit", quit);
process.on("SIGTERM", quit);

async function open() {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      return await new Promise((resolve, reject) => {
        const socket = connect(port, "127.0.0.1");
        socket.once("connect", () => resolve(socket));
        socket.once("error", reject);
      });
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("js-debug didn't start.");
}

let ownSeq = OWN;

/** One connection to js-debug: the first (which launches) or a process's. */
function session(socket, onMessage) {
  const answers = new Map();
  const send = (message) => {
    if (!socket.destroyed) socket.write(frame(message));
  };
  socket.on(
    "data",
    reader((message) => {
      if (message.type === "response" && message.request_seq >= OWN) {
        answers.get(message.request_seq)?.(message);
        answers.delete(message.request_seq);
      } else onMessage(message);
    }),
  );
  socket.on("error", () => {});
  socket.on("close", () => {
    for (const answer of answers.values()) answer({ type: "response", success: false, message: "That process has ended." });
    answers.clear();
  });
  return {
    socket,
    send,
    /** A request of the bridge's own; its answer comes back to the bridge, not the runner. */
    request(command, args) {
      const seq = ownSeq++;
      return new Promise((resolve) => {
        answers.set(seq, resolve);
        send({ seq, type: "request", command, arguments: args });
      });
    },
  };
}

// ---- One numbering for every process's threads, frames, variables, sources and breakpoints ----

/** The fields that hold one of js-debug's numbers, and what it numbers. */
const NUMBERED = { threadId: "thread", frameId: "frame", variablesReference: "variables", sourceReference: "source" };
/** Outward number -> whose it is and its number there. */
const owners = new Map();
/** "process:kind:inner" -> outward number. */
const outward = new Map();
let nextNumber = 1;

function numberFor(process, kind, inner) {
  const key = `${process.index}:${kind}:${inner}`;
  let number = outward.get(key);
  if (number === undefined) {
    number = nextNumber++;
    outward.set(key, number);
    owners.set(number, { process, kind, inner });
  }
  return number;
}

/** A body from one process, with the bridge's numbers; `list` is the list it's in, whose items are numbered by their `id`. */
function renumber(process, value, list = "") {
  if (Array.isArray(value)) return value.map((item) => renumber(process, item, list));
  if (!value || typeof value !== "object") return value;
  const kind = { stackFrames: "frame", threads: "thread", breakpoints: "breakpoint", breakpoint: "breakpoint" }[list];
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => {
      if (typeof inner === "number") {
        // 0 is "none" for variables and sources.
        if (NUMBERED[key] && (inner > 0 || key === "threadId" || key === "frameId")) return [key, numberFor(process, NUMBERED[key], inner)];
        if (key === "id" && kind) return [key, numberFor(process, kind, inner)];
        return [key, inner];
      }
      return [key, renumber(process, inner, key)];
    }),
  );
}

/** Whose request this is, by the numbers in it, and its arguments with that process's own; null when what they name is gone. */
function ownerOf(args) {
  let owner;
  const own = (value) =>
    Object.fromEntries(
      Object.entries(value).map(([key, inner]) => {
        if (NUMBERED[key] && typeof inner === "number" && inner > 0) {
          const found = owners.get(inner);
          owner = found && owner !== null ? found.process : null;
          return [key, found?.inner ?? inner];
        }
        return [key, key === "source" && inner && typeof inner === "object" ? own(inner) : inner];
      }),
    );
  const theirs = own(args);
  return { owner, args: theirs };
}

// ---- The processes ----

// What the runner said so far, for each new process: how it introduced itself, and its breakpoints.
let initializeArgs = {};
const breakpoints = new Map();
let exceptionArgs = null;
let functionArgs = null;

/** The processes being debugged, oldest first. */
const processes = new Set();
let nextIndex = 0;
/** What's paused: a thread's number -> its `stopped` event's body, the oldest first. */
const stops = new Map();
/**
 * The paused thread the room is at. One at a time: another process stopping meanwhile is only
 * marked as paused, so nobody is taken away from what they're reading, and comes next.
 */
let shown = null;
let nextStop = null;

function forget(process) {
  if (!processes.delete(process)) return;
  // js-debug doesn't answer for a process that's gone, as when the program ends on "continue": whoever asked would wait for ever.
  for (const message of process.asked.values()) answer(message, { success: CARRY_ON.has(message.command), message: "That process has ended." });
  process.asked.clear();
  for (const [number, owner] of [...owners]) {
    if (owner.process !== process) continue;
    owners.delete(number);
    outward.delete(`${process.index}:${owner.kind}:${owner.inner}`);
    if (owner.kind === "thread") carriedOn(number);
  }
}

const event = (name, body) => toRunner({ seq: ownSeq++, type: "event", event: name, body });

function stopped(body) {
  stops.set(body.threadId, body);
  if (shown !== null) return event("thread", { reason: "paused", threadId: body.threadId });
  clearTimeout(nextStop);
  shown = body.threadId;
  event("stopped", body);
}

/** A thread runs again, or is gone. When the room was at it, the room goes to the next one paused, unless this is only a step. */
function carriedOn(threadId, body = { threadId, allThreadsContinued: false }) {
  if (!stops.delete(threadId)) return;
  if (threadId !== shown) return event("thread", { reason: "continued", threadId });
  shown = null;
  event("continued", body);
  clearTimeout(nextStop);
  nextStop = setTimeout(() => {
    const [next] = stops.values();
    if (shown !== null || !next) return;
    shown = next.threadId;
    event("stopped", next);
  }, STEP_MS);
}

/** A process's message, for the runner. */
function fromProcess(process, message) {
  const body = renumber(process, message.body);
  if (message.type !== "event") {
    process.asked.delete(message.request_seq);
    return toRunner({ ...message, body });
  }
  if (message.event === "stopped") return stopped(body);
  if (message.event === "continued") return carriedOn(body.threadId, body);
  if (message.event === "thread" && body.reason === "exited") carriedOn(body.threadId);
  // One process ending isn't the end: the first session says when the program is over.
  if (message.event === "terminated") return forget(process);
  if (message.event === "exited") return;
  toRunner({ ...message, body });
}

/** js-debug asks for a session (a process or a worker started); anything else it asks for, the room doesn't offer. */
function asked(from, message) {
  const start = message.command === "startDebugging";
  from.send({ seq: ownSeq++, type: "response", request_seq: message.seq, command: message.command, success: start, ...(!start && { message: "The room's debugger doesn't do that." }) });
  if (start) void follow(message.arguments ?? {});
}

const parent = session(await open(), (message) => {
  if (message.type === "request") return asked(parent, message);
  // Once processes answer for themselves, it only has the program's output and its end.
  if (message.type === "response" || !processes.size || ["output", "terminated", "exited"].includes(message.event)) toRunner(message);
});
parent.socket.on("close", quit);

async function follow({ configuration = {}, request = "launch" }) {
  const process = session(await open(), (message) => {
    if (message.type === "request") return asked(process, message);
    if (message.type === "event" && message.event === "initialized") return void configure(process);
    fromProcess(process, message);
  });
  process.index = nextIndex++;
  /** The runner's requests it hasn't answered yet, by their number. */
  process.asked = new Map();
  process.socket.on("close", () => forget(process));
  await process.request("initialize", initializeArgs);
  void process.request(request, configuration);
}

async function configure(process) {
  // Among the processes from here, so a breakpoint set while these are on their way reaches it too.
  processes.add(process);
  await Promise.all([...breakpoints.values()].map((args) => process.request("setBreakpoints", args)));
  if (exceptionArgs) await process.request("setExceptionBreakpoints", exceptionArgs);
  if (functionArgs) await process.request("setFunctionBreakpoints", functionArgs);
  await process.request("configurationDone", {});
}

// ---- The runner's requests ----

const answer = (message, reply) => toRunner({ seq: ownSeq++, type: "response", request_seq: message.seq, command: message.command, success: reply.success !== false, ...(reply.message && { message: reply.message }), body: reply.body });

/** The same request to every process; their answers, with whose each is. */
const everyone = (command, args) => Promise.all([...processes].map(async (process) => ({ process, reply: await process.request(command, args) })));

async function handle(message) {
  const args = message.arguments ?? {};
  const { command } = message;
  if (command === "initialize") initializeArgs = args;
  if (command === "setBreakpoints" && args.source?.path) breakpoints.set(args.source.path, args);
  if (command === "setExceptionBreakpoints") exceptionArgs = args;
  if (command === "setFunctionBreakpoints") functionArgs = args;
  // Before there's a process, the first session answers.
  if (!processes.size) return parent.send(message);

  if (command === "disconnect" || command === "terminate") {
    for (const process of processes) void process.request(command, args);
    return parent.send(message);
  }
  if (command === "setBreakpoints" || command === "setExceptionBreakpoints" || command === "setFunctionBreakpoints") {
    const replies = await everyone(command, args);
    // A breakpoint is set when it is in any of them: most files run in one process.
    const lists = replies.filter(({ reply }) => reply.body?.breakpoints).map(({ process, reply }) => renumber(process, reply.body).breakpoints);
    const merged = (lists[0] ?? []).map((first, i) => lists.map((list) => list[i]).find((breakpoint) => breakpoint?.verified) ?? first);
    return answer(message, { success: replies.some(({ reply }) => reply.success), message: replies.find(({ reply }) => !reply.success)?.reply.message, body: { breakpoints: merged } });
  }
  if (command === "threads") {
    const replies = await everyone(command, args);
    const threads = replies.flatMap(({ process, reply }) => renumber(process, reply.body ?? {}).threads ?? []);
    // What only starts the program comes last: the first is what Pause means with nothing picked.
    threads.sort((a, b) => STARTERS.test(a.name) - STARTERS.test(b.name));
    // Each process pauses on its own: which are, the page shows beside their names.
    return answer(message, { body: { threads: threads.map((thread) => ({ ...thread, paused: stops.has(thread.id) })) } });
  }

  const { owner, args: theirs } = ownerOf(args);
  if (owner === null) return answer(message, { success: false, message: "That process has ended, or has moved on." });
  // With nothing to say whose it is (an expression while it runs), it's for the one the room is at, or the newest.
  const process = owner ?? owners.get(shown)?.process ?? [...processes].at(-1);
  process.asked.set(message.seq, message);
  process.send({ ...message, arguments: theirs });
}

process.stdin.on(
  "data",
  reader((message) => {
    if (message.type === "request") void handle(message);
  }),
);
process.stdin.on("end", quit);
