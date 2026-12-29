/** Pages published to the web (published.service.ts), by their link or by an address of their own. Nobody has to be signed in, and who's reading isn't looked at. */
import { blobKey, blobView, PageAddress, PageLink, type PublishedPage } from "@codechatter/contracts";
import { Controller, Get, Header, HttpException, HttpStatus, Inject, Injectable, NotFoundException, Param, Req, Res } from "@nestjs/common";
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
import { PageAddressesService } from "./page-addresses.service.js";
import { type Opened, PublishedService } from "./published.service.js";

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const Picture = PageLink.extend({ sha256: Sha256 });
const PictureAt = PageAddress.extend({ sha256: Sha256 });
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

const tooMany = (seconds: number) => new HttpException(`That's a lot of pages. Try again in ${seconds} seconds.`, HttpStatus.TOO_MANY_REQUESTS);

/** What a reader gets, however they asked for the page. */
@Injectable()
export class PublishedReading {
  private readonly readers: RateLimiter;
  private readonly guesses: RateLimiter;

  constructor(
    @Inject(VALKEY) redis: Redis,
    @Inject(ROOM_FILES) private readonly files: RoomFiles | null,
    private readonly published: PublishedService,
    private readonly addresses: PageAddressesService,
  ) {
    // For an address, which an office or a school can share.
    this.readers = new RateLimiter(redis, { limit: 300, windowSeconds: 60, prefix: "published" });
    // A name is easier to guess than a link: whoever tries one after the other soon has to wait, also for those that are right.
    this.guesses = new RateLimiter(redis, { limit: 40, windowSeconds: 60, prefix: "published-guess" });
  }

  async page(link: Opened, request: Request): Promise<PublishedPage> {
    await this.allow(request);
    const page = await this.published.page(link);
    if (!page) throw new NotFoundException(NOTHING);
    return page;
  }

  /** A picture on the page. No other file of the room, however its address was found. */
  async picture(link: Opened, sha256: string, request: Request, response: Response): Promise<void> {
    await this.allow(request);
    const object = this.files && (await this.published.hasPicture(link, sha256)) ? await this.files.get(blobKey(link.roomId, sha256)) : null;
    if (!object || blobView(object.contentType) !== "image") throw new NotFoundException(NOTHING);
    response.set({ ...blobResponseHeaders({ type: object.contentType, sha256 }), "Cache-Control": "private, max-age=3600", "X-Robots-Tag": "noindex, nofollow" });
    response.status(200).end(object.body);
  }

  /** Reads what's at an address. One that's nobody's and one whose page isn't published are the same to whoever tries them. */
  async at<T>(address: PageAddress, request: Request, read: (link: Opened) => Promise<T>): Promise<T> {
    const who = addressKey(request.ip ?? "unknown");
    const guesses = await this.guesses.peek(who);
    if (guesses.remaining === 0) throw tooMany(guesses.resetSeconds);
    try {
      const page = await this.addresses.find(address);
      if (!page) throw new NotFoundException(NOTHING);
      return await read({ ...page, token: null });
    } catch (error) {
      if (error instanceof NotFoundException) await this.guesses.hit(who);
      throw error;
    }
  }

  private async allow(request: Request): Promise<void> {
    const limit = await this.readers.hit(addressKey(request.ip ?? "unknown"));
    if (!limit.allowed) throw tooMany(limit.retryAfterSeconds);
  }
}

@Public()
@Controller("published/:roomId/:pageId/:token")
export class PublishedController {
  constructor(private readonly reading: PublishedReading) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @Header("X-Robots-Tag", "noindex, nofollow")
  page(@Param(new LinkPipe(PageLink)) link: PageLink, @Req() request: Request): Promise<PublishedPage> {
    return this.reading.page(link, request);
  }

  @Get("pictures/:sha256")
  picture(@Param(new LinkPipe(Picture)) { sha256, ...link }: z.infer<typeof Picture>, @Req() request: Request, @Res() response: Response): Promise<void> {
    return this.reading.picture(link, sha256, request, response);
  }
}

/** The same by the address its author chose (page-addresses.controller.ts). */
@Public()
@Controller("published-at/:space/:name")
export class AddressedController {
  constructor(private readonly reading: PublishedReading) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @Header("X-Robots-Tag", "noindex, nofollow")
  page(@Param(new LinkPipe(PageAddress)) address: PageAddress, @Req() request: Request): Promise<PublishedPage> {
    return this.reading.at(address, request, (link) => this.reading.page(link, request));
  }

  @Get("pictures/:sha256")
  picture(@Param(new LinkPipe(PictureAt)) { sha256, ...address }: z.infer<typeof PictureAt>, @Req() request: Request, @Res() response: Response): Promise<void> {
    return this.reading.at(address, request, (link) => this.reading.picture(link, sha256, request, response));
  }
}
