# Single sign-on

People sign in to CodeChatter with your company's own accounts: Okta, Microsoft Entra ID, Google Workspace, Keycloak, or anything else that speaks OpenID Connect. This page is for the organisation's owner who sets it up. You'll need someone who can make an application at your provider, and someone who can change your domain's DNS.

SAML isn't supported. Your provider can also add and take out people by itself: see [your company directory](scim.md).

## Set it up

All of it is in **Settings → Single sign-on**, for owners only. Nothing changes for anyone until steps 1 and 2 are both done.

**1. Prove your email domain.** Add the domain (`example.com`). The page gives you a TXT record: its name starts with `_codechatter`. Add it where you manage the domain's DNS, then choose **Check**. New records can take a while to be seen. Leave the record there afterwards. Add every domain your people have addresses at. `example.com` doesn't include `mail.example.com`.

**2. Connect your provider.** Make a *web application* for CodeChatter at your provider, and give it the **redirect address** the page shows, exactly as it's written. Then enter:

| Field | What it is |
|---|---|
| Name | What the sign-in page calls it, usually your company's name |
| Issuer address | Where your provider describes itself. See the table below |
| Client ID and client secret | From the application you made. The secret is kept encrypted and never shown again |

**3. Try it** in a private window: enter your work address on the sign-in page, and choose **Single sign-on**.

**4. Choose what you ask of people** (below).

### Where to find the issuer address

| Provider | Issuer address | Watch out for |
|---|---|---|
| Okta | `https://your-company.okta.com` | Give the application to the people who should have it |
| Microsoft Entra ID | `https://login.microsoftonline.com/YOUR-TENANT-ID/v2.0` | Use your own tenant's ID, not `common` or `organizations`. People need an email address in their profile |
| Google Workspace | `https://accounts.google.com` | Only accounts your Workspace manages get in, not a private Google account made with a work address |
| Keycloak | `https://id.example.com/realms/YOUR-REALM` | People need **Email verified** switched on |

A provider inside your own network can be used if whoever runs the server names it in `SSO_PRIVATE_HOSTS` ([settings](configuration.md#signing-in)).

## What happens for people

- **Someone new** gets an account the first time they come in, and becomes a member of your organisation. If they'd been invited, they get the role they were invited with.
- **Someone who already has an account** with that address keeps it, with their rooms. They're told by email that it's now connected. If they use two-factor sign-in and aren't a member yet, they first sign in as before and connect it in **Settings → Preferences**.
- **Someone at another domain** can't use it.

You can give people a link that goes straight to your sign-in: `/sign-in?sso=example.com`, after your CodeChatter's address.

## What you can ask of people

**Members sign in this way only.** Members with an address at your domains can't use a password, Google or GitHub any more. Those who are signed in another way are signed out when you turn it on. It can only be turned on once someone has come in through your provider, so that you know it works.

- Owners can always sign in another way. Otherwise a broken provider would lock everyone out. So give owners two-factor sign-in.
- Members with an address somewhere else, such as contractors, go on as before. **Settings → Policies** says whether people from outside may be in your rooms.
- Where a policy requires two-factor sign-in, coming in this way counts: asking for a second factor is then your provider's job.

**Sign in again after** 12 hours, a day, a week or 30 days, however much someone uses it. This decides how long someone can stay in after your provider has shut them out.

## Let people join without an invitation

Once a domain is proved, its row has a switch: **Let people here join without an invitation**. It's off until you turn it on, and works with no provider connected.

- Someone with a confirmed address at that domain sees your organisation on their **Rooms** page, and can join as a member. If they'd been invited, they get the role they were invited with.
- We send a link to their address first, which works once, for an hour. So an address that used to be theirs isn't enough. An account made within the last hour confirmed its address just now, and joins at once.
- Only the domain itself counts: `example.com` doesn't let in `mail.example.com`.
- Someone who left, or was removed, isn't offered it again. Invite them in **Settings → Members**.
- While members have to sign in through your provider, that's how people join, and the switch waits.

If another organisation proves the domain, the switch goes off with it.

## When someone leaves

With [your company directory](scim.md) connected, taking them off CodeChatter at your provider is enough. Without it:

1. **Shut their account at your provider first.** While it works there, they can sign in again, and that makes them a member again.
2. **Then remove them in Settings → Members.** They're out of your rooms at once.

If you only do the first, they're out when their sign-in ends, at the latest after the time you chose. Their [own agents](nod.md) and API tokens stop 30 days after they last signed in through your provider, if you ask members to sign in this way only. Removing them stops these reaching your rooms at once.

## If it doesn't work

| What it says | What to do |
|---|---|
| The record isn't there yet | Wait and check again. Some DNS pages add the domain by themselves, so the name ends up as `_codechatter.example.com.example.com`: enter only `_codechatter` there |
| The address calls itself something else | Use the issuer address your provider shows, not the address of its sign-in page |
| Your provider says the redirect address is wrong | Copy it again from the page. It has to be the same to the letter |
| That account's email address isn't one of the organisation's | The person signed in with an address at a domain you haven't proved |
| Your organisation has taken you out of CodeChatter | Your [directory](scim.md) took them out. Assign them to CodeChatter at your provider again, or invite them in **Settings → Members** |
| Your organisation's sign-in says your email address isn't confirmed | Confirm it at your provider |
| Nobody can sign in through it | The client secret ran out or was changed. An owner signs in with a password and enters the new one |
| Another organisation here has proved that domain too | Its record is still in your DNS. Remove that one, leave yours, and check again |

To move to another provider, disconnect the old one first. People keep their accounts and connect again the next time they sign in.

What was changed and who connected their account is in the audit log. How it's built, and why: [ADR 0014](adr/0014-single-sign-on.md).
