import { ensurePersonalOrg, type AuthSession } from "@codechatter/auth";
import { DeleteAccountInput, type AccountDeletionView } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Body, Controller, Get, Header, HttpCode, Inject, PayloadTooLargeException, Post, Put } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { DB } from "../infra/tokens.js";
import { AccountDataService } from "./account-data.service.js";

/** The editor's settings (web: editor/settings.ts) and imported themes; the browser checks their shape. */
const SettingsInput = z.object({
  editor: z.record(z.string(), z.unknown()),
  themes: z.array(z.object({ id: z.string().max(64), name: z.string().max(80), data: z.record(z.string(), z.unknown()) })).max(20),
});
const RoomWelcomeInput = z.strictObject({ done: z.boolean() });
/** Twenty themes of the usual size fit with room to spare; the API's JSON limit is 1 MB. */
const MAX_SETTINGS_BYTES = 900 * 1024;

@Controller("me")
export class MeController {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly data: AccountDataService,
  ) {}

  @Get()
  async me(@CurrentSession() session: AuthSession) {
    const { db } = this.handle;
    // Normally created by the sign-up hook; this covers users from before it
    // existed and any hook failure, so every user always has an org.
    const personalOrgId = await ensurePersonalOrg(db, session.user);
    const [organizations, [settings]] = await Promise.all([
      db.select({
          id: schema.organization.id,
          name: schema.organization.name,
          slug: schema.organization.slug,
          role: schema.member.role,
        })
        .from(schema.member)
        .innerJoin(schema.organization, eq(schema.member.organizationId, schema.organization.id))
        .where(eq(schema.member.userId, session.user.id)),
      db.select({ roomWelcomeDone: schema.userSettings.roomWelcomeDone }).from(schema.userSettings).where(eq(schema.userSettings.userId, session.user.id)),
    ]);

    return {
      user: session.user,
      session: {
        id: session.session.id,
        expiresAt: session.session.expiresAt,
        // A session can still name a team they've left, been removed from, or that was deleted.
        activeOrganizationId: organizations.find((org) => org.id === session.session.activeOrganizationId)?.id ?? personalOrgId,
      },
      personalOrgId,
      organizations,
      roomWelcomeDone: settings?.roomWelcomeDone ?? false,
    };
  }

  /** Everything the database keeps about you, as a file. */
  @Get("export")
  @Header("Content-Disposition", 'attachment; filename="codechatter-my-data.json"')
  @Header("Cache-Control", "no-store")
  export(@CurrentSession() session: AuthSession): Promise<Record<string, unknown>> {
    return this.data.export(session.user);
  }

  /** What deleting your account would take with it, and what has to be settled first. */
  @Get("deletion")
  deletion(@CurrentSession() session: AuthSession): Promise<AccountDeletionView> {
    return this.data.view(session);
  }

  /** Delete your account, now and for good. A POST, as some proxies drop what a DELETE carries. */
  @Post("delete")
  @HttpCode(204)
  delete(@CurrentSession() session: AuthSession, @Body(new ZodPipe(DeleteAccountInput)) input: DeleteAccountInput): Promise<void> {
    return this.data.delete(session, input);
  }

  /** The "New to rooms?" card, put away on every device at once. */
  @Put("room-welcome")
  @HttpCode(204)
  async roomWelcome(@CurrentSession() session: AuthSession, @Body(new ZodPipe(RoomWelcomeInput)) { done }: z.infer<typeof RoomWelcomeInput>): Promise<void> {
    await this.handle.db.insert(schema.userSettings).values({ userId: session.user.id, roomWelcomeDone: done })
      .onConflictDoUpdate({ target: schema.userSettings.userId, set: { roomWelcomeDone: done } });
  }

  /** Your editor settings and imported themes, as you last saved them from any browser (null before the first save). */
  @Get("settings")
  async settings(@CurrentSession() session: AuthSession) {
    const [row] = await this.handle.db.select().from(schema.userSettings).where(eq(schema.userSettings.userId, session.user.id));
    // The row may only be there for something else (the email digest, the quiet times, a card put away): then nothing of the editor's was saved, and the browser's own stands.
    const saved = row && (Object.keys(row.editor).length > 0 || row.themes.length > 0);
    return { settings: saved ? { editor: row.editor, themes: row.themes, updatedAt: row.updatedAt } : null };
  }

  @Put("settings")
  @HttpCode(200)
  async saveSettings(@CurrentSession() session: AuthSession, @Body(new ZodPipe(SettingsInput)) input: z.infer<typeof SettingsInput>) {
    if (JSON.stringify(input).length > MAX_SETTINGS_BYTES) throw new PayloadTooLargeException("Too many or too large themes to save. Remove one and try again.");
    const values = { userId: session.user.id, editor: input.editor, themes: input.themes, updatedAt: new Date() };
    await this.handle.db.insert(schema.userSettings).values(values).onConflictDoUpdate({ target: schema.userSettings.userId, set: values });
    return { updatedAt: values.updatedAt };
  }
}
