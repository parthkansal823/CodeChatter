import type { SsoOptions } from "@codechatter/auth";

/** How the sign-in library, made before everything else, tells the service that someone connected (sso-sessions.service.ts). */
export class SsoEvents {
  connected: NonNullable<SsoOptions["onConnected"]> = async () => {};
}
