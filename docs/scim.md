# Your company directory (SCIM)

Your identity provider can add people to your organisation here when they join your company, and take them out when they leave. It does that with SCIM 2.0, which Okta, Microsoft Entra ID, OneLogin and others speak. This page is for the organisation's owner who sets it up, and whoever looks after the provider.

It goes well with [single sign-on](sso.md), but doesn't need it. It does need your email domain proved, which is step 1 there.

## Set it up

1. In **Settings → Single sign-on**, prove your domain if you haven't yet.
2. Under **Your company directory**, choose **Connect your directory**. You get an address and a token. The token is shown only then.
3. Paste both into your provider, as below, and use its button to test the connection.
4. Assign the people and groups who should have CodeChatter. The page here shows how many it looks after, and when it was last heard from.

Try it with one person first, and look at them in **Settings → Members**.

| Provider | Where it goes |
|---|---|
| Okta | In the application's **Provisioning**: the address is the *SCIM connector base URL*, the unique identifier is `userName`, and the way to sign in is *HTTP Header* with the token. Turn on creating, updating and deactivating users |
| Microsoft Entra ID | In an enterprise application's **Provisioning**: the address is the *Tenant URL*, and the token is the *Secret Token*. People need an email address in their profile. Entra ID sends changes every so often, not at once |
| Others | Ask for SCIM 2.0 with a bearer token |

Notes on some of them:

- **Okta:** whether one application can have both OpenID Connect and SCIM depends on which wizard it was made with. If yours has no Provisioning tab, make a second application only for SCIM, and assign the same people to it.
- **Google Workspace** only offers this for custom applications as a limited beta, on SAML applications. Without it, single sign-on works as usual, and you take people out by hand.

We've tested this with the requests Okta and Entra ID send, but not yet with a real account at either.

## What happens for people

**Someone it adds** is a member at once, before they first sign in. If they have no account, one is made with their name and address, and they sign in with single sign-on or make a password with **Forgot password?**. If they'd been invited, they get the role they were invited with.

**Someone who already has an account** with that address keeps it, with their name and password. They're told by email that they've been added.

**Someone it takes out** is out of the organisation at once:

- They're signed out everywhere, and out of all its rooms. What they had open closes.
- A room only they owned goes to the owner who has been in the organisation longest.
- Their account stays, with their own workspace and rooms elsewhere. They can still sign in with a password if they have one, without your organisation.
- Single sign-on doesn't let them back in, until the directory adds them again or someone invites them.

**Someone who comes back** is in the same account, with the rooms they had.

You can still invite people by hand, such as contractors with another address. The directory leaves everyone it hasn't added alone.

## Who the admins are

Roles are set by hand in **Settings → Members**, unless you choose one of the directory's groups under **Who the admins are**. Then the people in it are admins, everyone else the directory looks after is a member, and it follows the group as it changes. Owners are always chosen here.

If the group is deleted at your provider, nobody is an admin through it any more, and the page says so.

## What it can't do

These are refused. Your provider's log says why, and the last one is on the page until it works:

| What it says | What to do |
|---|---|
| Someone isn't at a domain this organisation has proved | Prove that domain too, or invite them by hand |
| Someone has a protected account, so they have to agree to join | They have two-factor sign-in, or look after this server. Invite them, and it works once they've accepted |
| Someone is this organisation's only owner | Make someone else an owner first |
| Someone has an account that hasn't confirmed its address yet | They made it with another sign-in and never finished. They confirm it with the link they were emailed |

## What's kept

A person's name, address, user name there, the provider's ID for them, whether they're active, and which groups they're in. Anything else your provider sends, such as phone numbers, departments, managers or a password, is thrown away.

Changes are in the audit log. **Replace token** makes a new one and stops the old one at once. **Disconnect directory** forgets everything the directory said; the people it added stay members, in the role they have.

How it's built, and why: [ADR 0015](adr/0015-company-directory.md).
