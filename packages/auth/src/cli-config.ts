// Used only by `pnpm --filter @codechatter/auth generate-schema`, which writes
// packages/db/src/schema/auth.ts. The adapter is never queried here.
import { scim } from "@better-auth/scim";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

import { schemaShapingOptions } from "./options.js";

const options = schemaShapingOptions();
export const auth = betterAuth({
  ...options,
  // Companies' directories have a sign-in library of their own (scim.ts), on the same database.
  plugins: [...options.plugins, scim({ connections: [], authentication: { verifyBearerToken: () => null } })],
  database: drizzleAdapter({} as never, { provider: "pg", transaction: true }),
});
