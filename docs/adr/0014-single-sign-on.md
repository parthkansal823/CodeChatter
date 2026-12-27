# ADR 0014: Organisations sign in through their own identity provider, with OpenID Connect

- **Status:** Accepted (2026-12-27).
- **Code:** `packages/auth/src/sso.ts` (who gets in, as whom, for how long), `packages/db/src/org-sso.ts` (who is held to it), `apps/api/src/sso/` (settings, proving a domain, ending sign-ins)
- **Tests:** `sso.e2e.mjs` in `apps/api/test` and `apps/web/test`, and unit tests next to the code
- **Guide:** [Single sign-on](../sso.md)

## Context

Companies want one place that says who works there. When an account is shut there, it should be shut here. Anyone can create an organisation on a CodeChatter server, so an organisation's owner isn't somebody the server trusts: a provider they run can claim to be anyone.

## Decision

**OpenID Connect, with Better Auth's plugin.** The plugin does the protocol: the authorization code flow with PKCE, and checking the signed ID token. Which providers exist is ours. The plugin's own routes for registering one are never open: it's given one made from the organisation's settings, looked up by its id and never by an email address.

**A domain is proved before it counts.** With a TXT record in its DNS. Until then the provider can't be signed in to at all. A domain is one organisation's at a time, and DNS decides whose: when another proves it and the first one's record is gone, it moves.

**The provider only speaks for its own domains.** What it says about someone counts only if their address is at exactly a domain the organisation proved, and the provider doesn't say it's unconfirmed. For Google, the account has to be managed by that Workspace, because anyone can make a Google account with a work address.

**Connecting an account that exists is a careful step.** The provider can open it from then on. So an account with two-factor sign-in, or an instance admin's, is only connected by someone already signed in to it, unless it's a member of the organisation already. A second person at the provider with the same address is refused. The account's holder gets an email.

**An organisation can ask its members to sign in this way only.** Owners are exempt, so that a broken provider locks nobody out for good. So are people whose address isn't at the organisation's domains, since they have no account there.

**A sign-in ends on time.** It has an end that using it doesn't move. A job looks every 20 seconds, and ending one closes the person's editors, terminals, calls and previews too. Without SCIM, this is how someone who left is shut out.

**What someone leaves working stops too.** Agents' tokens don't sign in. For someone held to single sign-on, they stop working 30 days after the last time through the provider.

**The client secret is sealed** with `DATA_KEY`, as [ADR 0013](0013-encryption-at-rest.md) does for other keys. It only goes to the issuer it was saved with: changing the issuer or the client ID asks for it again.

**The server doesn't call into its own network** for an organisation. The issuer, and each address the issuer names, has to be public and over https, unless whoever runs the server listed it in `SSO_PRIVATE_HOSTS`.

## What was left out

- **SAML.** Its signed XML has a long record of ways round it, and the providers companies use speak OpenID Connect too. It can be added if a customer has only SAML.
- **SCIM.** It would shut someone out within minutes instead of at their next sign-in, and add people before they arrive. It needs another package, and is the next step for larger companies.
- **Asking the provider in the background** whether someone is still there. That means keeping a token for each person that works while they're away.

## What it costs

- Someone removed only at the provider stays in until their sign-in ends: 12 hours at the shortest.
- The DNS record isn't looked at again by itself. An organisation that has given up a domain keeps it here until it removes it, or its new holder proves it.
