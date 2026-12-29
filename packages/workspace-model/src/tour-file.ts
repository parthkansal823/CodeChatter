/** Code tours as .tour files, the format of VS Code's CodeTour extension: out of a room, and into another one. */
import * as Y from "yjs";

import { flatten, listTree, textOf } from "./model.js";
import { addAnchoredTourStop, addTour, addUnplacedTourStop, captureTourStop, deleteTour, listTours, MAX_TOURS, MAX_TOUR_DESCRIPTION, MAX_TOUR_NOTE, MAX_TOUR_STOPS, MAX_TOUR_TITLE, resolveTourStop, type Tour } from "./tours.js";

/** Far more than a tour's words can be; anything longer isn't one. */
export const MAX_TOUR_FILE_BYTES = 5_000_000;

type Point = { line: number; character: number };
type Step = { title: string; description: string; file?: string; line?: number; selection?: { start: Point; end: Point } };

const filesOf = (doc: Y.Doc) => flatten(listTree(doc)).filter((node) => node.kind === "file");

/** A tour as CodeTour reads it. A stop whose lines are gone keeps its words, as a step without a file. */
export function tourFile(files: Y.Doc, tour: Tour): string {
  const paths = new Map(filesOf(files).map((file) => [file.id, file.path]));
  const steps = tour.stops.map((stop): Step => {
    const words = { title: stop.title, description: stop.note };
    const place = resolveTourStop(files, stop);
    const path = paths.get(stop.fileId);
    if (!place || !path) return words;
    const lines = (textOf(files, stop.fileId)?.toString() ?? "").split("\n");
    return {
      file: path,
      // CodeTour shows a step's words under this line, and marks the selection.
      line: place.endLine,
      ...words,
      selection: { start: { line: place.startLine, character: 1 }, end: { line: place.endLine, character: (lines[place.endLine - 1]?.length ?? 0) + 1 } },
    };
  });
  return `${JSON.stringify({ $schema: "https://aka.ms/codetour-schema", title: tour.title, ...(tour.description && { description: tour.description }), steps }, null, 2)}\n`;
}

export type ImportedTour = { tourId: string; title: string; stops: number; /** Stops whose file or lines this room doesn't have: they came without lines. */ unplaced: number; /** Steps past what a tour can hold. */ left: number };

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.trim().slice(0, max) : "");
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const lineOf = (value: unknown): number | null => (Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : null);

/** CodeTour's steps have a title only when someone gave one: the first words of the note stand in. */
function titleOf(step: Record<string, unknown>, index: number): string {
  const first = text(step.description, MAX_TOUR_NOTE).split("\n").find((line) => line.trim()) ?? "";
  return text(step.title, MAX_TOUR_TITLE) || first.replace(/^[#>*\-\s]+/, "").replace(/[*_`]/g, "").trim().slice(0, 80) || `Step ${index + 1}`;
}

/** Adds the tour in a .tour file to the room, in one change. What can't be read is said in words for the person who chose the file. */
export function importTourFile(doc: Y.Doc, files: Y.Doc, content: string, by: { createdBy: string; fileName?: string }): ImportedTour | { error: string } {
  if (content.length > MAX_TOUR_FILE_BYTES) return { error: "This file is too big to be a tour." };
  let read: Record<string, unknown>;
  try {
    // Editors on Windows can start a file with a byte order mark, which JSON doesn't allow.
    read = record(JSON.parse(content.replace(/^\uFEFF/, "")));
  } catch {
    return { error: "This file isn't a tour: it couldn't be read as JSON." };
  }
  if (!Array.isArray(read.steps)) return { error: "This file isn't a tour: it has no steps." };
  if (!read.steps.length) return { error: "This tour has no steps." };
  if (listTours(doc).length >= MAX_TOURS) return { error: `The room already has ${MAX_TOURS} tours.` };
  const steps = read.steps.slice(0, MAX_TOUR_STOPS).map(record);
  const title = text(read.title, MAX_TOUR_TITLE) || text(by.fileName?.replace(/\.(tour|json)$/i, ""), MAX_TOUR_TITLE) || "Imported tour";
  const byPath = new Map(filesOf(files).map((file) => [file.path, file.id]));
  let unplaced = 0, stops = 0, tourId: string | null = null;
  doc.transact(() => {
    tourId = addTour(doc, { title, description: text(read.description, MAX_TOUR_DESCRIPTION), createdBy: by.createdBy });
    if (!tourId) return;
    for (const [index, step] of steps.entries()) {
      const words = { title: titleOf(step, index), note: text(step.description, MAX_TOUR_NOTE) };
      const fileId = byPath.get(text(step.file, 4096).replaceAll("\\", "/").replace(/^(\.?\/)+/, ""));
      const range = record(step.selection), start = lineOf(record(range.start).line), end = lineOf(record(range.end).line);
      const line = lineOf(step.line);
      const from = start && end && end >= start ? start : line, to = start && end && end >= start ? end : line;
      const anchor = fileId && from && to ? captureTourStop(files, fileId, from, to) : null;
      if (anchor ? addAnchoredTourStop(doc, files, tourId, { anchor, ...words }) : addUnplacedTourStop(doc, tourId, { fileId, ...words })) stops++;
      if (!anchor) unplaced++;
    }
    if (!stops) { deleteTour(doc, tourId); tourId = null; }
  }, "code-tours");
  return tourId ? { tourId, title, stops, unplaced, left: read.steps.length - steps.length } : { error: "This tour couldn't be added. Try again." };
}
