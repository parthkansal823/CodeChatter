"use client";

import { AI_LIMITS, AI_MODES, buildProjectDigest, citationsNotShown, parseAgentReply, pathsNotInProject, type AiChatInput, type AiMode, type AiStatus, type CodebaseHits, type ExplainDataContext, type ProjectFile, type RoomAnalysis } from "@codechatter/contracts";
import { findByPath, flatten, listTree, textOf, type TreeNode } from "@codechatter/workspace-model";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquarePlus, RotateCw, Sparkles } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useFileTree } from "@/components/room/hooks";
import { useRoom } from "@/components/room/room-context";
import { useRun } from "@/components/room/run-context";
import type { RoomToolProps } from "@/components/room/tools/registry";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { openRoomFile } from "@/components/room/editor/editor-opener";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { checkpointBeforeAi } from "@/components/room/history/checkpoints";
import { useAiStatus } from "@/components/room/use-ai-status";

import { filesInPlay, taskAnswers } from "./agent-auto";
import { AgentBar, AgentLevelSelect } from "./agent-bar";
import { filesToAttach } from "./agent-runner";
import { AgentReply } from "./agent-steps";
import { AiMarkdown } from "./ai-markdown";
import { appliedToast, applyAiText, captureRange, fingerprint, firstCodeBlock, matchTrailingNewline, undoAi } from "./ai-edit";
import { useAiRequests, type AiAttach, type AiRequest } from "./ai-requests";
import { Composer } from "./composer";
import { EditCard } from "./edit-card";
import { NumbersItUsed } from "./explain-data";
import type { ChatEntry, EditTarget } from "./history";
import type { PastedImage } from "./image";
import { MODES, SUMMARY_WINDOWS } from "./modes";
import { ReviewDialog, type Review } from "./review-dialog";
import { SetupPanel } from "./setup-panel";
import { PostSummary } from "./post-summary";
import { describeChanges, ensureBaseline } from "./summary-changes";
import { stepsOf, useAgent, type Agent } from "./use-agent";
import { useAiChat } from "./use-ai-chat";
import { readSelection, useSelectionRange } from "./use-editor-selection";
import { HiddenSecrets, withSecrets } from "./hidden-secrets";
import { SteeredNote } from "./steered";
import { formatTokens, UsageMeter } from "./usage-meter";

/** The AI tab in the room's right panel. */
export default function AiTool({ activeFile }: RoomToolProps) {
  const { room } = useRoom();
  const status = useAiStatus();

  if (status.isPending) {
    return (
      <div role="status" className="grid gap-2 p-4" aria-label="Loading the AI">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-4 w-3/4" />
      </div>
    );
  }
  if (status.isError) {
    return (
      <div className="p-4 text-sm">
        <p className="text-muted-foreground">Couldn&apos;t check whether AI is set up on this server.</p>
        <Button className="mt-2" size="sm" variant="outline" onClick={() => void status.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (!room.policy.ai) {
    return (
      <div className="grid gap-1 p-4 text-sm">
        <h3 className="font-medium">The AI is off in this room</h3>
        <p className="text-muted-foreground">Its organisation has turned the AI off. The organisation&apos;s owners and admins can change that in Settings, under Policies.</p>
      </div>
    );
  }
  if (!status.data.configured) return <SetupPanel status={status.data} />;
  return <AiChat status={status.data} activeFile={activeFile} />;
}

// Head and tail of an oversized file; the server trims further to its own budget.
function clipMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const marker = "\n… [middle of the file omitted] …\n";
  const head = Math.floor((max - marker.length) * 0.6);
  return text.slice(0, head) + marker + text.slice(text.length - (max - marker.length - head));
}

/** What's kept of each passage to show under an answer: this conversation is kept in the browser. */
const SHOWN_PASSAGE_CHARS = 1500;
/** Bigger than this, a file isn't read for a review: it's almost certainly not written by hand. */
const PROJECT_FILE_CHARS = 1_000_000;
/** A review shouldn't run the tools again for every question that follows it. */
const ANALYSIS_STILL_FRESH_MS = 10 * 60_000;

/** One that may need scrolling, which the keyboard has to reach. */
const LONG_MESSAGE = 250;
/** On the messages the agent's own steps make. */
const STEP_RESULTS = "Step results";

function AiChat({ status, activeFile }: { status: AiStatus; activeFile: TreeNode | null }) {
  const { room, doc, provider, can, synced } = useRoom();
  const queryClient = useQueryClient();
  const [preparing, setPreparing] = useState(false);
  // The table being talked about, for the questions that follow the first.
  const dataInHand = useRef<ExplainDataContext | null>(null);
  const run = useRun();
  const tree = useFileTree();
  const chat = useAiChat(room.id);
  // It sends results long after the render it started in, so it goes through `latest` below.
  const sendResults = useRef<(results: string, entries: ChatEntry[], paths: string[]) => void>(() => {});
  const [attach, setAttach] = useState<AiAttach>(() => MODES[chat.mode].attach);
  const [draft, setDraft] = useState("");
  const [image, setImage] = useState<PastedImage | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [windowMinutes, setWindowMinutes] = useState(60);
  const selection = useSelectionRange(activeFile?.id ?? null);
  const filePaths = useMemo(() => flatten(tree).filter((n) => n.kind === "file").map((n) => n.path), [tree]);
  const fileCount = filePaths.length;
  const panel = useRef<HTMLDivElement>(null);
  const [visible] = useState(() => () => panel.current?.offsetParent !== null);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const mode = chat.mode;
  const canChat = can("room.chat");
  const agent = useAgent({ chat, setReview, visible, send: (...results) => sendResults.current(...results) });

  // A first look at the files, so a later summary can say what changed since.
  useEffect(() => {
    if (synced) ensureBaseline(room.id, doc);
  }, [synced, room.id, doc]);

  const changeMode = (next: AiMode) => {
    chat.setMode(next);
    setAttach(MODES[next].attach);
  };

  /** Read the attached context now, so the AI sees the code as it is at send time. */
  const collect = (use: AiAttach, forMode: AiMode, extraPaths: string[] = []) => {
    const context: AiChatInput["context"] = { runOutput: false, ...(forMode === "agent" && { agent: agent.level }) };
    const labels: string[] = [];
    let target: EditTarget | undefined;
    const ytext = activeFile ? textOf(doc, activeFile.id) : undefined;
    const selected = use.selection && activeFile ? readSelection(doc, provider.awareness!.getLocalState(), activeFile.id) : null;
    // Changing a whole file needs the file in front of the model.
    const wantFile = use.file || (forMode === "edit" && !selected);
    if (wantFile && activeFile && ytext) {
      context.file = { path: activeFile.path, text: clipMiddle(ytext.toString(), AI_LIMITS.fileChars) };
      labels.push(activeFile.name);
    }
    if (selected && activeFile) {
      context.selection = { path: activeFile.path, text: selected.text.slice(0, AI_LIMITS.selectionChars), startLine: selected.startLine, endLine: selected.endLine };
      labels.push(`Lines ${selected.startLine}-${selected.endLine}`);
    }
    if (use.run) {
      context.runOutput = true;
      labels.push("Run output");
    }
    if (use.paths) {
      context.paths = flatten(listTree(doc))
        .filter((n) => n.kind === "file" && n.path.length <= AI_LIMITS.pathChars)
        .slice(0, AI_LIMITS.paths)
        .map((n) => n.path);
      labels.push("File list");
    }
    if (extraPaths.length) context.extraFiles = filesToAttach(doc, extraPaths.filter((path) => path !== context.file?.path));
    // Which files it's given whole, to tell later whether a change it makes is from the newest version.
    let seen: ChatEntry["seen"];
    if (forMode === "agent") {
      const given = [...(context.file ? [context.file] : []), ...(context.extraFiles ?? [])];
      seen = Object.fromEntries(
        given.flatMap(({ path, text }) => {
          const file = findByPath(doc, path);
          return file && textOf(doc, file.id)?.toString() === text ? [[path, fingerprint(text)]] : [];
        }),
      );
    }
    if (forMode === "summary") {
      context.summary = { minutes: windowMinutes, changes: describeChanges(room.id, doc, windowMinutes) };
      labels.push(SUMMARY_WINDOWS.find(([minutes]) => minutes === windowMinutes)?.[1] ?? `Last ${windowMinutes} minutes`);
    }
    if (forMode === "project") {
      const files: ProjectFile[] = flatten(listTree(doc))
        .filter((n) => n.kind === "file")
        .map((n) => {
          const content = n.blob ? undefined : textOf(doc, n.id);
          return { path: n.path, text: content && content.length <= PROJECT_FILE_CHARS ? content.toString() : null };
        });
      const analysis = queryClient.getQueryData<RoomAnalysis>(["room-analysis", room.id]) ?? null;
      context.project = buildProjectDigest(files, analysis);
      labels.push(`${files.length} ${files.length === 1 ? "file" : "files"}`);
      if (analysis) labels.push(`Analysis from ${new Date(analysis.at).toLocaleTimeString()}`);
    }
    if (forMode === "edit" && activeFile && ytext) {
      target = {
        fileId: activeFile.id,
        path: activeFile.path,
        range: selected ? captureRange(ytext, selected.start, selected.end) : null,
        fingerprint: fingerprint(selected ? selected.text : ytext.toString()),
      };
    }
    return { context, labels, target, seen };
  };

  const submit = (
    raw: string,
    sendMode: AiMode,
    use: AiAttach,
    history: ChatEntry[] = chat.entries,
    options: { auto?: boolean; extraPaths?: string[]; labels?: string[]; analysed?: boolean; hits?: CodebaseHits; data?: ExplainDataContext } = {},
  ) => {
    // What the search or the tools just found carries on past `preparing`, which may not have caught up yet.
    if (chat.busy || (preparing && !options.hits && !options.analysed) || !canChat) return;
    // A review stands on what the tools found, so they run first. If they can't (no Run rights, no sandbox), it goes on without them, and the model is told nothing ran.
    if (sendMode === "project" && !options.analysed) {
      setPreparing(true);
      void (can("code.run")
        ? queryClient.fetchQuery({
            queryKey: ["room-analysis", room.id],
            queryFn: () => api<RoomAnalysis>(`/api/rooms/${room.id}/analysis`, { method: "POST" }),
            staleTime: ANALYSIS_STILL_FRESH_MS,
          })
        : Promise.resolve()
      )
        .catch(() => toast.error("The analysis tools couldn't run, so this review is from the files alone."))
        .finally(() => {
          setPreparing(false);
          // After the state above lands: `submit` checks it.
          setTimeout(() => latest.current.submit(raw, sendMode, use, history, { ...options, analysed: true }));
        });
      return;
    }
    // Each question gets its own search, as what's relevant changes with it. It goes first, so the answer can stand on what it found.
    if (sendMode === "codebase" && !options.hits) {
      const question = raw.trim();
      if (!question) return;
      setPreparing(true);
      void api<CodebaseHits>(`/api/rooms/${room.id}/ai/retrieve`, { method: "POST", json: { question } })
        .then((hits) => {
          setTimeout(() => latest.current.submit(raw, sendMode, use, history, { ...options, hits }));
        })
        .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "The search couldn't run."))
        .finally(() => setPreparing(false));
      return;
    }
    if (options.data) dataInHand.current = options.data;
    if (sendMode === "data" && !dataInHand.current) return void toast.error('Press "Explain this data" on a table first.');
    const attached = !options.auto && image && status.vision ? image : null;
    const text = raw.trim() || MODES[sendMode].fallbackPrompt || (attached ? "What's in this image?" : "");
    if (!text) return;
    if (sendMode === "edit" && !activeFile) return void toast.error("Open the file you want to change first.");
    // What it's working on stays in front of it: what it read went with one message, and only that one.
    const inPlay = sendMode === "agent" ? (options.extraPaths ?? filesInPlay(history.filter((entry) => entry.role === "assistant" && entry.mode === "agent"), stepsOf)) : options.extraPaths;
    const { context, labels, target, seen } = collect(use, sendMode, inPlay);
    if (sendMode === "agent" && !options.auto) agent.begin();
    if (sendMode === "data" && dataInHand.current) {
      context.data = dataInHand.current;
      labels.push(`${dataInHand.current.summary.rows.toLocaleString()} rows, DuckDB's numbers`);
    }
    const { hits } = options;
    if (hits) {
      context.retrieved = hits.passages.map(({ path, start, end, name, text: body, found }) => ({ path, start, end, name, text: body, found }));
      labels.push(`${hits.passages.length} ${hits.passages.length === 1 ? "passage" : "passages"} found`);
    }
    stickToBottom.current = true;
    // An automatic follow-up must not eat what the person is typing.
    if (!options.auto) {
      setDraft("");
      setImage(null);
    }
    void chat.send(
      {
        text,
        mode: sendMode,
        context,
        labels: options.labels ?? labels,
        image: attached,
        ...(target && { target }),
        ...(seen && { seen }),
        ...(options.auto && { auto: true }),
        ...(hits && { passages: hits.passages.map((passage) => ({ path: passage.path, start: passage.start, end: passage.end, name: passage.name, text: passage.text.slice(0, SHOWN_PASSAGE_CHARS), found: passage.found })) }),
        ...(hits?.note && { searchNote: hits.note }),
        ...(options.data && { numbers: options.data.summary }),
      },
      history,
    );
  };

  const retry = (failed: ChatEntry) => {
    const index = chat.entries.findIndex((e) => e.id === failed.id);
    const question = chat.entries[index - 1];
    if (!question || question.role !== "user") return;
    chat.truncateFrom(question.id);
    const earlier = chat.entries.slice(0, index - 1);
    submit(question.content, question.mode, attach, earlier, question.auto ? { auto: true, extraPaths: filesInPlay(taskAnswers(earlier), stepsOf), labels: [STEP_RESULTS] } : {});
  };

  // Handlers that outlive a render (requests from other panels, steps finishing later) read the newest state here.
  const latest = useRef({ submit, changeMode, busy: chat.busy, entries: chat.entries, attach });
  useEffect(() => {
    latest.current = { submit, changeMode, busy: chat.busy, entries: chat.entries, attach };
    sendResults.current = (results, entries, paths) => submit(results, "agent", attach, entries, { auto: true, extraPaths: paths, labels: [STEP_RESULTS] });
  });

  // Requests from other panels ("Explain this error" in the Run output).
  useEffect(() => {
    const handle = (request: AiRequest) => {
      const use = { ...MODES[request.mode].attach, ...request.attach };
      latest.current.changeMode(request.mode);
      setAttach(use);
      if (request.send === false || latest.current.busy) setDraft(request.prompt);
      else latest.current.submit(request.prompt, request.mode, use, undefined, request.data ? { data: request.data } : {});
    };
    const take = () => {
      const request = useAiRequests.getState().take();
      if (request) handle(request);
    };
    // A request made before this panel opened is waiting already.
    queueMicrotask(take);
    return useAiRequests.subscribe((state) => state.pending && take());
  }, []);

  // Follow the answer as it streams, unless the reader scrolled up.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [chat.entries]);

  /** "Apply to file" on a code block: replace the whole open file, after a diff review. */
  const applyToFile = async (code: string) => {
    if (!activeFile) return;
    const ytext = textOf(doc, activeFile.id);
    if (!ytext) return;
    const before = ytext.toString();
    const mended = await withSecrets(room.id, activeFile.path, before, matchTrailingNewline(before, code));
    if (mended.problem !== undefined) return void toast.error(mended.problem);
    const after = mended.text;
    setReview({
      title: `Replace ${activeFile.name}?`,
      description: "The whole file becomes the AI's code, for everyone in the room.",
      path: activeFile.path,
      before,
      after,
      acceptLabel: "Replace file",
      onAccept: async () => {
        if (!can("files.edit")) return void toast.error("You can't edit files in this room.");
        await checkpointBeforeAi(provider, room.id, `Before the AI replaced ${activeFile.path}`);
        if (applyAiText(doc, activeFile.id, after)) appliedToast(`Replaced ${activeFile.name}`, () => undoAi(doc, activeFile.id));
        else toast.error("That file no longer exists.");
      },
    });
  };

  const applyBlocked = !can("files.edit")
    ? "You can view this room but not edit files."
    : !activeFile
      ? "Open a file to apply code to it."
      : chat.busy
        ? "Wait for the answer to finish."
        : null;
  const canSend = canChat && !chat.busy && !preparing && Boolean(draft.trim() || MODES[mode].fallbackPrompt || image);

  return (
    <div ref={panel} className="flex h-full min-h-0 flex-col bg-panel">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b px-1.5">
        <Select value={mode} onValueChange={(value) => changeMode(value as AiMode)} disabled={chat.busy}>
          <SelectTrigger size="sm" aria-label="AI mode" className="gap-1 border-transparent px-2 font-medium shadow-none hover:bg-accent data-[size=sm]:h-7 dark:bg-transparent">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            {AI_MODES.filter((m) => !MODES[m].notInPanel && (m !== "codebase" || (can("code.run") && room.kind !== "interview")) && (m !== "data" || mode === "data")).map((m) => (
              <SelectItem key={m} value={m}>
                {MODES[m].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="min-w-0 flex-1 truncate text-right font-mono text-2xs text-muted-foreground" title={`Model: ${status.model}${status.own ? ", on your organisation's own account" : ""}`}>
          {status.model}
        </span>
        <UsageMeter />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-xs" variant="ghost" aria-label="New conversation" onClick={chat.clear} disabled={chat.entries.length === 0}>
              <MessageSquarePlus />
            </Button>
          </TooltipTrigger>
          <TooltipContent>New conversation</TooltipContent>
        </Tooltip>
      </div>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-3"
        role="log"
        aria-label="AI conversation"
        aria-live="polite"
        aria-busy={chat.busy}
      >
        {chat.entries.length === 0 ? (
          <EmptyState
            size="panel"
            as="p"
            icon={Sparkles}
            tone="violet"
            title={MODES[mode].label}
            className="px-1"
            actions={
              <div className="grid w-full gap-1.5">
                {MODES[mode].starters.map((starter) => (
                  <Button key={starter} size="sm" variant="outline" className="h-auto min-h-8 w-full justify-start py-1.5 text-left text-xs whitespace-normal" disabled={!canChat} onClick={() => submit(starter, mode, attach)}>
                    {starter}
                  </Button>
                ))}
              </div>
            }
          >
            {MODES[mode].description}
          </EmptyState>
        ) : (
          chat.entries.map((entry, i) => (
            <Entry
              key={entry.id}
              entry={entry}
              first={i === 0}
              currentMode={mode}
              onApply={activeFile ? applyToFile : undefined}
              applyBlocked={applyBlocked}
              paths={filePaths}
              onRetry={() => retry(entry)}
              agent={agent}
              setReview={setReview}
              patch={chat.patchEntry}
              period={SUMMARY_WINDOWS.find(([, label]) => chat.entries[i - 1]?.context?.includes(label))?.[1]}
            />
          ))
        )}
        {preparing && (
          <p role="status" className="mt-3 animate-pulse pl-3 font-ai text-sm text-muted-foreground">
            {mode === "codebase" ? "Searching the code…" : "Running the analysis tools over the project first…"}
          </p>
        )}
      </div>

      {mode === "agent" && <AgentBar agent={agent} />}
      <Composer
        draft={draft}
        onDraft={setDraft}
        placeholder={MODES[mode].placeholder}
        attach={attach}
        onAttach={setAttach}
        available={{ fileName: activeFile?.name ?? null, selection, hasRun: Boolean(run.run), fileCount }}
        image={image}
        onImage={setImage}
        vision={status.vision}
        busy={chat.busy}
        canChat={canChat}
        canSend={canSend}
        onSend={() => submit(draft, mode, attach)}
        onStop={mode === "agent" ? agent.stop : chat.stop}
        {...(mode === "agent" && { before: <AgentLevelSelect agent={agent} /> })}
        {...(mode === "summary" && { summaryWindow: { minutes: windowMinutes, onChange: setWindowMinutes } })}
      />
      <ReviewDialog review={review} onClose={() => setReview(null)} />
    </div>
  );
}

const ENDINGS: Partial<Record<NonNullable<ChatEntry["status"]>, string>> = {
  stopped: "Stopped.",
  cut: "The answer reached the model's length limit and was cut off.",
  refused: "The model declined to answer this.",
};

type EntryProps = {
  entry: ChatEntry;
  first: boolean;
  currentMode: AiMode;
  onApply: ((code: string) => void) | undefined;
  applyBlocked: string | null;
  paths: readonly string[];
  onRetry: () => void;
  agent: Agent;
  setReview: (review: Review | null) => void;
  patch: (id: string, patch: Partial<ChatEntry>) => void;
  /** Summary mode: the time it covers ("Last hour"). */
  period: string | undefined;
};

const FOUND_BY = { both: "by meaning and words", meaning: "by meaning", words: "by words" } as const;

/** What the search gave the model, so an answer can be checked. */
function WhatItRead({ passages, note }: { passages: NonNullable<ChatEntry["passages"]>; note: string | undefined }) {
  return (
    <div className="mt-2 grid gap-1 text-xs">
      {note && <p className="text-brand-text">{note}</p>}
      {passages.length === 0 ? (
        <p className="text-muted-foreground">The search found nothing to read.</p>
      ) : (
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            What it read: {passages.length} {passages.length === 1 ? "passage" : "passages"}
          </summary>
          <ol className="mt-1 grid gap-1.5">
            {passages.map((passage) => (
              <li key={`${passage.path}:${passage.start}`} className="grid gap-0.5 rounded-sm border p-1.5">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <button
                    type="button"
                    className="min-h-6 max-w-full truncate rounded-sm text-left font-mono hover:underline"
                    title={`Open ${passage.path}, line ${passage.start}`}
                    onClick={() => openRoomFile(passage.path, { startLine: passage.start, startColumn: 1, endLine: passage.start, endColumn: 1 })}
                  >
                    {passage.path}:{passage.start}-{passage.end}
                  </button>
                  <span className="text-muted-foreground">found {FOUND_BY[passage.found]}</span>
                </div>
                <pre tabIndex={0} role="group" aria-label={`The passage from ${passage.path}`} className="max-h-40 overflow-auto rounded-sm bg-chrome p-1 font-mono break-words whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {passage.text}
                </pre>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

function Entry({ entry, first, currentMode, onApply, applyBlocked, paths, onRetry, agent, setReview, patch, period }: EntryProps) {
  if (entry.role === "user" && entry.auto) {
    return (
      <details className="mt-3 pl-3 text-2xs text-muted-foreground">
        <summary className="cursor-pointer">What happened was sent to the AI</summary>
        <pre tabIndex={0} aria-label="What the AI was told" className="mt-1 max-h-48 overflow-auto border-l pl-2.5 font-mono leading-relaxed break-words whitespace-pre-wrap">
          {entry.content}
        </pre>
      </details>
    );
  }
  if (entry.role === "user") {
    const attached = [...(entry.context ?? []), ...(entry.image ? ["Image"] : [])];
    return (
      <div className={cn(!first && "mt-4")}>
        <div className="mb-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 pl-3">
          <span className="text-sm font-medium">You</span>
          {attached.length > 0 && <span className="text-2xs text-muted-foreground">with {attached.join(", ")}</span>}
        </div>
        {/* Your own messages carry the brand rule, as in the room chat. */}
        <div {...(entry.content.length > LONG_MESSAGE && { tabIndex: 0 })} className="max-h-48 overflow-y-auto border-l-2 border-brand pl-2.5 text-sm leading-relaxed break-words whitespace-pre-wrap">
          {entry.content}
        </div>
      </div>
    );
  }

  const streaming = entry.status === "streaming";
  const ending = entry.status ? ENDINGS[entry.status] : undefined;
  const code = entry.mode === "edit" && entry.status === "done" ? firstCodeBlock(entry.content) : null;
  const thinking = <p className="animate-pulse font-ai text-sm text-muted-foreground">Thinking…</p>;
  // A model that hasn't read a file may still name one that sounds right.
  const madeUp = (entry.mode === "project" || entry.mode === "codebase") && !streaming ? pathsNotInProject(entry.content, paths) : [];
  const notShown = entry.passages && !streaming ? citationsNotShown(entry.content, entry.passages).filter((place) => !madeUp.includes(place.slice(0, place.lastIndexOf(":")))) : [];
  return (
    <div className="mt-3">
      <div className="mb-0.5 flex items-baseline gap-2 pl-3">
        <span className="text-sm font-medium">AI</span>
        {entry.mode !== currentMode && <span className="text-2xs text-muted-foreground">{MODES[entry.mode].label}</span>}
      </div>
      <div className="border-l-2 border-border pl-2.5">
        {!entry.content ? (
          streaming ? thinking : null
        ) : entry.mode === "agent" ? (
          <AgentReply entry={entry} segments={parseAgentReply(entry.content)} streaming={streaming} agent={agent} />
        ) : (
          // Edit answers apply through their own review, so a code block there never replaces the whole file.
          <AiMarkdown
            text={entry.content}
            {...(entry.mode !== "edit" && entry.mode !== "data" && onApply && { onApply })}
            applyBlocked={streaming ? "Wait for the answer to finish." : applyBlocked}
            paths={paths}
          />
        )}
        {madeUp.length > 0 && (
          <p className="mt-2 text-xs text-brand-text">
            Not in this project, so don&apos;t rely on what it says about them: <span className="font-mono">{madeUp.join(", ")}</span>
          </p>
        )}
        {notShown.length > 0 && (
          <p className="mt-2 text-xs text-brand-text">
            It cites places it wasn&apos;t shown, so check them yourself: <span className="font-mono">{notShown.join(", ")}</span>
          </p>
        )}
        {entry.passages && <WhatItRead passages={entry.passages} note={entry.searchNote} />}
        {entry.numbers && <NumbersItUsed summary={entry.numbers} />}
        {code !== null && <EditCard entry={entry} code={code} setReview={setReview} patch={(p) => patch(entry.id, p)} />}
        {entry.mode === "summary" && entry.status === "done" && entry.content.trim() && (
          <PostSummary summary={entry.content} period={period} posted={Boolean(entry.posted)} onPosted={() => patch(entry.id, { posted: true })} />
        )}
        {ending && <p className="mt-1 text-xs text-muted-foreground">{ending}</p>}
        {entry.status === "error" && (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <p role="alert" className="text-destructive">
              {entry.error}
            </p>
            <button type="button" onClick={onRetry} className="inline-flex items-center gap-1 text-foreground hover:underline">
              <RotateCw className="size-3" /> Retry
            </button>
          </div>
        )}
        {entry.steered && !streaming && <SteeredNote steered={entry.steered} asks={entry.mode === "agent" && agent.level !== "ask"} />}
        {entry.hidden && <HiddenSecrets hidden={entry.hidden} />}
        {entry.usage && <p className="mt-1 text-2xs text-muted-foreground tabular-nums">{formatTokens(entry.usage)}</p>}
      </div>
    </div>
  );
}
