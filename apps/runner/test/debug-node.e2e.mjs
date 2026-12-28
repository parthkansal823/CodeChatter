// npm scripts and child processes in the room's debugger (debug.ts, sandbox/image/js-debug-bridge.mjs), through the
// real runner: `npm run-script start` stops in the server it starts and in the process that forks, for both people;
// each process's variables are its own; one carries on while the other stays paused; a breakpoint added meanwhile
// reaches a process that's running. A program of the room's packages (node_modules/.bin), TypeScript compiled to
// dist/ stopping in src/, worker threads, a script with no Node in it, and Stop ending every process it started.
// What can't be found is explained. The test's files are removed.
//   node --env-file=../../.env test/debug-node.e2e.mjs        (from apps/runner, with the dev stack running)
import { createFileAtPath, toggleBreakpoint } from "@codechatter/workspace-model";

import { check, connect, doc, finish, inSandbox, isEvent, isSession, stateVector } from "./debug-room.mjs";

const dir = `dbgn-${Date.now().toString(36)}`;
const lines = (...all) => [...all, ""].join("\n");
const ids = {};
doc.transact(() => {
  const add = (name, text) => (ids[name] = createFileAtPath(doc, `${dir}/${name}`, text));
  add("package.json", JSON.stringify({ name: "dbgn", private: true, scripts: { start: "node server.js one", keep: "node server.js keep", chain: "node first.js && node second.js", shell: "echo no node here", dist: "node dist/main.js", stay: "node stay.js" } }, null, 2));
  add("server.js", lines('const { fork } = require("node:child_process");', "const label = process.argv[2];", 'const child = fork(__dirname + "/child.js");', 'child.on("message", (answer) => {', '  console.log("server got", label, answer);', '  if (label === "one") child.kill();', "});"));
  add("child.js", lines("const n = 20 + 1;", "const answer = n * 2;", "process.send(answer);", "setInterval(() => {", "  globalThis.ticks = (globalThis.ticks ?? 0) + 1;", "}, 200);"));
  add("first.js", lines('console.log("first ran");'));
  add("second.js", lines('const from = "second";', 'console.log(from, "ran");'));
  add("workers.js", lines('const { Worker, isMainThread, workerData } = require("node:worker_threads");', "if (isMainThread) new Worker(__filename, { workerData: 14 });", "else {", "  const tripled = workerData * 3;", '  console.log("worker says", tripled);', "}"));
  // What `tsc` makes of src/main.ts, with its source map.
  add("src/main.ts", lines("interface Pair { a: number; b: number }", "", "function add(pair: Pair): number {", "  const total = pair.a + pair.b;", "  return total;", "}", "", 'console.log("total", add({ a: 20, b: 22 }));'));
  add("dist/main.js", ['"use strict";', "function add(pair) {", "    const total = pair.a + pair.b;", "    return total;", "}", 'console.log("total", add({ a: 20, b: 22 }));', "//# sourceMappingURL=main.js.map"].join("\n"));
  add("dist/main.js.map", '{"version":3,"file":"main.js","sourceRoot":"","sources":["../src/main.ts"],"names":[],"mappings":";AAEA,SAAS,GAAG,CAAC,IAAU;IACrB,MAAM,KAAK,GAAG,IAAI,CAAC,CAAC,GAAG,IAAI,CAAC,CAAC,CAAC;IAC9B,OAAO,KAAK,CAAC;AACf,CAAC;AAED,OAAO,CAAC,GAAG,CAAC,OAAO,EAAE,GAAG,CAAC,EAAE,CAAC,EAAE,EAAE,EAAE,CAAC,EAAE,EAAE,EAAE,CAAC,CAAC,CAAC"}');
  add("stay.js", lines(`require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000) // ${dir}"], { stdio: "ignore" });`, 'console.log("staying");', "setInterval(() => {}, 1000);"));
});

const ana = connect("Ana", "drive");
const ben = connect("Ben", "watch");
const stopped = (who = ana) => who.next(isEvent("stopped"), 60_000);
/** Another process paused, while everyone is at the first. */
const alsoPaused = () => ana.next(isEvent("thread", (b) => b.reason === "paused"), 60_000);
const over = () => ana.next(isSession((s) => s === null), 60_000);
const output = () => ana.seen.filter(isEvent("output")).map((m) => m.body.output ?? "").join("");
const npm = (script, more = {}) => ana.cc("start", { runtimeExecutable: "npm", runtimeArgs: ["run-script", script], cwd: dir, name: `npm run ${script}`, stateVector: stateVector(), ...more });
/** Where a thread is: the file (in the test's folder), the line, and its frame. */
const where = async (stop, who = ana) => {
  const top = (await who.request("stackTrace", { threadId: stop.body.threadId })).body?.stackFrames?.[0];
  return { at: `${top?.source?.path?.replace(`/workspace/${dir}/`, "")}:${top?.line}`, frameId: top?.id };
};
const valueOf = async (expression, frameId) => (await ana.request("evaluate", { expression, frameId, context: "watch" })).body?.result;

try {
  await Promise.all([ana.open, ben.open]);

  // The script's server forks a child: both stop, for both people, and both are the session's threads.
  toggleBreakpoint(doc, ids["server.js"], 5);
  toggleBreakpoint(doc, ids["child.js"], 3);
  let stop = stopped();
  const benStop = stopped(ben);
  npm("start");
  const inChild = await stop;
  const childAt = await where(inChild);
  check("childStops", childAt.at === "child.js:3", childAt.at);
  check("watcherSeesTheChild", (await where(await benStop, ben)).at === "child.js:3");
  check("commandShown", ana.seen.some(isSession((s) => s?.path === "npm run-script start" && s.name === "npm run start")));
  check("childsVariables", (await valueOf("answer", childAt.frameId)) === "42");

  // Sending the answer reaches the server while the child is paused after it.
  stop = stopped();
  let other = alsoPaused();
  await ana.request("next", { threadId: inChild.body.threadId });
  await stop;
  const inServer = await other;
  check("nobodyIsTakenAway", ana.seen.filter(isEvent("stopped")).every((s) => s.body.threadId === inChild.body.threadId));
  const serverAt = await where(inServer);
  check("serverStopsToo", serverAt.at === "server.js:5", serverAt.at);
  check("serversVariables", (await valueOf("label + answer", serverAt.frameId)) === "'one42'", await valueOf("label + answer", serverAt.frameId));
  const threads = (await ana.request("threads", {})).body.threads;
  check("processesAreThreads", threads.length === 3 && threads.filter((t) => t.paused).length === 2 && new Set(threads.map((t) => t.id)).size === 3, JSON.stringify(threads));
  check("npmComesLast", /^npm \[/.test(threads.at(-1).name) && /^server\.js \[/.test(threads.find((t) => t.id === inServer.body.threadId).name), threads.map((t) => t.name).join(", "));

  // The server carries on and ends the child, which is still paused: the script is over, for both.
  let ended = over();
  await ana.request("continue", { threadId: inServer.body.threadId });
  await ended;
  check("scriptEnds", output().includes("server got one 42"), output().slice(-160));
  check("watcherSeesTheEnd", ben.seen.some(isEvent("terminated")));

  // One process of two carries on: the other, still paused, is what everyone sees next.
  toggleBreakpoint(doc, ids["child.js"], 3);
  toggleBreakpoint(doc, ids["child.js"], 5);
  stop = stopped();
  other = alsoPaused();
  npm("keep");
  const server = await stop;
  const child = await other;
  check("bothPaused", (await where(server)).at === "server.js:5" && (await where(child)).at === "child.js:5");
  const cleared = ana.next((m) => m.type === "cc" && m.event === "breakpoints" && m.body.fileId === ids["child.js"] && !m.body.breakpoints.length);
  toggleBreakpoint(doc, ids["child.js"], 5);
  await cleared;
  // The one nobody is at carries on by itself; it's running, and gets a breakpoint set now.
  const carriedOn = ana.next(isEvent("thread", (b) => b.reason === "continued"));
  await ana.request("continue", { threadId: child.body.threadId });
  check("otherCarriesOnAlone", (await carriedOn).body.threadId === child.body.threadId && ana.seen.filter(isSession(() => true)).at(-1).body.stopped?.threadId === server.body.threadId);
  other = alsoPaused();
  toggleBreakpoint(doc, ids["child.js"], 5);
  const again = await other;
  check("breakpointReachesRunningChild", again.body.threadId === child.body.threadId && (await where(again)).at === "child.js:5");
  // The one everyone is at carries on: they go to the other.
  stop = stopped();
  await ana.request("continue", { threadId: server.body.threadId });
  check("otherIsNext", (await stop).body.threadId === child.body.threadId);
  check("stillPaused", ana.seen.filter(isSession(() => true)).at(-1).body.state === "stopped");
  ended = over();
  ana.cc("stop");
  await ended;
  check("stoppedWhilePaused", true);

  // Scripts of more than one command, and with no Node in them at all.
  toggleBreakpoint(doc, ids["second.js"], 2);
  stop = stopped();
  npm("chain");
  const second = await stop;
  check("secondCommandStops", (await where(second)).at === "second.js:2" && output().includes("first ran"));
  ended = over();
  await ana.request("continue", { threadId: second.body.threadId });
  await ended;
  ended = over();
  npm("shell", { stopOnEntry: true });
  await ended;
  check("scriptWithoutNode", output().includes("no node here") && output().includes("Stop on entry needs a program"), output().slice(-200));

  // TypeScript compiled to dist/, by its source map; a worker thread.
  toggleBreakpoint(doc, ids["src/main.ts"], 4);
  stop = stopped();
  npm("dist");
  const compiled = await stop;
  const compiledAt = await where(compiled);
  check("compiledStopsInSource", compiledAt.at === "src/main.ts:4", compiledAt.at);
  ended = over();
  await ana.request("continue", { threadId: compiled.body.threadId });
  await ended;
  toggleBreakpoint(doc, ids["workers.js"], 5);
  stop = stopped();
  ana.cc("start", { path: `${dir}/workers.js`, stateVector: stateVector() });
  const worker = await stop;
  const workerAt = await where(worker);
  check("workerStops", workerAt.at === "workers.js:5" && (await valueOf("tripled", workerAt.frameId)) === "42", workerAt.at);
  ended = over();
  await ana.request("continue", { threadId: worker.body.threadId });
  await ended;

  // A program of the room's packages, found as npm finds it, with flags for it and a file; and node with a flag.
  await inSandbox(`mkdir -p "/workspace/${dir}/node_modules/.bin" && printf '#!/bin/sh\\necho "ran by mine $1"\\nshift\\nexec node "$@"\\n' > "/workspace/${dir}/node_modules/.bin/mine" && chmod +x "/workspace/${dir}/node_modules/.bin/mine"`);
  ended = over();
  ana.cc("start", { path: `${dir}/first.js`, runtimeExecutable: "mine", runtimeArgs: ["--fast"], stateVector: stateVector() });
  await ended;
  check("packagesProgramRuns", output().includes("ran by mine --fast") && output().split("first ran").length > 2, output().slice(-200));
  ended = over();
  ana.cc("start", { path: `${dir}/first.js`, runtimeArgs: ["--title=mine", "--trace-uncaught"], stateVector: stateVector() });
  await ended;
  check("nodeWithFlags", output().includes("--trace-uncaught"), output().slice(-200));

  // Stop ends everything the script started.
  const staying = ana.next(isEvent("output", (b) => (b.output ?? "").includes("staying")), 60_000);
  npm("stay");
  await staying;
  const running = () => inSandbox(`ps -eo args | grep -c "[s]etInterval.*${dir}"; true`);
  const before = Number(await running());
  ended = over();
  ana.cc("stop");
  await ended;
  await new Promise((resolve) => setTimeout(resolve, 1500));
  check("stopEndsEveryProcess", before === 1 && Number(await running()) === 0, `${before} before, ${await running()} after`);

  // The same when the debugger doesn't get round to it, as on a slow machine: stopped in its tracks, it can't end anything itself.
  const stuck = ana.next(isEvent("output", (b) => (b.output ?? "").includes("staying")), 60_000);
  npm("stay");
  await stuck;
  const held = await inSandbox("pkill -STOP -f '[d]apDebugServer'; sleep 0.2; ps -eo stat,args | grep '[d]apDebugServer' | cut -c1; true", "10001");
  ended = over();
  ana.cc("stop");
  await ended;
  await new Promise((resolve) => setTimeout(resolve, 2000));
  check("stopEndsThemWithoutTheDebugger", held.trim() === "T" && Number(await running()) === 0, `debugger ${held.trim()}, ${await running()} after`);

  // What can't run says why.
  const says = async (start) => {
    const why = ana.next(isEvent("output", (b) => b.category === "stderr" && /runtimeExecutable/.test(b.output ?? "")), 30_000);
    const done = over();
    ana.cc("start", { cwd: dir, stateVector: stateVector(), ...start });
    const text = (await why).body.output;
    await done;
    return text;
  };
  check("missingProgramExplained", (await says({ runtimeExecutable: "vitest-nope" })).includes("doesn't have vitest-nope"));
  check("missingFileExplained", (await says({ runtimeExecutable: `${dir}/first.js` })).includes("isn't a program it can run"));
  const refused = async (start) => {
    ana.cc("start", start);
    return (await ana.next((m) => m.type === "cc" && m.event === "error")).body.message;
  };
  check("outsideRefused", /can't be debugged/.test(await refused({ runtimeExecutable: "../../bin/sh" })) && /can't be debugged/.test(await refused({ runtimeExecutable: "/bin/sh" })) && /goes in runtimeArgs/.test(await refused({ runtimeExecutable: "sh -c id" })));
  check("onlyForNode", /are for JavaScript/.test(await refused({ path: `${dir}/x.py`, runtimeExecutable: "npm" })));
} catch (error) {
  check("flowCompletes", false, error instanceof Error ? error.stack : String(error));
  console.log(ana.seen.slice(-14).map((m) => `      ${JSON.stringify(m).slice(0, 260)}`).join("\n")); // what came last
} finally {
  await finish([ana, ben], dir, Object.values(ids));
}
