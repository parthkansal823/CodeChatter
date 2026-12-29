/** Giving a room's published page an address of its own, and taking it away (Docs, Share). Reading it by that address: published.controller.ts. */
import type { AuthSession } from "@codechatter/auth";
import { PageLink, type PageAddressView, SetPageAddress } from "@codechatter/contracts";
import { Body, Controller, Delete, ForbiddenException, Get, Param, Put, Req } from "@nestjs/common";
import type { Request } from "express";

import { AuditService } from "../audit/audit.service.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { PageAddressesService } from "./page-addresses.service.js";
import { PublishedService } from "./published.service.js";

const Page = PageLink.pick({ roomId: true, pageId: true });
type Page = { roomId: string; pageId: string };

@Controller("rooms/:roomId/pages/:pageId/address")
export class PageAddressesController {
  constructor(
    private readonly rooms: RoomsService,
    private readonly addresses: PageAddressesService,
    private readonly published: PublishedService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async view(@CurrentSession() session: AuthSession, @Param(new ZodPipe(Page)) { roomId, pageId }: Page): Promise<PageAddressView> {
    const { room } = await this.rooms.require(roomId, session.user.id, "room.view");
    return this.addresses.view(room, pageId);
  }

  @Put()
  async set(@CurrentSession() session: AuthSession, @Param(new ZodPipe(Page)) { roomId, pageId }: Page, @Body(new ZodPipe(SetPageAddress)) input: Required<SetPageAddress>, @Req() request: Request): Promise<PageAddressView> {
    const { room } = await this.rooms.require(roomId, session.user.id, "files.edit");
    if ((await this.published.pagesOf(roomId)) !== "allowed") throw new ForbiddenException("This room's pages can't be published.");
    const view = await this.addresses.set(room, pageId, session.user.id, input);
    await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "page.address", targetType: "room", targetId: roomId, data: { page: pageId, address: `${view.space}/${view.name}` } }, request);
    return view;
  }

  @Delete()
  async remove(@CurrentSession() session: AuthSession, @Param(new ZodPipe(Page)) { roomId, pageId }: Page, @Req() request: Request): Promise<PageAddressView> {
    const { room } = await this.rooms.require(roomId, session.user.id, "files.edit");
    const gone = await this.addresses.remove(roomId, pageId);
    if (gone) await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "page.address.remove", targetType: "room", targetId: roomId, data: { page: pageId, address: gone } }, request);
    return this.addresses.view(room, pageId);
  }
}
