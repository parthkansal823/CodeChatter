"use client";

import { Check, Copy, ExternalLink, Globe2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { setPublished, type PageRecord } from "@codechatter/workspace-model/docs/pages-model";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { copyText } from "@/lib/clipboard";
import { formatRelativeTime } from "@/lib/format";

import { useRoom } from "../../room-context";
import { useDocs } from "./docs-context";
import { PageAddressField, usePageAddress } from "./page-address-field";
import { ownUrl, publicUrl } from "./publish";

const WHY_NOT = {
  interview: "Pages in an interview's room can't be published.",
  demo: "Pages of a demo room can't be published. Make an account, and those of your own rooms can.",
  organisation: "The room's organisation doesn't allow public pages.",
};

/** Share a page read-only with anyone who has the link. */
export function SharePopover({ page }: { page: PageRecord }) {
  const { roomId, indexDoc, editable } = useDocs();
  const { room } = useRoom();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const { publicPages } = room.policy;
  const allowed = publicPages === "allowed";
  const published = Boolean(page.publishToken);
  const address = usePageAddress(roomId, page.id, open && published && allowed);
  const long = page.publishToken ? publicUrl(roomId, page.id, page.publishToken) : "";
  const link = address.data?.name ? ownUrl(address.data.space, address.data.name) : long;

  const publish = (on: boolean) => {
    setPublished(indexDoc, page.id, on);
    toast.success(on ? "Page published. Anyone with the link can read it." : "Page unpublished. Its links no longer work.");
  };

  const copy = async () => {
    if (await copyText(link)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } else toast.message(link);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant={published ? "secondary" : "ghost"} size="xs">
          <Globe2 /> {published ? "Published" : "Share"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p id="publish-label" className="text-sm font-medium">
              Publish to the web
            </p>
            <p id="publish-about" className="mt-0.5 text-xs text-muted-foreground">
              {publicPages === "allowed" ? "Anyone with the link can read this page. They can't edit it, or see its comments or the rest of the room." : WHY_NOT[publicPages]}
            </p>
          </div>
          {/* One that was published before can always be taken back. */}
          <Switch aria-labelledby="publish-label" aria-describedby="publish-about" checked={published} disabled={!editable || (!allowed && !published)} onCheckedChange={publish} />
        </div>
        {published && allowed && (
          <div className="mt-3 grid gap-2">
            <Input readOnly aria-label="Public link" value={link} onFocus={(e) => e.currentTarget.select()} className="h-7 font-mono text-xs" />
            <div className="flex gap-1.5">
              <Button size="sm" variant="outline" className="flex-1" onClick={copy}>
                {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy link"}
              </Button>
              <Button size="sm" variant="outline" className="flex-1" asChild>
                <a href={link} target="_blank" rel="noreferrer">
                  <ExternalLink /> Open
                </a>
              </Button>
            </div>
            {editable && address.data && <PageAddressField key={page.id} page={page} address={address.data} />}
            <p className="text-xs text-muted-foreground">
              {page.publishedAt ? `Published ${formatRelativeTime(new Date(page.publishedAt))}. ` : ""}Readers see the page as it is when they open it. Anything that looks like a key is hidden.
            </p>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
