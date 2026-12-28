import type { CreateAuthOptions, ScimOptions, SsoOptions } from "@codechatter/auth";

/** How the sign-in library, made before everything else, tells the services made after it what happened. */
export class AuthEvents {
  /** Someone connected to single sign-on (sso/sso-sessions.service.ts). */
  connected: NonNullable<SsoOptions["onConnected"]> = async () => {};
  /** Someone is out of an organisation, and so out of its rooms (orgs/leaving.service.ts). */
  left: NonNullable<CreateAuthOptions["onLeft"]> = async () => {};
  removed: NonNullable<CreateAuthOptions["onMemberRemoved"]> = async () => {};
  /** Something happened to an account, or to who is in an organisation (security/account-events.service.ts). */
  account: NonNullable<CreateAuthOptions["onAccount"]> = async () => {};
  /** A company's directory added someone, took them out or changed their role (scim/directory.service.ts). */
  directory: ScimOptions["onChanged"] = async () => {};
}
