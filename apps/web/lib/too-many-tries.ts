/** What to say when sign-in or a password check has had too many tries: null when that isn't what went wrong. */
export function tooManyTries(error: { status?: number; code?: string; message?: string }): string | null {
  if (error.status !== 429) return null;
  // The limit for each account says how many minutes are left (packages/auth/src/password-guard.ts). The one for each address is a minute's.
  return (error.code === "TOO_MANY_WRONG_PASSWORDS" && error.message) || "Too many attempts. Wait a minute, then try again.";
}
