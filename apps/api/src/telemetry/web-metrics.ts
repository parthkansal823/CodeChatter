/** What people's browsers report, as metrics: how fast the pages felt and how often one broke. The labels are fixed lists (contracts' web-telemetry.ts). */
import type { WebTelemetry } from "@codechatter/contracts";
import { Counter, Histogram } from "prom-client";

import { metricsRegistry } from "../metrics/metrics.js";

export const webVitals = new Histogram({
  name: "codechatter_web_vital_seconds",
  help: "Page timings measured in signed-in people's browsers (LCP, INP, FCP, TTFB), by page pattern.",
  labelNames: ["name", "page"] as const,
  // Google's "good" and "poor" lines are among them: INP 0.2 and 0.5, TTFB 0.8 and 1.8, FCP 1.8 and 3, LCP 2.5 and 4.
  buckets: [0.05, 0.1, 0.2, 0.5, 0.8, 1.2, 1.8, 2.5, 3, 4, 6, 10, 20],
  registers: [metricsRegistry],
});
export const webLayoutShift = new Histogram({
  name: "codechatter_web_layout_shift",
  help: "How much a page moved while it was open (CLS, a score), by page pattern.",
  labelNames: ["page"] as const,
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1],
  registers: [metricsRegistry],
});
export const webErrors = new Counter({
  name: "codechatter_web_errors_total",
  help: "Uncaught errors in signed-in people's browsers, by page pattern.",
  labelNames: ["page"] as const,
  registers: [metricsRegistry],
});

export function recordWebTelemetry({ page, vitals, errors }: WebTelemetry): void {
  for (const { name, value } of vitals) {
    if (name === "CLS") webLayoutShift.observe({ page }, value);
    else webVitals.observe({ name, page }, value / 1000);
  }
  if (errors.length) webErrors.inc({ page }, errors.length);
}

/** An error as it goes in the log: one line, with no address's query or fragment (they can hold a token). */
export function forLog(text: string): string {
  return text
    .replace(/(\bhttps?:\/\/[^\s?#)]+)[?#][^\s)]*/g, "$1")
    .replace(/[\s\u0000-\u001f\u007f]+/g, " ")
    .trim();
}
