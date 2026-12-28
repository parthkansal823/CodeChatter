import type { AuthMail } from "@codechatter/auth";
import { accountDeletedEmail, accountNoticeEmail, addedByDirectoryEmail, assessmentReminderEmail, interviewInvitationEmail, joinOrganisationEmail, orgInvitationEmail, resetPasswordEmail, securityAlertEmail, ssoConnectedEmail, verifyEmail, type RenderedEmail } from "@codechatter/emails";
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import nodemailer, { type Transporter } from "nodemailer";

import type { Env } from "../config/env.js";
import { ENV } from "../infra/tokens.js";
import { mailSent } from "../metrics/metrics.js";

@Injectable()
export class MailService implements AuthMail, OnApplicationBootstrap {
  private readonly logger = new Logger(MailService.name);
  private readonly transport: Transporter;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      ...(env.SMTP_USER && { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } }),
    });
  }

  /**
   * Check the SMTP login at startup, without blocking it. A wrong password
   * shows up here as one clear warning instead of as silently missing
   * verification emails later.
   */
  onApplicationBootstrap() {
    this.transport.verify().then(
      () => this.logger.log(`mail ready via ${this.env.SMTP_HOST}:${this.env.SMTP_PORT}`),
      (error: { responseCode?: number; message: string }) =>
        this.logger.warn(
          `mail NOT ready via ${this.env.SMTP_HOST}:${this.env.SMTP_PORT}: ${error.message}` +
            (error.responseCode === 535 ? " (for Gmail, use an App Password)" : ""),
        ),
    );
  }

  /** Whether the mail server answers, and takes our sign-in. */
  verify(): Promise<unknown> {
    return this.transport.verify();
  }

  async send(to: string, email: RenderedEmail): Promise<void> {
    try {
      await this.transport.sendMail({ from: this.env.MAIL_FROM, to, ...email });
    } catch (error) {
      mailSent.inc({ outcome: "failed" });
      throw error;
    }
    mailSent.inc({ outcome: "sent" });
    this.logger.log(`sent "${email.subject}"`);
  }

  async sendVerificationEmail(to: { email: string; name: string }, url: string) {
    await this.send(to.email, await verifyEmail({ name: to.name, url }));
  }

  async sendPasswordResetEmail(to: { email: string; name: string }, url: string) {
    await this.send(to.email, await resetPasswordEmail({ name: to.name, url }));
  }

  async sendAccountDeleted(to: { email: string; name: string }) {
    await this.send(to.email, await accountDeletedEmail({ name: to.name }));
  }

  async sendAccountNotice(to: { email: string; name: string }, input: Omit<Parameters<typeof accountNoticeEmail>[0], "name" | "url">) {
    await this.send(to.email, await accountNoticeEmail({ ...input, name: to.name, url: new URL("/settings/account", this.env.APP_URL).href }));
  }

  async sendSecurityAlert(to: { email: string; name: string }, { orgId, ...input }: Omit<Parameters<typeof securityAlertEmail>[0], "name" | "url"> & { orgId: string }) {
    await this.send(to.email, await securityAlertEmail({ ...input, name: to.name, url: new URL(`/settings/security?org=${encodeURIComponent(orgId)}`, this.env.APP_URL).href }));
  }

  async sendSsoConnected(to: { email: string; name: string; orgName: string }) {
    await this.send(to.email, await ssoConnectedEmail({ name: to.name, orgName: to.orgName, url: new URL("/settings/preferences", this.env.APP_URL).href }));
  }

  async sendAddedByDirectory(to: { email: string; name: string; orgName: string }) {
    await this.send(to.email, await addedByDirectoryEmail({ name: to.name, orgName: to.orgName, url: new URL("/dashboard", this.env.APP_URL).href }));
  }

  async sendJoinOrganisation(input: { email: string; name: string; orgName: string; url: string }) {
    await this.send(input.email, await joinOrganisationEmail(input));
  }

  async sendOrgInvitationEmail(input: { email: string; inviterName: string; orgName: string; url: string }) {
    await this.send(input.email, await orgInvitationEmail(input));
  }

  async sendInterviewInvitation(input: { email: string; candidateName: string; interviewerName: string; minutes: number; when: string | null; url: string; mode?: "interview" | "assessment"; title?: string }) {
    await this.send(input.email, await interviewInvitationEmail(input));
  }

  async sendAssessmentReminder(input: { email: string; candidateName: string; title: string; minutes: number; closesAt: Date; now: Date }) {
    await this.send(input.email, await assessmentReminderEmail(input));
  }
}
