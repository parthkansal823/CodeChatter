/** What a company's directory did here, written in the organisation's log. Someone who already had an account is told when it adds them to an organisation. */
import type { DirectoryChange } from "@codechatter/auth";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";

import { AuditService } from "../audit/audit.service.js";
import { AuthEvents } from "../auth/auth-events.js";
import { DB } from "../infra/tokens.js";
import { MailService } from "../mail/mail.service.js";

const ACTION = { added: "org.scim.add", removed: "org.scim.remove", role: "org.scim.role" } as const;

@Injectable()
export class DirectoryService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    auth: AuthEvents,
  ) {
    auth.directory = (change) => this.changed(change);
  }

  async changed({ orgId, userId, ...what }: DirectoryChange): Promise<void> {
    const data = what.did === "added" ? { newAccount: what.newAccount } : what.did === "role" ? { role: what.role } : {};
    await this.audit.record({ orgId, actorId: null, action: ACTION[what.did], targetType: "user", targetId: userId, data });
    if (what.did !== "added" || what.newAccount) return;
    const { db } = this.handle;
    const [[person], [org]] = await Promise.all([
      db.select({ email: schema.user.email, name: schema.user.name }).from(schema.user).where(eq(schema.user.id, userId)).limit(1),
      db.select({ name: schema.organization.name }).from(schema.organization).where(eq(schema.organization.id, orgId)).limit(1),
    ]);
    if (person && org) await this.mail.sendAddedByDirectory({ ...person, orgName: org.name });
  }
}
