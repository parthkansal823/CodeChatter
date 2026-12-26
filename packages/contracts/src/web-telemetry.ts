/** What a browser reports about the app itself: how fast its pages felt, and what broke in them. Page patterns only, never an address, a room code or a name. */
import { z } from "zod";

import { WEB_PAGES } from "./web-pages.js";

export * from "./web-pages.js";

/** Google's Core Web Vitals (LCP, INP, CLS) and the two that explain them. Milliseconds, except CLS, which is a score. */
export const WEB_VITALS = ["LCP", "INP", "CLS", "FCP", "TTFB"] as const;
export type WebVital = (typeof WEB_VITALS)[number];

export const WebTelemetry = z.object({
  page: z.enum([...WEB_PAGES, "other"]),
  vitals: z.array(z.object({ name: z.enum(WEB_VITALS), value: z.number().min(0).max(600_000) })).max(20).default([]),
  errors: z
    .array(
      z.object({
        message: z.string().trim().min(1).max(300),
        stack: z.string().max(2_000).optional(),
        /** Next's reference for an error on the server, as its own log has it. */
        digest: z.string().max(100).optional(),
      }),
    )
    .max(5)
    .default([]),
});
export type WebTelemetry = z.infer<typeof WebTelemetry>;
