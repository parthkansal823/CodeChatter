"use client";

/** Reports how fast this page was (lib/telemetry.ts). Shows nothing. */
import { useReportWebVitals } from "next/web-vitals";

import { reportVital } from "@/lib/telemetry";

const report: Parameters<typeof useReportWebVitals>[0] = ({ name, value }) => reportVital({ name, value });

export function WebVitals() {
  useReportWebVitals(report);
  return null;
}
