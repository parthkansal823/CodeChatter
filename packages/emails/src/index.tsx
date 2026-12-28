import { render } from "@react-email/render";

import { Action, EmailLayout, FallbackLink, Heading, Paragraph } from "./layout.js";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

async function build(subject: string, element: React.ReactElement): Promise<RenderedEmail> {
  // JSX escapes every interpolated value, so user-controlled strings (names,
  // org and room names) can't inject markup — v1's f-string templates could.
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { subject, html, text };
}

export function verifyEmail(input: { name: string; url: string }) {
  return build(
    "Verify your email for CodeChatter",
    <EmailLayout preview="Confirm your email address to finish signing up">
      <Heading>Confirm your email</Heading>
      <Paragraph>Hi {input.name || "there"}, confirm this address to finish creating your CodeChatter account.</Paragraph>
      <Action href={input.url}>Verify email</Action>
      <FallbackLink href={input.url} />
    </EmailLayout>,
  );
}

export function resetPasswordEmail(input: { name: string; url: string }) {
  return build(
    "Reset your CodeChatter password",
    <EmailLayout preview="A link to choose a new password">
      <Heading>Reset your password</Heading>
      <Paragraph>Someone asked to reset the password for this account. The link expires in one hour.</Paragraph>
      <Action href={input.url}>Choose a new password</Action>
      <FallbackLink href={input.url} />
    </EmailLayout>,
  );
}

export function accountDeletedEmail(input: { name: string }) {
  return build(
    "Your CodeChatter account is deleted",
    <EmailLayout preview="Your account and what was only yours are gone">
      <Heading>Your account is deleted</Heading>
      <Paragraph>
        Hi {input.name || "there"}, your CodeChatter account and the rooms only you were in are gone. They can’t be brought back.
      </Paragraph>
      <Paragraph>If this wasn’t you, someone knew your password: change it anywhere else you use it.</Paragraph>
    </EmailLayout>,
  );
}

export function ssoConnectedEmail(input: { name: string; orgName: string; url: string }) {
  return build(
    `Your CodeChatter account now opens with ${input.orgName}’s single sign-on`,
    <EmailLayout preview={`Connected to ${input.orgName}’s single sign-on`}>
      <Heading>Single sign-on is connected</Heading>
      <Paragraph>
        Hi {input.name || "there"}, someone signed in to your CodeChatter account through <strong>{input.orgName}</strong>’s single sign-on for the first time. From now on, whoever
        signs in there as you gets in to this account.
      </Paragraph>
      <Paragraph>If it was you, there’s nothing to do. If it wasn’t, tell {input.orgName}, and disconnect it in your preferences.</Paragraph>
      <Action href={input.url}>See how you sign in</Action>
      <FallbackLink href={input.url} />
    </EmailLayout>,
  );
}

export function addedByDirectoryEmail(input: { name: string; orgName: string; url: string }) {
  return build(
    `You’re now in ${input.orgName} on CodeChatter`,
    <EmailLayout preview={`${input.orgName} added your account`}>
      <Heading>You’ve been added to {input.orgName}</Heading>
      <Paragraph>
        Hi {input.name || "there"}, <strong>{input.orgName}</strong> connected its company directory to CodeChatter, and your account is in it. You’re now a member there, as well as
        everywhere you were before. Your own workspace stays yours.
      </Paragraph>
      <Paragraph>If you leave the company, its directory takes you out of its rooms and signs you out. If you don’t belong there, you can leave it in Settings, Members.</Paragraph>
      <Action href={input.url}>Open CodeChatter</Action>
      <FallbackLink href={input.url} />
    </EmailLayout>,
  );
}

/** The day and time, in UTC: a server doesn't know where someone lives. */
const when = (at: Date) => `${at.toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;

const ACCOUNT_NOTICES = {
  "new-device": {
    subject: "New sign-in to your CodeChatter account",
    heading: "Signed in from somewhere new",
    said: "someone signed in to your CodeChatter account with a browser or from a network it hasn’t been used from before.",
    next: "If it was you, there’s nothing to do. If it wasn’t, sign that device out in your account security, and change your password straight away.",
  },
  locked: {
    subject: "Someone keeps trying to get in to your CodeChatter account",
    heading: "Too many wrong passwords",
    said: "someone tried too many wrong passwords for your CodeChatter account. They didn’t get in this way, and new browsers have to wait before trying again.",
    next: "If it wasn’t you, check that your password is one you use nowhere else, and turn on two-factor sign-in: then a password alone is no use to them.",
  },
  "two-factor-off": {
    subject: "Two-factor sign-in was turned off",
    heading: "Two-factor sign-in is off",
    said: "two-factor sign-in was turned off for your CodeChatter account. From now on, your password alone gets someone in.",
    next: "If it wasn’t you, change your password straight away, sign out your other devices, and turn it on again.",
  },
  password: {
    subject: "Your CodeChatter password was changed",
    heading: "Your password was changed",
    said: "the password of your CodeChatter account was changed.",
    next: "If it wasn’t you, set a new one with “Forgot password” on the sign-in page: that signs everyone else out.",
  },
} as const;
export type AccountNotice = keyof typeof ACCOUNT_NOTICES;

/** Something happened to someone's account that they should hear about even if it wasn't them. */
export function accountNoticeEmail(input: { name: string; notice: AccountNotice; browser: string; ip: string | null; at: Date; url: string }) {
  const { subject, heading, said, next } = ACCOUNT_NOTICES[input.notice];
  return build(
    subject,
    <EmailLayout preview={heading}>
      <Heading>{heading}</Heading>
      <Paragraph>Hi {input.name || "there"}, {said}</Paragraph>
      <Paragraph>
        {when(input.at)}, {input.browser}
        {input.ip ? `, from ${input.ip}` : ""}
      </Paragraph>
      <Paragraph>{next}</Paragraph>
      <Action href={input.url}>Open account security</Action>
      <FallbackLink href={input.url} />
    </EmailLayout>,
  );
}

/** For an organisation's owners and admins, at once: the few things that can't wait for the digest. */
export function securityAlertEmail(input: { name: string; orgName: string; title: string; who: string | null; room: string | null; at: Date; next: string; url: string }) {
  return build(
    `${input.orgName}: ${input.title}`,
    <EmailLayout preview={input.title}>
      <Heading>{input.title}</Heading>
      <Paragraph>Hi {input.name || "there"}, this happened in <strong>{input.orgName}</strong> on CodeChatter, and it’s worth a look now.</Paragraph>
      <Paragraph>
        {when(input.at)}
        {input.who ? `, ${input.who}` : ""}
        {input.room ? `, in the room ${input.room}` : ""}
      </Paragraph>
      <Paragraph>{input.next}</Paragraph>
      <Action href={input.url}>See it in Security</Action>
      <FallbackLink href={input.url} />
    </EmailLayout>,
  );
}

export function joinOrganisationEmail(input: { name: string; orgName: string; url: string }) {
  return build(
    `Join ${input.orgName} on CodeChatter`,
    <EmailLayout preview={`Confirm your address to join ${input.orgName}`}>
      <Heading>Join {input.orgName}</Heading>
      <Paragraph>
        Hi {input.name || "there"}, you asked to join <strong>{input.orgName}</strong> on CodeChatter. It’s open to people with an address like yours, so open this link to show that it’s
        still yours. It works once, for an hour.
      </Paragraph>
      <Action href={input.url}>Join {input.orgName}</Action>
      <Paragraph>If you didn’t ask for this, there’s nothing to do.</Paragraph>
      <FallbackLink href={input.url} />
    </EmailLayout>,
  );
}

export function orgInvitationEmail(input: { inviterName: string; orgName: string; url: string }) {
  return build(
    `${input.inviterName} invited you to ${input.orgName} on CodeChatter`,
    <EmailLayout preview={`Join ${input.orgName} on CodeChatter`}>
      <Heading>You’re invited</Heading>
      <Paragraph>
        {input.inviterName} invited you to join <strong>{input.orgName}</strong> on CodeChatter.
      </Paragraph>
      <Action href={input.url}>Accept invitation</Action>
      <FallbackLink href={input.url} />
    </EmailLayout>,
  );
}

export function interviewInvitationEmail(input: { candidateName: string; interviewerName: string; minutes: number; when: string | null; url: string; mode?: "interview" | "assessment"; title?: string }) {
  if (input.mode === "assessment") {
    return build(
      `Your assessment on CodeChatter: ${input.title ?? "Assessment"}`,
      <EmailLayout preview={`A ${input.minutes} minute assessment from ${input.interviewerName}`}>
        <Heading>{input.title ?? "Your assessment"}</Heading>
        <Paragraph>
          Hi {input.candidateName}, {input.interviewerName} invited you to a {input.minutes} minute assessment on CodeChatter. You start it yourself{input.when ? `, ${input.when}` : ""}, and the time runs from when you do.
        </Paragraph>
        <Paragraph>This link is only for you and works for one person. You don’t need an account.</Paragraph>
        <Action href={input.url}>Open your assessment</Action>
        <FallbackLink href={input.url} />
      </EmailLayout>,
    );
  }
  return build(
    `Your interview with ${input.interviewerName} on CodeChatter`,
    <EmailLayout preview={`A ${input.minutes} minute coding interview with ${input.interviewerName}`}>
      <Heading>Your coding interview</Heading>
      <Paragraph>
        Hi {input.candidateName}, {input.interviewerName} invited you to a {input.minutes} minute coding interview on CodeChatter
        {input.when ? ` on ${input.when}` : ""}.
      </Paragraph>
      <Paragraph>This link is only for you and works for one person. You don’t need an account.</Paragraph>
      <Action href={input.url}>Open your interview</Action>
      <FallbackLink href={input.url} />
    </EmailLayout>,
  );
}

/** Remind without replacing a link the candidate may already have open on another device. */
export function assessmentReminderEmail(input: { candidateName: string; title: string; minutes: number; closesAt: Date; now: Date }) {
  const minutesLeft = Math.max(1, Math.floor((input.closesAt.getTime() - input.now.getTime()) / 60_000));
  const amount = minutesLeft >= 60 ? Math.floor(minutesLeft / 60) : minutesLeft;
  const unit = minutesLeft >= 60 ? "hour" : "minute";
  const remaining = `${amount} ${unit}${amount === 1 ? "" : "s"}`;
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(input.closesAt);
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(input.closesAt);
  return build(
    `Assessment reminder: ${input.title}`,
    <EmailLayout preview={`${input.title} closes in ${remaining}`}>
      <Heading>{input.title}</Heading>
      <Paragraph>Hi {input.candidateName}, your assessment closes in {remaining}, on {date} at {time} UTC.</Paragraph>
      <Paragraph>You have {input.minutes} minutes to complete it once you start.</Paragraph>
      <Paragraph>Use the link in your original invitation to open your assessment. If you cannot find it, ask your interviewer for help.</Paragraph>
    </EmailLayout>,
  );
}

export function roomShareEmail(input: { inviterName: string; roomName: string; role: string; url: string }) {
  return build(
    `${input.inviterName} shared “${input.roomName}” with you`,
    <EmailLayout preview={`You can now open ${input.roomName}`}>
      <Heading>{input.roomName}</Heading>
      <Paragraph>
        {input.inviterName} gave you {input.role} access to this workspace.
      </Paragraph>
      <Action href={input.url}>Open workspace</Action>
      <FallbackLink href={input.url} />
    </EmailLayout>,
  );
}

/** Unread notifications, at most once a day (api: notifications/digest). */
export function notificationDigestEmail(input: { name: string; items: Array<{ text: string; url: string }>; more: number; inboxUrl: string }) {
  const count = input.items.length + input.more;
  return build(
    count === 1 ? "1 thing you missed on CodeChatter" : `${count} things you missed on CodeChatter`,
    <EmailLayout preview={input.items[0]?.text ?? "Your unread notifications"}>
      <Heading>While you were away</Heading>
      <Paragraph>Hi {input.name || "there"}, here’s what happened in your rooms.</Paragraph>
      {input.items.map((item) => (
        <Paragraph key={item.url + item.text}>
          <a href={item.url}>{item.text}</a>
        </Paragraph>
      ))}
      {input.more > 0 && <Paragraph>And {input.more} more.</Paragraph>}
      <Action href={input.inboxUrl}>Open CodeChatter</Action>
      <Paragraph>You get this when notifications stay unread for an hour. Turn it off from the bell in any room.</Paragraph>
    </EmailLayout>,
  );
}
