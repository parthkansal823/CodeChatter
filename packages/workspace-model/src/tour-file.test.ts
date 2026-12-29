/** Tours go out as CodeTour's .tour files and come into another room, on its own files. */
import assert from "node:assert/strict";
import * as Y from "yjs";

import { createFile, createFileAtPath, textOf } from "./model.js";
import { importTourFile, tourFile, type ImportedTour } from "./tour-file.js";
import { addTour, addTourStop, listTours, MAX_TOUR_STOPS, MAX_TOURS, NO_FILE, resolveTourStop } from "./tours.js";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const by = { createdBy: "ana" };
const imported = (result: ReturnType<typeof importTourFile>): ImportedTour => { if ("error" in result) throw new Error(result.error); return result; };
const code = "one\ntwo\nthree\nfour\n";

function room() {
  const files = new Y.Doc(), tours = new Y.Doc();
  createFileAtPath(files, "src/main.ts", code);
  createFile(files, { name: "README.md", content: "# Hello\n" });
  return { files, tours };
}

test("a tour goes out with its files, lines and words, and comes into another room the same", () => {
  const from = room(), to = room();
  const tourId = addTour(from.tours, { title: "Start here", description: "For new people", createdBy: "ana" })!;
  const file = [...from.files.getMap("nodes").keys()].find((id) => textOf(from.files, id)?.toString() === code)!;
  addTourStop(from.tours, from.files, tourId, { fileId: file, startLine: 2, endLine: 3, title: "The middle", note: "**Why** it's here" });
  addTourStop(from.tours, from.files, tourId, { fileId: file, startLine: 1, title: "The top" });
  const out = tourFile(from.files, listTours(from.tours)[0]!);
  assert.deepEqual(JSON.parse(out), {
    $schema: "https://aka.ms/codetour-schema",
    title: "Start here",
    description: "For new people",
    steps: [
      { file: "src/main.ts", line: 3, title: "The middle", description: "**Why** it's here", selection: { start: { line: 2, character: 1 }, end: { line: 3, character: 6 } } },
      { file: "src/main.ts", line: 1, title: "The top", description: "", selection: { start: { line: 1, character: 1 }, end: { line: 1, character: 4 } } },
    ],
  });
  const result = imported(importTourFile(to.tours, to.files, out, { createdBy: "ben" }));
  assert.deepEqual([result.title, result.stops, result.unplaced, result.left], ["Start here", 2, 0, 0]);
  const tour = listTours(to.tours)[0]!;
  assert.deepEqual([tour.createdBy, tour.description], ["ben", "For new people"]);
  assert.deepEqual(tour.stops.map((stop) => [stop.title, stop.note, resolveTourStop(to.files, stop)?.startLine, resolveTourStop(to.files, stop)?.endLine]), [["The middle", "**Why** it's here", 2, 3], ["The top", "", 1, 1]]);
});

test("a tour recorded in VS Code comes in: steps by line, without titles, with Windows paths and a byte order mark", () => {
  const f = room();
  const recorded = JSON.stringify({ $schema: "https://aka.ms/codetour-schema", title: "Recorded", steps: [
    { file: "src\\main.ts", line: 2, description: "### The second line\n\nIt does this." },
    { file: "./README.md", line: 1, description: "" },
  ] });
  const result = imported(importTourFile(f.tours, f.files, `\uFEFF${recorded}`, by));
  assert.equal(result.unplaced, 0);
  assert.deepEqual(listTours(f.tours)[0]!.stops.map((stop) => [stop.title, resolveTourStop(f.files, stop)?.startLine]), [["The second line", 2], ["Step 2", 1]]);
});

test("steps this room has no lines for come without any, with their words, and are counted", () => {
  const f = room();
  const steps = [
    { title: "Words only", description: "No file" },
    { title: "Another project's", description: "x", file: "lib/other.ts", line: 1 },
    { title: "Past the end", description: "x", file: "src/main.ts", line: 900 },
    { title: "Backwards", description: "x", file: "src/main.ts", line: 4, selection: { start: { line: 3, character: 1 }, end: { line: 2, character: 1 } } },
    { title: "A folder", description: "x", file: "src", line: 1 },
    "not a step",
  ];
  const result = imported(importTourFile(f.tours, f.files, JSON.stringify({ steps }), { ...by, fileName: "Tour of the app.tour" }));
  assert.deepEqual([result.title, result.stops, result.unplaced], ["Tour of the app", 6, 5]);
  const stops = listTours(f.tours)[0]!.stops;
  assert.deepEqual(stops.map((stop) => resolveTourStop(f.files, stop)?.startLine ?? null), [null, null, null, 4, null, null]);
  assert.deepEqual(stops.map((stop) => stop.fileId === NO_FILE), [true, true, false, false, true, true]);
  // Out again, those are steps without a file, which CodeTour shows as words alone.
  const again = JSON.parse(tourFile(f.files, listTours(f.tours)[0]!)) as { steps: Array<Record<string, unknown>> };
  assert.deepEqual(again.steps.map((step) => step.file ?? null), [null, null, null, "src/main.ts", null, null]);
});

test("what isn't a tour is refused in words, and nothing is added", () => {
  const f = room();
  for (const [content, said] of [["not json", "couldn't be read"], ["[]", "no steps"], ["null", "no steps"], ['{"steps":{}}', "no steps"], ['{"steps":[]}', "no steps"]] as const) {
    const result = importTourFile(f.tours, f.files, content, by);
    assert.ok("error" in result && result.error.includes(said), `${content}: ${JSON.stringify(result)}`);
  }
  assert.equal(listTours(f.tours).length, 0);
});

test("a tour past the limits is cut and says so, and a full room takes no more", () => {
  const f = room();
  const steps = Array.from({ length: MAX_TOUR_STOPS + 3 }, () => ({ title: "x", description: "y", file: "src/main.ts", line: 1 }));
  assert.deepEqual([imported(importTourFile(f.tours, f.files, JSON.stringify({ title: "Long", steps }), by))].map(({ stops, left }) => [stops, left]), [[MAX_TOUR_STOPS, 3]]);
  while (listTours(f.tours).length < MAX_TOURS) addTour(f.tours, { title: "Another", createdBy: "ana" });
  const full = importTourFile(f.tours, f.files, JSON.stringify({ steps: steps.slice(0, 1) }), by);
  assert.ok("error" in full && full.error.includes(String(MAX_TOURS)));
});
