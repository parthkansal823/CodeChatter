/**
 * Accounts the server makes by itself, already verified and with a password: the demo's guests and the dev seed. An endpoint without an address: our own code
 * calls it as `auth.api.makeAccount`, and no request from outside can. It has to be one, as Better Auth checks a new person (sso.ts) only inside its endpoints.
 */
import type { BetterAuthPlugin } from "better-auth";
import { createAuthEndpoint } from "better-auth/api";
import { z } from "zod";

import { hashPassword } from "./password.js";

const person = z.object({ name: z.string().min(1), email: z.email(), password: z.string().min(1) });

export const makeAccountPlugin = () =>
  ({
    id: "make-account",
    endpoints: {
      makeAccount: createAuthEndpoint.serverOnly({ method: "POST", body: person }, async (ctx) => {
        const { name, email, password } = ctx.body;
        const accounts = ctx.context.internalAdapter;
        // The same ids, hooks and credential account as signing up, without the email.
        const user = await accounts.createUser({ name, email, emailVerified: true }, { method: "admin" });
        await accounts.linkAccount({ userId: user.id, providerId: "credential", accountId: user.id, password: await hashPassword(password) });
        return user;
      }),
    },
  }) satisfies BetterAuthPlugin;
