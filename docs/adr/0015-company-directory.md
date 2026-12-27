# ADR 0015: A company's directory adds and removes its people, with SCIM

- **Status:** Accepted (2026-12-27).
- **Code:** `packages/auth/src/scim.ts` (what each change means here), `apps/api/src/scim/` (who's calling, settings, what's written down), `packages/auth/src/membership.ts` (joining and leaving, shared with everything else)
- **Tests:** `apps/api/test/scim.e2e.mjs`, the directory's part of `apps/web/test/sso.e2e.mjs`, and unit tests next to the code
- **Guide:** [Your company directory](../scim.md)

## Context

With [single sign-on](0014-single-sign-on.md), someone who leaves a company stays in until their sign-in ends. Companies want them out when their account is shut, and new people in before their first day. SCIM 2.0 is what identity providers use to say so.

As with single sign-on, an organisation's owner isn't somebody the server trusts. A token that adds people to an organisation mustn't become a way to take over accounts, or to pull people in who never asked.

## Decision

**Better Auth's plugin speaks the protocol**, in the same version as the rest of the library. What a change means here is in one file of ours.

**It runs in a second instance of the library, with nothing else in it.** The plugin needs real transactions, which the main instance runs without. And nothing the plugin opens is reachable where people sign in: only the protocol's own paths are answered, at `/api/scim/v2`.

**The token says which organisation it is, and nothing in the request can.** We check it before the plugin sees anything. There's one for each organisation, kept as a hash. It starts with `ccscim_`, so that scanners and our own [secret shield](0012-secrets-and-ai.md) know it.

**It speaks only for proved domains**, with the same proof as single sign-on.

**Some accounts need their person's word.** One with two-factor sign-in, or an instance admin's, is refused until its person has joined by invitation. An account nobody ever confirmed does become the organisation's person's: the address is on the organisation's domain, and whoever put a password on it never showed it was theirs, so that password goes.

**Taking someone out ends their membership, not their account.** It's the same code as removing them by hand: rooms close, a room without an owner gets one, and all their sign-ins end. The account may hold things from outside the organisation, and isn't the organisation's to delete.

**The last owner stays**, whatever the directory says. An organisation nobody can run can't be repaired from the outside.

**Groups only decide who's an admin,** and only once an owner chooses one. Making owners stays a decision taken here.

**One organisation's changes run one at a time.** A directory sends dozens at once. Each takes the organisation's row first, since two that came to need it later waited for each other, and Postgres ended one of them. Each server also queues them before they take a database connection, so one company's import can't use up everyone's.

**Little is kept.** What we have no use for is dropped before the plugin sees it, including passwords.

## What was left out

- **Rooms from groups.** Which groups can open which rooms would need rules in the rooms too.
- **Several tokens at once.** Replacing one stops changes until the new one is pasted in. Providers send again what was refused.
- **SAML**, as in ADR 0014.

## What it costs

- The provider decides how soon a change arrives. Entra ID sends them in rounds.
- Someone taken out can still use an account they had before, for what isn't the organisation's.
