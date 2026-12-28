/** The signed-in pages' frame: the sidebar (phone: a sheet), the current user, and each page's header. */
"use client";

import { ChevronLeft, Compass, LayoutGrid, Menu, Settings, Users, type LucideIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, Fragment, useContext, useState, type ReactNode } from "react";

import { OrgSwitcher } from "@/components/app/org-switcher";
import { UserMenu } from "@/components/app/user-menu";
import { NotificationsBell } from "@/components/notifications/notifications-bell";
import { StatusKeeper } from "@/components/status/status-keeper";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import type { Me } from "@/lib/me";
import { cn } from "@/lib/utils";

const MeContext = createContext<Me | null>(null);
export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error("useMe must be used inside <AppShell>");
  return me;
}

const NAV = [
  { href: "/dashboard", label: "Rooms", icon: LayoutGrid },
  { href: "/explore", label: "Explore", icon: Compass },
  { href: "/interviews", label: "Interviews", icon: Users },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

/** The pages inside Settings that this person can open here: their own, then the organisation's (its owners and admins see its rules and records, and its owners can export it). */
export function settingsPages(me: Me): Array<{ href: Route; label: string }> {
  const org = me.organizations.find((item) => item.id === me.session.activeOrganizationId);
  const manages = org?.role === "owner" || org?.role === "admin";
  return [
    { href: "/settings/preferences", label: "Preferences" },
    { href: "/settings/account", label: "Account security" },
    { href: "/settings/agents", label: "Agents" },
    ...(org && org.id !== me.personalOrgId ? [{ href: "/settings/members", label: "Members" } as const] : []),
    ...(manages
      ? ([
          { href: "/settings/policies", label: "Policies" },
          { href: "/settings/ai", label: "AI account" },
          { href: "/settings/usage", label: "Usage" },
          { href: "/settings/audit", label: "Audit log" },
          ...(org.id !== me.personalOrgId ? [{ href: "/settings/security", label: "Security" } as const] : []),
          { href: "/settings/webhooks", label: "Webhooks" },
        ] as const)
      : []),
    ...(org?.role.split(",").includes("owner") && org.id !== me.personalOrgId ? [{ href: "/settings/sso", label: "Single sign-on" } as const] : []),
    ...(org?.role.split(",").includes("owner") ? [{ href: "/settings/export", label: "Export" } as const] : []),
  ];
}

function NavLink({ href, label, icon: Icon, active, current, onNavigate }: { href: Route; label: string; icon?: LucideIcon; active: boolean; current: boolean; onNavigate?: () => void }) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={current ? "page" : undefined}
      className={cn(
        "relative flex h-10 items-center gap-2.5 rounded-md px-2.5 text-base text-muted-foreground transition-colors hover:bg-accent hover:text-foreground md:h-8 md:text-sm",
        !Icon && "ml-[1.05rem] rounded-l-none border-l pl-4 md:h-7",
        active && "font-medium text-foreground",
        current && "bg-selected hover:bg-selected",
        current && !Icon && "border-brand",
      )}
    >
      {Icon && <Icon className={cn("size-4", active && "text-brand-text")} />}
      {label}
    </Link>
  );
}

function Sidebar({ me, onNavigate }: { me: Me; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center px-4">
        <Link href="/dashboard" onClick={onNavigate} aria-label="CodeChatter home">
          <Logo />
        </Link>
        {/* In the phone's menu, the menu's own close button is beside it. */}
        <NotificationsBell meId={me.user.id} className={cn("ml-auto", onNavigate && "mr-9")} />
      </div>
      <div className="px-3">
        <OrgSwitcher />
      </div>
      <nav className="mt-4 flex min-h-0 flex-col gap-0.5 overflow-y-auto px-3 pb-3" aria-label="Main">
        {NAV.map(({ href, label, icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          const pages = href === "/settings" && active ? settingsPages(me) : [];
          // On a page inside Settings, that page is the current one; Settings only says where it is.
          const inside = pages.some((page) => page.href === pathname);
          return (
            <Fragment key={href}>
              <NavLink href={href as Route} label={label} icon={icon} active={active} current={active && !inside} onNavigate={onNavigate} />
              {pages.map((page) => (
                <NavLink key={page.href} href={page.href} label={page.label} active={page.href === pathname} current={page.href === pathname} onNavigate={onNavigate} />
              ))}
            </Fragment>
          );
        })}
      </nav>
      <div className="mt-auto border-t p-3">
        <UserMenu me={me} />
      </div>
    </div>
  );
}

export function AppShell({ me, children }: { me: Me; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <MeContext value={me}>
      <StatusKeeper />
      <div className="flex min-h-dvh bg-page">
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 border-r bg-panel md:block">
          <Sidebar me={me} />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-14 items-center gap-2 border-b bg-panel px-4 md:hidden">
            <Button variant="ghost" size="icon" className="-ml-2" aria-label="Open menu" onClick={() => setOpen(true)}>
              <Menu />
            </Button>
            <Logo />
          </div>
          {/* Pages are for reading, so their text is a size up from the room's. */}
          <main className="mx-auto w-full max-w-6xl flex-1 pb-12 text-base">{children}</main>
        </div>

        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="left" className="w-72 bg-panel p-0">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <Sidebar me={me} onNavigate={() => setOpen(false)} />
          </SheetContent>
        </Sheet>
      </div>
    </MeContext>
  );
}

type PageHeaderProps = {
  title: string;
  description?: string;
  /** The page's main action (one `brand` button at most), with quieter ones before it. */
  actions?: ReactNode;
  /** The page this one is inside, for a way back above the title. */
  back?: { href: Route; label: string };
};

export function PageHeader({ title, description, actions, back }: PageHeaderProps) {
  return (
    <div className="px-5 pt-6 pb-1 sm:px-8 sm:pt-8">
      {back && (
        <Link href={back.href} className="mb-2 -ml-1 inline-flex min-h-6 items-center gap-0.5 rounded-sm pr-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft aria-hidden className="size-4" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
        <div className="min-w-0">
          <h1 className="font-wide text-2xl font-semibold tracking-[-0.02em] text-balance [overflow-wrap:anywhere]">{title}</h1>
          {description && <p className="mt-1 max-w-2xl text-pretty text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap gap-2 max-sm:[&>*]:h-10">{actions}</div>}
      </div>
    </div>
  );
}
