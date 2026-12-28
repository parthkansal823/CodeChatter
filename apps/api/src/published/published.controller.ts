/** Pages published to the web (published.service.ts). Nobody has to be signed in, and who's reading isn't looked at. */
import { blobKey, blobView, PageLink, type PublishedPage } from "@codechatter/contracts";
import { Controller, Get, Header, HttpException, HttpStatus, Inject, NotFoundException, Param, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import type { Redis } from "ioredis";
import { z } from "zod";

import { RateLimiter } from "../ai/rate-limit.js";
import { Public } from "../auth/public.decorator.js";
import { blobResponseHeaders } from "../blobs/blob-headers.js";
import type { RoomFiles } from "../blobs/room-files.js";
import { addressKey } from "../common/api-limits.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { ROOM_FILES, VALKEY } from "../infra/tokens.js";
import { PublishedService } from "./published.service.js";

const Picture = PageLink.extend({ sha256: z.string().regex(/^[0-9a-f]{64}$/) });
/** The same for a wrong link, one that was taken back, and a room or a page that's gone. */
const NOTHING = "This page isn't published. Its link may have been turned off.";

/** Anything wrong with the link's shape is as good as a wrong link. */
class LinkPipe<S extends z.ZodType> extends ZodPipe<S> {
  override transform(value: unknown): z.infer<S> {
    try {
      return super.transform(value);
    } catch {
      throw new NotFoundException(NOTHING);
    }
  }
}

@Public()
@Controller("published/:roomId/:pageId/:token")
export class PublishedController {
  private readonly readers: RateLimiter;

  constructor(
    @Inject(VALKEY) redis: Redis,
    @Inject(ROOM_FILES) private readonly files: RoomFiles | null,
    private readonly published: PublishedService,
  ) {
    // For an address, which an office or a school can share.
    this.readers = new RateLimiter(redis, { limit: 300, windowSeconds: 60, prefix: "published" });
  }

  @Get()
  @Header("Cache-Control", "no-store")
  @Header("X-Robots-Tag", "noindex, nofollow")
  async page(@Param(new LinkPipe(PageLink)) link: PageLink, @Req() request: Request): Promise<PublishedPage> {
    await this.allow(request);
    const page = await this.published.page(link);
    if (!page) throw new NotFoundException(NOTHING);
    return page;
  }

  /** A picture on the page. No other file of the room, however its address was found. */
  @Get("pictures/:sha256")
  async picture(@Param(new LinkPipe(Picture)) { sha256, ...link }: z.infer<typeof Picture>, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.allow(request);
    const object = this.files && (await this.published.hasPicture(link, sha256)) ? await this.files.get(blobKey(link.roomId, sha256)) : null;
    if (!object || blobView(object.contentType) !== "image") throw new NotFoundException(NOTHING);
    response.set({ ...blobResponseHeaders({ type: object.contentType, sha256 }), "Cache-Control": "private, max-age=3600", "X-Robots-Tag": "noindex, nofollow" });
    response.status(200).end(object.body);
  }

  private async allow(request: Request): Promise<void> {
    const limit = await this.readers.hit(addressKey(request.ip ?? "unknown"));
    if (!limit.allowed) throw new HttpException(`That's a lot of pages. Try again in ${limit.retryAfterSeconds} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
  }
}
