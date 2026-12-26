/** Takes what the web app reports about itself. For signed-in people only, and nothing about them is kept: metrics by page, and an error in the log without whose it was. */
import { WebTelemetry } from "@codechatter/contracts";
import { Body, Controller, HttpCode, Logger, Post } from "@nestjs/common";

import { ZodPipe } from "../common/zod.pipe.js";
import { forLog, recordWebTelemetry } from "./web-metrics.js";

@Controller("telemetry")
export class TelemetryController {
  private readonly logger = new Logger("Browser");

  @Post()
  @HttpCode(204)
  report(@Body(new ZodPipe(WebTelemetry)) report: WebTelemetry): void {
    recordWebTelemetry(report);
    for (const { message, stack, digest } of report.errors) {
      this.logger.warn(`${report.page}: ${forLog(message)}${digest ? ` (reference ${forLog(digest)})` : ""}${stack ? ` | ${forLog(stack)}` : ""}`);
    }
  }
}
