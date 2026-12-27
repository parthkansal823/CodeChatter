import type { CreateAuthOptions, ScimOptions, SsoOptions } from "@codechatter/auth";

/** How the sign-in library, made before everything else, tells the services made after it what happened. */
export class AuthEvents {
  /** Someone connected to single sign-on (sso/sso-sessions.service.ts). */
  connected: NonNullable<SsoOptions["onConnected"]> = async () => {};
  /** Someone is out of an organisation, and so out of its rooms (orgs/leaving.service.ts). */
  left: NonNullable<CreateAuthOptions["onLeft"]> = async () => {};
  removed: NonNullable<CreateAuthOptions["onMemberRemoved"]> = async () => {};
  /** A company's directory added someone, took them out or changed their role (scim/directory.service.ts). */
  directory: ScimOptions["onChanged"] = async () => {};
}
