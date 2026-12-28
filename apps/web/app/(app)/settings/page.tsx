"use client";

import { Bot, Building2, ChevronRight, Gauge, KeyRound, PackageOpen, Scale, ScrollText, ShieldAlert, ShieldCheck, SlidersHorizontal, Sparkles, UserRound, UsersRound, Webhook, type LucideIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { PageHeader, useMe } from "@/components/app/app-shell";
import { GithubToken } from "@/components/app/github-token";
import { IconTile, type Tone } from "@/components/ui/icon-tile";

/** One settings page: the whole row opens it. `action` is what the link is called ("Open preferences"). */
function SettingsLink({ icon, tone, title, description, href, action }: { icon: LucideIcon; tone: Tone; title: string; description: string; href: Route; action: string }) {
  return (
    <section className="relative flex items-center gap-4 px-5 py-4 transition-colors hover:bg-accent">
      <IconTile icon={icon} tone={tone} />
      <div className="min-w-0 flex-1">
        <h3 className="font-medium">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Link href={href} aria-label={action} className="shrink-0 rounded-sm text-muted-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring">
        <ChevronRight aria-hidden className="size-4" />
      </Link>
    </section>
  );
}

function Group({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="grid gap-2.5">
      <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <Icon aria-hidden className="size-4" /> {title}
      </h2>
      <div className="surface divide-y overflow-hidden">{children}</div>
    </div>
  );
}

/** Links to personal preferences, account security and workspace connections. */
export default function SettingsPage() {
  const me = useMe();
  const org = me.organizations.find((item) => item.id === me.session.activeOrganizationId);
  const manages = org?.role === "owner" || org?.role === "admin";
  const inTeam = org && org.id !== me.personalOrgId;
  return (
    <>
      <PageHeader title="Settings" description="How CodeChatter looks and works for you, and the rules for your workspace." />
      <div className="grid max-w-3xl gap-8 px-5 py-6 sm:px-8">
        <Group icon={UserRound} title="You">
          <SettingsLink icon={SlidersHorizontal} tone="violet" title="Preferences" description="Light or dark, the editor, your email digest and ways to sign in." href="/settings/preferences" action="Open preferences" />
          <SettingsLink icon={ShieldCheck} tone="green" title="Account security" description="Your name and password, two-factor sign-in, and where you're signed in." href="/settings/account" action="Open account security" />
          <SettingsLink icon={Bot} tone="teal" title="Agents" description="Let your own AI agent, such as n8n's Nod, work in your rooms." href="/settings/agents" action="Open agents" />
          <div className="p-5">
            <GithubToken />
          </div>
        </Group>
        {org && (inTeam || manages) && (
          <Group icon={Building2} title={inTeam ? org.name : "Your personal workspace"}>
            {inTeam && <SettingsLink icon={UsersRound} tone="blue" title="Members" description="Who's in the organisation, their roles, and invitations." href="/settings/members" action="Open members" />}
            {manages && (
              <>
                <SettingsLink icon={Scale} tone="amber" title="Policies" description="Who may open its rooms, and what those rooms may use." href="/settings/policies" action="Open policies" />
                <SettingsLink icon={Sparkles} tone="violet" title="AI account" description="Which AI its rooms use: this server's, or your own provider and key." href="/settings/ai" action="Open the AI account" />
                <SettingsLink icon={Gauge} tone="teal" title="Usage" description="Runs, AI tokens and sandbox hours its rooms have used, and the month's limits." href="/settings/usage" action="Open usage" />
                {inTeam && <SettingsLink icon={ShieldAlert} tone="rose" title="Security" description="What's worth a look: sign-ins, members, keys and the AI, and how it's set up." href="/settings/security" action="Open security" />}
                <SettingsLink icon={ScrollText} tone="slate" title="Audit log" description="Who changed rooms, code and sandbox settings, and when." href="/settings/audit" action="Open audit log" />
                <SettingsLink icon={Webhook} tone="rose" title="Webhooks" description="Send signed events to your own services, and see each delivery." href="/settings/webhooks" action="Open webhooks" />
              </>
            )}
            {inTeam && org.role.split(",").includes("owner") && <SettingsLink icon={KeyRound} tone="amber" title="Single sign-on" description="Let your people sign in with your company's own accounts." href="/settings/sso" action="Open single sign-on" />}
            {org.role.split(",").includes("owner") && <SettingsLink icon={PackageOpen} tone="green" title="Export" description="Take out what it has as one zip: rooms' files and chat, members and the audit log." href="/settings/export" action="Open export" />}
          </Group>
        )}
      </div>
    </>
  );
}
