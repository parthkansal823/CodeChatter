/** The Android apps that builds have made in the room: to download, or to get onto a phone by scanning a code. */
"use client";

import { APP_LINK_MINUTES, isUnsigned, type AndroidApp, type AndroidAppLink } from "@codechatter/contracts";
import { useMutation } from "@tanstack/react-query";
import { Check, Copy, Download, Loader2, QrCode as QrIcon, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { QrCode } from "@/components/qr-code";
import { useRoom } from "@/components/room/room-context";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { formatBytes } from "@/lib/blobs";
import { copyText } from "@/lib/clipboard";
import { formatRelativeTime } from "@/lib/format";

/** Enough for the build that was just made; the older ones are asked for. */
const FIRST = 3;
const nameOf = (app: AndroidApp) => app.path.slice(app.path.lastIndexOf("/") + 1);

export function AndroidApps({ apps }: { apps: AndroidApp[] }) {
  const { room, can } = useRoom();
  const [all, setAll] = useState(false);
  const [app, setApp] = useState<AndroidApp | null>(null);
  const link = useMutation({ mutationFn: ({ path }: AndroidApp) => api<AndroidAppLink>(`/api/rooms/${room.id}/sandbox/android/link`, { method: "POST", json: { path } }) });
  if (apps.length === 0) return null;
  const makeLink = (of: AndroidApp) => {
    setApp(of);
    link.mutate(of);
  };
  return (
    <section aria-label="Built apps">
      <h3 className="mt-5 mb-2 text-xs font-medium text-muted-foreground">Built apps</h3>
      <ul className="divide-y rounded-md border text-sm">
        {(all ? apps : apps.slice(0, FIRST)).map((each) => (
          <li key={each.path} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
            <Smartphone aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-40 flex-1">
              <p className="truncate" title={each.path}>
                {nameOf(each)}
              </p>
              <p className="text-xs [overflow-wrap:anywhere] text-muted-foreground">
                {[each.id ? `${each.id}${each.version ? ` ${each.version}` : ""}` : each.path, formatBytes(each.bytes), `built ${formatRelativeTime(each.builtAt)}`].join(" · ")}
              </p>
              {isUnsigned(each.path) && <p className="text-xs text-warning">It isn&apos;t signed, so phones refuse it. A debug build is signed by itself.</p>}
            </div>
            {can("code.run") && (
              <div className="flex gap-1">
                <Button asChild size="xs" variant="ghost">
                  <a href={`/api/rooms/${room.id}/sandbox/android/app?${new URLSearchParams({ path: each.path })}`} download aria-label={`Download ${nameOf(each)}`}>
                    <Download /> Download
                  </a>
                </Button>
                {!isUnsigned(each.path) && (
                  <Button size="xs" variant="outline" aria-label={`On a phone: ${nameOf(each)}`} onClick={() => makeLink(each)}>
                    <QrIcon /> On a phone
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {apps.length > FIRST && (
        <Button size="xs" variant="ghost" className="mt-1" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${apps.length - FIRST} more`}
        </Button>
      )}
      {app && (
        <Dialog open onOpenChange={(open) => !open && setApp(null)}>
          <DialogContent className="max-h-[90dvh] gap-3 overflow-y-auto p-5 sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Get {nameOf(app)} on a phone</DialogTitle>
              <DialogDescription>
                Scan the code with the phone&apos;s camera to download the app. The link works for {APP_LINK_MINUTES} minutes. Nobody has to sign in, so share it only with people who may have
                the app.
              </DialogDescription>
            </DialogHeader>
            {link.error ? (
              <Banner kind="warning" role="alert">
                {link.error instanceof ApiError ? link.error.detail : "The link couldn't be made. Try again."}
              </Banner>
            ) : link.data ? (
              <PhoneLink key={link.data.path} link={link.data} again={() => makeLink(app)} />
            ) : (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 aria-hidden className="size-4 animate-spin" /> Making a link
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setApp(null)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

function PhoneLink({ link, again }: { link: AndroidAppLink; again: () => void }) {
  const [over, setOver] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setOver(true), Math.max(0, Date.parse(link.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [link.expiresAt]);
  if (over)
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2.5 text-sm">
        <p className="min-w-0 flex-1">This link has run out.</p>
        <Button size="sm" onClick={again}>
          Make a new one
        </Button>
      </div>
    );
  const address = `${window.location.origin}${link.path}`;
  const copy = async () => {
    if (!(await copyText(address))) return void toast.message(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <>
      {["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname) && (
        <Banner kind="warning" title="A phone can't open this address">
          CodeChatter is open at {window.location.hostname} here, which means &quot;this computer&quot; on every device. Open it at an address the phone can reach, and make the link there.
        </Banner>
      )}
      <QrCode text={address} label="QR code of the link to the app" className="mx-auto w-56 max-w-full" />
      <div className="flex gap-2">
        <Input readOnly aria-label="Link to the app" value={address} onFocus={(event) => event.target.select()} className="min-w-0 flex-1 text-xs" />
        <Button variant="outline" onClick={() => void copy()}>
          {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
        <li>Open the file once it has downloaded.</li>
        <li>If Android asks, allow the browser to install apps, and go back.</li>
        <li>If it won&apos;t install over a copy that came from somewhere else, remove that copy first.</li>
      </ol>
    </>
  );
}
