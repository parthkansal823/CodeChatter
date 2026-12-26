import type { AuthSession } from "@codechatter/auth";
import { DuckdbChangeInput, DuckdbPreviewInput, DuckdbQueryInput, DuckdbTarget, RoomCode, SqliteTarget, type DatabaseSchema, type DatabaseTable, type DuckdbListing, type QueryResult, type RowChangeResult } from "@codechatter/contracts";
import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res, ServiceUnavailableException } from "@nestjs/common";
import type { Request, Response } from "express";
import type { z } from "zod";

import { AuditService } from "../audit/audit.service.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient, RunnerUnavailableError } from "../runner/runner.client.js";
import { exportView, sendDownload } from "./send-download.js";

/**
 * DuckDB in the Databases tool (runner: duckdb.ts): the room's DuckDB files, and SQL
 * over its CSV, Parquet and JSON files. As for SQLite, anyone in the room may look
 * (they can read the room's files anyway), and the query console needs terminal
 * rights: it can change a file, or write one with COPY.
 */
@Controller("rooms/:roomId/duckdb")
export class DuckdbController {
  constructor(
    private readonly rooms: RoomsService,
    private readonly runner: RunnerClient,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async files(@CurrentSession() session: AuthSession, @Param("roomId", new ZodPipe(RoomCode)) roomId: string): Promise<DuckdbListing> {
    await this.rooms.require(roomId, session.user.id, "room.view");
    return this.ask(() => this.runner.fileDatabase<DuckdbListing>("duckdb", roomId, session.user, "files"));
  }

  @Post("tables")
  @HttpCode(200)
  async tables(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Body(new ZodPipe(DuckdbTarget)) input: z.infer<typeof DuckdbTarget>,
  ): Promise<DatabaseTable[]> {
    await this.rooms.require(roomId, session.user.id, "room.view");
    return this.ask(() => this.runner.fileDatabase<DatabaseTable[]>("duckdb", roomId, session.user, "tables", input));
  }

  @Post("schema")
  @HttpCode(200)
  async schema(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Body(new ZodPipe(DuckdbTarget)) input: z.infer<typeof DuckdbTarget>,
  ): Promise<DatabaseSchema> {
    await this.rooms.require(roomId, session.user.id, "room.view");
    return this.ask(() => this.runner.fileDatabase<DatabaseSchema>("duckdb", roomId, session.user, "schema", input));
  }

  /** A row added, changed or deleted in the table browser: the same rights as writing the SQL for it. */
  @Post("change")
  @HttpCode(200)
  async change(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Body(new ZodPipe(DuckdbChangeInput)) input: z.infer<typeof DuckdbChangeInput>,
  ): Promise<RowChangeResult> {
    await this.rooms.require(roomId, session.user.id, "terminal.open");
    return this.ask(() => this.runner.fileDatabase<RowChangeResult>("duckdb", roomId, session.user, "change", input));
  }

  @Post("preview")
  @HttpCode(200)
  async preview(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Body(new ZodPipe(DuckdbPreviewInput)) input: z.infer<typeof DuckdbPreviewInput>,
  ): Promise<QueryResult> {
    await this.rooms.require(roomId, session.user.id, "room.view");
    return this.ask(() => this.runner.fileDatabase<QueryResult>("duckdb", roomId, session.user, "preview", input));
  }

  @Post("query")
  @HttpCode(200)
  async query(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Body(new ZodPipe(DuckdbQueryInput)) input: z.infer<typeof DuckdbQueryInput>,
  ): Promise<QueryResult> {
    await this.rooms.require(roomId, session.user.id, "terminal.open");
    return this.ask(() => this.runner.fileDatabase<QueryResult>("duckdb", roomId, session.user, "query", input));
  }

  /** A whole table or data file as CSV, as filtered and sorted in the table browser. */
  @Get("export")
  async export(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Query("view") view: string | undefined,
    @Req() request: Request,
    @Res() res: Response,
  ) {
    const { room } = await this.rooms.require(roomId, session.user.id, "code.run");
    const table = exportView(DuckdbPreviewInput, view);
    const upstream = await this.ask(() => this.runner.fileDatabaseStream("duckdb", roomId, session.user, `export?view=${encodeURIComponent(JSON.stringify(table))}`, { method: "GET" }));
    await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "duckdb.export", targetType: "room", targetId: roomId, data: { path: table.path, table: table.name } }, request);
    await sendDownload(upstream, res);
  }

  /** A backup: the DuckDB file itself, at rest. */
  @Get("dump")
  async dump(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Query(new ZodPipe(SqliteTarget)) target: z.infer<typeof SqliteTarget>,
    @Req() request: Request,
    @Res() res: Response,
  ) {
    const { room } = await this.rooms.require(roomId, session.user.id, "code.run");
    const upstream = await this.ask(() => this.runner.fileDatabaseStream("duckdb", roomId, session.user, `dump?path=${encodeURIComponent(target.path)}`, { method: "GET" }));
    await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "duckdb.dump", targetType: "room", targetId: roomId, data: { path: target.path } }, request);
    await sendDownload(upstream, res);
  }

  private async ask<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }
}
