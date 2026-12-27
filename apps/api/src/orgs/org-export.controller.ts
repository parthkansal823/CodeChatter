/** Export an organisation, for its owners only: what there is, a download to start, how far it's got, and the zip itself. */
import type { AuthSession } from "@codechatter/auth";
import type { OrgExportProgress, OrgExportTicket, OrgExportView } from "@codechatter/contracts";
import { Controller, Get, Header, Param, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";

import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { OrgExportService } from "./org-export.service.js";

const OrgId = z.string().trim().min(1).max(64);
const ExportId = z.uuid();

@Controller("orgs/:orgId/export")
export class OrgExportController {
  constructor(private readonly exports: OrgExportService) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  view(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string): Promise<OrgExportView> {
    return this.exports.view(orgId, session.user.id);
  }

  @Post()
  @Header("Cache-Control", "private, no-store")
  create(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string): Promise<OrgExportTicket> {
    return this.exports.create(orgId, session.user.id);
  }

  @Get(":exportId")
  @Header("Cache-Control", "private, no-store")
  progress(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Param("exportId", new ZodPipe(ExportId)) id: string): Promise<OrgExportProgress> {
    return this.exports.progress(orgId, session.user.id, id);
  }

  /** The file, for the browser to save as it comes. Works once: the id is from the POST. */
  @Get(":exportId/zip")
  zip(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Param("exportId", new ZodPipe(ExportId)) id: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    return this.exports.send(orgId, session.user, id, request, response);
  }
}
