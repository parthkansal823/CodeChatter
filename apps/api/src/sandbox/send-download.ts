import { BadRequestException } from "@nestjs/common";
import type { Response as ExpressResponse } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { z } from "zod";

/**
 * A download from the runner, passed on as it comes. When either side breaks off
 * part-way the other is broken off too, so nobody takes half a file for a whole one.
 */
export async function sendDownload(upstream: Response, res: ExpressResponse): Promise<void> {
  res.status(200).set({
    "content-type": upstream.headers.get("content-type") ?? "application/octet-stream",
    "content-disposition": upstream.headers.get("content-disposition") ?? "attachment",
    "cache-control": "no-store",
  });
  await pipeline(Readable.fromWeb(upstream.body as WebReadableStream), res).catch(() => res.destroy());
}

/** Which rows of which table to download: what the table browser asks for, as JSON in the link's `view`. */
export function exportView<T extends z.ZodType>(schema: T, view: string | undefined): z.infer<T> {
  try {
    return schema.parse(JSON.parse(view ?? ""));
  } catch {
    throw new BadRequestException("Say which table to download.");
  }
}
