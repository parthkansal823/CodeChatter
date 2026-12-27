"use client";

import type { LineStory, LineStoryMoment } from "@codechatter/contracts";
import { placeOfThread } from "@codechatter/workspace-model";
import { useQuery } from "@tanstack/react-query";
import { CircleHelp, GitCommitHorizontal, History, Loader2, MessageSquare, MessageSquareText, Package, Sparkles, SquareTerminal } from "lucide-react";
import { Fragment, useMemo, type ReactNode } from "react";

import { PresenceAvatar, slotFor } from "@/components/presence/presence";
import { useCommentsUi, useCommentThreads } from "@/components/room/code-comments/store";
import { useEditorUi } from "@/components/room/editor/ui-store";
import { FileIcon } from "@/components/room/file-icon";
import { checkpointTitle } from "@/components/room/history/checkpoints";
import { useRoom } from "@/components/room/room-context";
import { useAiRequests } from "@/components/room/tools/ai/ai-requests";
import { useAiStatus } from "@/components/room/use-ai-status";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { requestLineStory, StillLooking } from "./ask";
import { lineRange, questionFor, wholeText, writerOf, wroteWhat, type AskedLines } from "./describe";

const time = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
/** Lines changed in part, and pieces of one, that are written out. */
const PARTS = 4;

/**
 * "Why is this code here?": who wrote these lines and when, from the room's saved edits, with
 * what was said in chat around then, how the file was before, the comments on the lines and
 * the commit that followed. Oldest first, as it happened.
 */
export function LineStoryDialog({ asked, onClose }: { asked: AskedLines & { fileId: string }; onClose: () => void }) {
  const { room, doc, provider, can } = useRoom();
  const threads = useCommentThreads();
  const ai = useAiStatus();
  const story = useQuery({
    queryKey: ["line-story", room.id, asked.fileId, asked.ranges],
    queryFn: () => requestLineStory(provider, asked),
    // What's written stays written, but chat and commits come after it: asked anew each time.
    gcTime: 0,
    staleTime: Infinity,
    retry: (failures, error) => failures < 5 && error instanceof StillLooking,
    retryDelay: 1000,
  });
  const comments = useMemo(
    () =>
      threads.filter((thread) => {
        const place = thread.fileId === asked.fileId ? placeOfThread(doc, thread) : null;
        return place && place.to > place.from && place.startLine <= asked.toLine && place.endLine >= asked.fromLine;
      }),
    [threads, doc, asked],
  );
  const lines = asked.text.split("\n");

  const askAi = (told: LineStory) => {
    const said = comments.map((thread) => ({ by: thread.by.name, text: thread.messages[0]!.text }));
    onClose();
    useAiRequests.getState().ask({ mode: "assistant", prompt: questionFor(asked, told, said, time), attach: { file: true, selection: true } });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-3 p-5 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-base">Why is this code here?</DialogTitle>
          <DialogDescription className="flex min-w-0 items-center gap-1.5 text-xs">
            <FileIcon name={asked.path.slice(asked.path.lastIndexOf("/") + 1)} />
            <span className="min-w-0 truncate">
              {asked.path}, {lineRange(asked.fromLine, asked.toLine)}
            </span>
          </DialogDescription>
        </DialogHeader>
        <pre tabIndex={0} aria-label="The code" className="max-h-32 shrink-0 overflow-auto rounded-md border bg-panel py-1 font-mono text-xs">
          {lines.map((line, index) => (
            <div key={index} className="min-w-max px-2">
              <span aria-hidden className="mr-3 inline-block w-6 text-right text-muted-foreground select-none">
                {asked.fromLine + index}
              </span>
              {line}
            </div>
          ))}
        </pre>
        <div className="-mx-5 min-h-0 overflow-y-auto px-5" aria-live="polite">
          {story.isPending ? (
            <p role="status" className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
              <Loader2 aria-hidden className="size-3.5 animate-spin" /> Reading the room&apos;s history…
            </p>
          ) : story.isError ? (
            <Banner kind="destructive" role="alert">
              <span className="flex flex-wrap items-center gap-2">
                {story.error.message}
                <Button size="xs" variant="outline" disabled={story.isFetching} onClick={() => void story.refetch()}>
                  Try again
                </Button>
              </span>
            </Banner>
          ) : (
            <ol aria-label="What happened, oldest first" className="grid gap-4">
              {!story.data.moments.length && (
                <Step icon={<CircleHelp />}>
                  <p>The room&apos;s history doesn&apos;t say who wrote this.</p>
                </Step>
              )}
              {story.data.moments.flatMap((moment, index) => [
                <Moment key={index} moment={moment} asked={asked} onClose={onClose} />,
                ...(index === 0 && story.data.omitted
                  ? [
                      <Step key="omitted" icon={<History />}>
                        <p className="text-xs text-muted-foreground">
                          {story.data.omitted} more {story.data.omitted === 1 ? "change" : "changes"} between these two. Pick fewer lines to see them.
                        </p>
                      </Step>,
                    ]
                  : []),
              ])}
              {comments.map((thread) => (
                <Step key={thread.id} icon={<MessageSquareText />}>
                  <p>
                    <span className="font-medium">{thread.by.name}</span> commented here <Time at={thread.at} />
                  </p>
                  <p className="line-clamp-3 text-xs break-words text-muted-foreground">{thread.messages[0]!.text}</p>
                  <Button
                    size="xs"
                    variant="outline"
                    className="w-fit"
                    onClick={() => {
                      onClose();
                      useCommentsUi.getState().focusThread(thread.id);
                    }}
                  >
                    Open the comment{thread.messages.length > 1 && ` and ${thread.messages.length - 1} ${thread.messages.length === 2 ? "reply" : "replies"}`}
                  </Button>
                </Step>
              ))}
              {story.data.commit && <Commit commit={story.data.commit} repo={room.repo} />}
            </ol>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-3">
          <p className="min-w-0 flex-1 basis-52 text-xs text-muted-foreground">From the room&apos;s saved edits and chat, which everyone in the room can see.</p>
          {can("room.chat") && ai.data?.configured && Boolean(story.data?.moments.length) && (
            <Button size="sm" variant="outline" title="Sends the file, these lines and what's shown here to the AI" onClick={() => askAi(story.data!)}>
              <Sparkles /> Ask the AI to explain
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const Time = ({ at }: { at: number }) => (
  <time dateTime={new Date(at).toISOString()} className="text-xs text-muted-foreground">
    {time(at)}
  </time>
);

function Step({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="mt-0.5 flex size-6 shrink-0 items-center justify-center text-muted-foreground [&>svg]:size-4">
        {icon}
      </span>
      <div className="grid min-w-0 flex-1 gap-1.5 pt-0.5">{children}</div>
    </li>
  );
}

const ICON = { start: <Package />, program: <SquareTerminal />, unknown: <CircleHelp /> };

function Moment({ moment, asked, onClose }: { moment: LineStoryMoment; asked: AskedLines; onClose: () => void }) {
  const { room, me, mySlot } = useRoom();
  const wrote = useMemo(() => wroteWhat(asked, moment.wrote), [asked, moment.wrote]);
  const { by } = moment;
  const icon =
    moment.kind === "person" ? (
      <PresenceAvatar name={by?.name ?? "?"} image={by?.image} slot={by?.id === me.user.id ? mySlot : by ? slotFor(by.id, mySlot) : undefined} size={22} />
    ) : (
      ICON[moment.kind]
    );
  const more = wrote.parts.length - PARTS;
  return (
    <Step icon={icon}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="font-medium">{writerOf(moment)}</span>
        {moment.withAi && (
          <Badge variant="info">
            <Sparkles aria-hidden /> With the AI
          </Badge>
        )}
        {moment.kind !== "start" && <Time at={moment.from} />}
      </p>
      <p className="text-xs break-words">
        {wrote.spacing ? "Changed the spacing" : wholeText(wrote.whole, asked)}
        {wrote.parts.slice(0, PARTS).map((part, index) => (
          <span key={index}>
            {index > 0 || wrote.whole.length ? ", " : "Wrote "}
            {part.texts.slice(0, PARTS).map((text, at) => (
              <Fragment key={at}>
                {at > 0 && " "}
                <code className="rounded-sm bg-muted px-1 py-0.5 font-mono">{text.length > 60 ? `${text.slice(0, 60)}…` : text}</code>
              </Fragment>
            ))}
            {part.texts.length > PARTS && " …"}
            {asked.fromLine !== asked.toLine && ` on line ${part.line}`}
          </span>
        ))}
        {more > 0 && ` and ${more} more ${more === 1 ? "line" : "lines"}`}
      </p>
      {moment.kind === "start" && (
        <p className="text-xs text-muted-foreground">
          {room.repo ? (
            <>
              It came with {room.repo}.{" "}
              <a
                href={`https://github.com/${room.repo}/blame/HEAD/${asked.path.split("/").map(encodeURIComponent).join("/")}`}
                target="_blank"
                rel="noreferrer"
                className="text-foreground underline underline-offset-2"
              >
                Its history on GitHub
              </a>
            </>
          ) : (
            "It was in the files this room started with."
          )}
        </p>
      )}
      {moment.chat.length > 0 && (
        <ul aria-label="In chat around then" className="grid gap-1 border-l-2 pl-2.5 text-xs">
          {moment.chat.map((said) => (
            <li key={said.id} className="space-x-1 break-words">
              <MessageSquare aria-hidden className="inline size-3 align-[-2px] text-muted-foreground" />
              <span className="font-medium">{said.by}</span> <Time at={said.at} />
              {said.about && <span className="text-muted-foreground">· about this code</span>}
              <span className="line-clamp-3 whitespace-pre-line text-muted-foreground">{said.text}</span>
            </li>
          ))}
        </ul>
      )}
      {moment.before && (
        <Button
          size="xs"
          variant="outline"
          className="w-fit max-w-full"
          title={`The file beside how it was at “${checkpointTitle(moment.before)}”, ${time(moment.before.at)}`}
          onClick={() => {
            onClose();
            useEditorUi.getState().setHistoryDiff({ checkpointId: moment.before!.id, path: asked.path });
          }}
        >
          <History />
          <span className="truncate">See the file before this</span>
        </Button>
      )}
    </Step>
  );
}

function Commit({ commit, repo }: { commit: NonNullable<LineStory["commit"]>; repo: string | null }) {
  const name = <span className="font-mono">{commit.commit.slice(0, 7)}</span>;
  return (
    <Step icon={<GitCommitHorizontal />}>
      <p>
        <span className="font-medium">{commit.by ?? "Someone"}</span> committed to GitHub next <Time at={commit.at} />
      </p>
      <p className="text-xs text-muted-foreground">
        {repo ? (
          <a href={`https://github.com/${repo}/commit/${commit.commit}`} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-2">
            {name}
          </a>
        ) : (
          name
        )}{" "}
        on {commit.branch}
      </p>
    </Step>
  );
}
