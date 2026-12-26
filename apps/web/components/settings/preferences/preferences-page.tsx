/** Keep personal preferences together and reset their state when the signed-in user changes. */
"use client";


import { PageHeader, useMe } from "@/components/app/app-shell";

import { Appearance } from "./appearance";
import { ConnectedAccounts } from "./connected-accounts";
import { NotificationPreferences } from "./notification-preferences";

export function PreferencesPage() {
  const me = useMe();
  return (
    <>
      <PageHeader title="Preferences" description="Appearance, notifications and how you sign in." back={{ href: "/settings", label: "Back to settings" }} />
      <div key={me.user.id} className="grid max-w-4xl gap-5 px-5 py-6 *:min-w-0 sm:px-8">
        <Appearance />
        <NotificationPreferences />
        <ConnectedAccounts />
      </div>
    </>
  );
}
