/**
 * Pages published to the web, for anyone with their link (contracts/published.ts). Nothing is kept for it: the page is read as it is now, so taking it back,
 * or putting it in the bin, closes the link. An organisation that keeps its rooms to its own people has no public pages either.
 */
import { publicPages, publishedFiles, withoutSecrets, type PageLink, type PublicPages, type PublishedPage } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";

import { CollabClient } from "../collab/collab.client.js";
import { isGuest } from "../demo/guest-domain.js";
import { DB } from "../infra/tokens.js";
import { OrgPoliciesService } from "../orgs/org-policies.service.js";

/** A page and what opens it: its link's token, or null for the address its author chose. */
export type Opened = Omit<PageLink, "token"> & { token: string | null };

/** A page's pictures are asked for one by one, right after it. */
const REMEMBERED_MS = 10_000;
const REMEMBERED = 500;

@Injectable()
export class PublishedService {
  private readonly pictures = new Map<string, { until: number; files: Set<string> }>();

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly collab: CollabClient,
    private readonly policies: OrgPoliciesService,
  ) {}

  /** Null for a link that opens nothing, whatever the reason. */
  async page(link: Opened): Promise<PublishedPage | null> {
    const page = (await this.isAllowed(link.roomId)) ? await this.collab.published(link) : null;
    if (!page) {
      this.pictures.delete(keyOf(link));
      return null;
    }
    this.remember(link, publishedFiles(page.blocks));
    return withoutSecrets(page);
  }

  /** Whether this file of the room is a picture on the page. */
  async hasPicture(link: Opened, sha256: string): Promise<boolean> {
    const known = this.pictures.get(keyOf(link));
    if (known && known.until > Date.now()) return known.files.has(sha256) && (await this.isAllowed(link.roomId));
    return Boolean(await this.page(link)) && Boolean(this.pictures.get(keyOf(link))?.files.has(sha256));
  }

  /** Whether anything of this room may be public, or why not. Null for a room that's gone or archived. */
  async pagesOf(roomId: string): Promise<PublicPages | null> {
    const { rooms, user } = schema;
    const [room] = await this.handle.db
      .select({ orgId: rooms.orgId, kind: rooms.kind, email: user.email })
      .from(rooms)
      .leftJoin(user, eq(rooms.createdBy, user.id))
      .where(and(eq(rooms.id, roomId), isNull(rooms.archivedAt)))
      .limit(1);
    return room ? publicPages(await this.policies.of(room.orgId), { kind: room.kind, guest: isGuest(room.email) }) : null;
  }

  private async isAllowed(roomId: string): Promise<boolean> {
    return (await this.pagesOf(roomId)) === "allowed";
  }

  private remember(link: Opened, files: Set<string>): void {
    const key = keyOf(link);
    this.pictures.delete(key);
    this.pictures.set(key, { until: Date.now() + REMEMBERED_MS, files });
    // The oldest is first.
    if (this.pictures.size > REMEMBERED) this.pictures.delete(this.pictures.keys().next().value!);
  }
}

const keyOf = ({ roomId, pageId, token }: Opened) => `${roomId}/${pageId}/${token ?? ""}`;
