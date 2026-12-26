"use client";

import { ArrowRight } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";

import { PageHeader, useMe } from "@/components/app/app-shell";
import { GithubToken } from "@/components/app/github-token";
import { Button } from "@/components/ui/button";

/** One settings page: what it's for on the left, the way in on the right (under it on a phone). */
function SettingsLink({ title, description, href, action }: { title: string; description: string; href: Route; action: string }) {
  return (
    <section className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="grid min-w-0 flex-1 basis-72 gap-1">
        <h2 className="font-medium">{title}</h2>
        <p className="text-muted-foreground">{description}</p>
      </div>
      <Button variant="outline" size="sm" asChild>
        <Link href={href}>
          {action} <ArrowRight />
        </Link>
      </Button>
    </section>
  );
}

/** Links to personal preferences, account security and workspace connections. */
export default function SettingsPage() {
  const me = useMe();
  const org = me.organizations.find((item) => item.id === me.session.activeOrganizationId);
  const canReadAudit = org?.role === "owner" || org?.role === "admin";
  return (
    <>
      <PageHeader title="Settings" description="Preferences and connections for your account." />
      <div className="max-w-3xl divide-y px-6 sm:px-8 *:py-6">
        <SettingsLink title="Preferences" description="Choose your appearance, email digest and ways to sign in." href="/settings/preferences" action="Open preferences" />
        <SettingsLink title="Account security" description="Update your name and password, set up two-factor sign-in and manage your devices." href="/settings/account" action="Open account security" />
        <GithubToken />
        {org && org.id !== me.personalOrgId && (
          <SettingsLink title="Members" description={`See the people in ${org.name} and manage membership and invitations.`} href="/settings/members" action="Open members" />
        )}
        {canReadAudit && (
          <SettingsLink title="Policies" description={`Choose who may open ${org.name}'s rooms, and what those rooms may use.`} href="/settings/policies" action="Open policies" />
        )}
        {canReadAudit && (
          <SettingsLink title="Usage" description={`See the runs and AI tokens the rooms in ${org.name} have used, and its monthly AI budget.`} href="/settings/usage" action="Open usage" />
        )}
        {canReadAudit && (
          <SettingsLink title="Audit log" description={`See who changed rooms, code and sandbox settings in ${org.name}.`} href="/settings/audit" action="Open audit log" />
        )}
        {canReadAudit && (
          <SettingsLink title="Webhooks" description={`Send signed events from ${org.name} to your services and inspect delivery attempts.`} href="/settings/webhooks" action="Open webhooks" />
        )}
      </div>
    </>
  );
}
