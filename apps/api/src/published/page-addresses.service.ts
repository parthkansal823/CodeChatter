/** The addresses people chose for their published pages (contracts/page-address.ts): which page one is for, and giving one to a page or taking it away. */
import { type PageAddress, type PageAddressView, RoomCode, type SetPageAddress, spaceName } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { ConflictException, Inject, Injectable } from "@nestjs/common";
import { and, asc, count, eq, ne } from "drizzle-orm";

import { DB } from "../infra/tokens.js";

const { organization, pageAddresses, rooms } = schema;
/** No room publishes this many. It's a limit to what a program can take of an organisation's names. */
const MOST = 200;

/** A personal workspace's organisation is one person's (auth/personal-org.ts). */
const isPersonal = (slug: string) => slug.startsWith("u-");

@Injectable()
export class PageAddressesService {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  async view(room: { id: string; orgId: string }, pageId: string): Promise<PageAddressView> {
    const { shown, key } = await this.spaceOf(room);
    const rows = await this.handle.db
      .select({ pageId: pageAddresses.pageId, name: pageAddresses.name })
      .from(pageAddresses)
      .where(and(eq(pageAddresses.roomId, room.id), eq(pageAddresses.space, key)))
      .orderBy(asc(pageAddresses.name));
    return { space: shown, name: rows.find((row) => row.pageId === pageId)?.name ?? null, others: rows.filter((row) => row.pageId !== pageId) };
  }

  /** Which page an address is for. Whether that page may be read is for whoever asks to check. */
  async find({ space, name }: PageAddress): Promise<{ roomId: string; pageId: string } | null> {
    // A room's code is in capitals, which no organisation's part of an address has.
    const byRoom = RoomCode.safeParse(space).success;
    const [found] = await this.handle.db
      .select({ roomId: pageAddresses.roomId, pageId: pageAddresses.pageId })
      .from(pageAddresses)
      .innerJoin(rooms, eq(rooms.id, pageAddresses.roomId))
      .innerJoin(organization, eq(organization.id, rooms.orgId))
      // The room is still in that organisation, and the organisation still has that name.
      .where(and(eq(pageAddresses.name, name), byRoom ? and(eq(rooms.id, space), eq(pageAddresses.space, rooms.id)) : and(eq(organization.slug, space), eq(pageAddresses.space, organization.id))))
      .limit(1);
    return found ?? null;
  }

  async set(room: { id: string; orgId: string }, pageId: string, userId: string, { name, move }: Required<SetPageAddress>): Promise<PageAddressView> {
    const { key } = await this.spaceOf(room);
    const mine = and(eq(pageAddresses.roomId, room.id), eq(pageAddresses.pageId, pageId));
    try {
      await this.handle.db.transaction(async (tx) => {
        // Two people who choose one for the same room at once take turns.
        await tx.select({ id: rooms.id }).from(rooms).where(eq(rooms.id, room.id)).for("update");
        const [taken] = await tx.select({ total: count() }).from(pageAddresses).where(and(eq(pageAddresses.roomId, room.id), ne(pageAddresses.pageId, pageId)));
        if ((taken?.total ?? 0) >= MOST) throw new ConflictException(`This room's pages have ${MOST} addresses already. Take one away first.`);
        if (move) await tx.delete(pageAddresses).where(and(eq(pageAddresses.roomId, room.id), eq(pageAddresses.space, key), eq(pageAddresses.name, name), ne(pageAddresses.pageId, pageId)));
        await tx.delete(pageAddresses).where(mine);
        await tx.insert(pageAddresses).values({ roomId: room.id, pageId, space: key, name, createdBy: userId });
      });
    } catch (error) {
      if (codeOf(error) !== "23505") throw error;
      const view = await this.view(room, pageId);
      // Nothing about whose it is, unless it's this room's own.
      throw new ConflictException(view.others.some((other) => other.name === name) ? "Another page of this room has that address." : "That address is taken. Choose another.");
    }
    return this.view(room, pageId);
  }

  /** Gives the address the page had. */
  async remove(roomId: string, pageId: string): Promise<string | null> {
    const [gone] = await this.handle.db.delete(pageAddresses).where(and(eq(pageAddresses.roomId, roomId), eq(pageAddresses.pageId, pageId))).returning({ name: pageAddresses.name });
    return gone?.name ?? null;
  }

  /** Whose names a room's addresses are among: as the address says it, and as it's kept, which a new short name for the organisation doesn't change. */
  private async spaceOf(room: { id: string; orgId: string }): Promise<{ shown: string; key: string }> {
    const [org] = await this.handle.db.select({ slug: organization.slug }).from(organization).where(eq(organization.id, room.orgId)).limit(1);
    const shown = org ? spaceName({ slug: org.slug, personal: isPersonal(org.slug) }, room.id) : room.id;
    return { shown, key: shown === room.id ? room.id : room.orgId };
  }
}

const codeOf = (error: unknown): unknown => (error as { code?: unknown; cause?: { code?: unknown } })?.code ?? (error as { cause?: { code?: unknown } })?.cause?.code;
