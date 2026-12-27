export { createDb, type Db, type DbHandle } from "./client.js";
export { dataKeyProblem, useDataKey, type DataKeyRow } from "./data-keys.js";
export { plainLength } from "./sealed-columns.js";
export { SEALED_START, sealedWith, Vault, VaultError, type Opened, type SealedBytes, type SealedJson, type SealedKind, type SealedText } from "./vault.js";
export { orgPersonFacts, storedOrgPolicy } from "./org-policy.js";
export { emailDomain, isOwnerRow, ssoHolds, type SsoOrg } from "./org-sso.js";
export * as schema from "./schema/index.js";
