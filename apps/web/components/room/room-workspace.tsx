"use client";

import type { RoomSummary } from "@codechatter/contracts";
import { findByPath, flatten, isNotebookName, languageFor, listTree, textOf, type TreeNode } from "@codechatter/workspace-model";
import {
  BookOpen,
  FileText,
  Columns2,
  Eye,
  FileCode2,
  Globe2,
  Monitor,
  Image as ImageIcon,
  Bug,
  GitBranch,
  History,
  ListTree,
  Rows2,
  SquareX,
  MessageSquare,
  MessagesSquare,
  Search,
  SquareTerminal,
  Table2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { usePanelRef } from "react-resizable-panels";
import { toast } from "sonner";

import { BottomPanel, MAX_TERMINALS, type PanelTab, type RunningTask } from "@/components/room/bottom-panel";
import { ChatPanel } from "@/components/room/chat-panel";
import { CodeEditor } from "@/components/room/code-editor";
import { useRoomTabs, useTabs } from "@/components/room/editor-store";
import type { PaletteCommand } from "@/components/room/editor/command-palette";
import { DiffView } from "@/components/room/editor/diff-view";
import { FilePreview } from "@/components/room/editor/file-preview";
import { previewKindOf, PREVIEW_LABEL } from "@/components/room/editor/preview-kind";
import { connectDebugger, step, stopDebugging, useDebug } from "@/components/room/debug/debug-store";
import { DebugView } from "@/components/room/debug/debug-view";
import { startPicked } from "@/components/room/debug/start";
import { OutlineView } from "@/components/room/editor/outline-view";
import { EditorOverlays } from "@/components/room/editor/overlays";
import { useEditorSettings } from "@/components/room/editor/settings-store";
import {
  closeSplits,
  splitDown,
  toggleSplit,
  toggleZen,
  useEditorUi,
  type SplitSlot,
} from "@/components/room/editor/ui-store";
import {
  LSP_LANGUAGES,
  startLanguageClient,
  stopLanguageClients,
} from "@/components/room/editor/language-client";
import { setEditorOpener } from "@/components/room/editor/editor-opener";
import { revealInFile, type RevealRange } from "@/components/room/editor/reveal";
import { useProblems } from "@/components/room/editor/problems";
import { hasPrettierConfig, setFormatRoom, setPrettier } from "@/components/room/editor/sandbox-format";
import { useSettingsSync } from "@/components/room/editor/settings-sync";
import { buildTask, readTasks, taskInput, TASKS_PATH, type Task } from "@/components/room/editor/tasks";
import { clearRoomFiles, mirrorRoomFiles } from "@/components/room/editor/workspace-fs";
import { useEditorShortcuts, useKeyCommands, type KeyCommand } from "@/components/room/editor/shortcuts";
import { useInlineCompletions } from "@/components/room/editor/use-inline-completions";
import { Explorer } from "@/components/room/explorer";
import { runAll } from "@/components/room/notebook/kernel";
import { NotebookView } from "@/components/room/notebook/notebook-view";
import { useFileTree, usePeers } from "@/components/room/hooks";
import { PeoplePanel } from "@/components/room/people-panel";
import { useRoomPeople } from "@/components/room/people/use-room-people";
import { setReferenceSource } from "@/components/room/editor/reference-source";
import { ensureMonaco } from "@/components/room/monaco-setup";
import { isPaperName, isTexName, rootTexOf } from "@/components/room/paper/model";
import { PaperPane } from "@/components/room/paper/paper-pane";
import { appsFor, useRoomLayout } from "@/components/room/room-layout";
import { parseBibtex } from "@/components/room/tools/references/bibtex";
import { RoomProvider, useRoom } from "@/components/room/room-context";
import { RunButton } from "@/components/room/run-button";
import { RunProvider, useRun } from "@/components/room/run-context";
import { canRunFile } from "@/components/room/setup/room-config";
import { startSearch } from "@/components/room/search/search-store";
import { SearchView } from "@/components/room/search/search-view";
import { PullRequestView } from "@/components/room/source-control/pull-request-view";
import { GistDialog } from "@/components/room/source-control/gist-dialog";
import { RepoDiffView } from "@/components/room/source-control/repo-diff-view";
import { GitDiffView } from "@/components/room/source-control/git-diff-view";
import { SourceControlView } from "@/components/room/source-control/source-control-view";
import { HistoryDiffView } from "@/components/room/history/history-diff-view";
import { HistoryView } from "@/components/room/history/history-view";
import { CommentsView, OpenCommentsCount } from "@/components/room/code-comments/comments-view";
import { startCommentAt } from "@/components/room/code-comments/editor-comments";
import { getActiveEditor } from "@/components/room/editor/active-editor";
import { usePresentMode } from "@/components/room/editor/present";
import { PresentBanner } from "@/components/room/present-banner";
import { InterviewBanner } from "@/components/room/tools/interview/interview-banner";
import { useCandidateAiOff, useRoomInterview } from "@/components/room/tools/interview/use-interview";
import { CallDock } from "@/components/room/call/call-dock";
import { requestCheckpoint } from "@/components/room/history/checkpoints";
import { useRoomRepo } from "@/components/room/source-control/use-repo";
import { StatusBar } from "@/components/room/status-bar";
import { TaskPicker } from "@/components/room/task-picker";
import { TabBar } from "@/components/room/tab-bar";
import { AppsLauncher } from "@/components/room/apps-launcher";
import { BrowserPane } from "@/components/room/browser/browser-pane";
import { TitleBar } from "@/components/room/title-bar";
import { AI_TOOL_ID, useOpenAiOnRequest } from "@/components/room/tools/ai/ai-requests";
import { ROOM_TOOLS } from "@/components/room/tools/registry";
import { ToolHost } from "@/components/room/tools/tool-host";
import { WebPreview } from "@/components/room/web-preview";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Skeleton } from "@/components/ui/skeleton";
import type { Me } from "@/lib/me";
import { cn } from "@/lib/utils";

export default function RoomWorkspace({ room, me }: { room: RoomSummary; me: Me }) {
  return (
    <RoomProvider room={room} me={me}>
      <RunProvider>
        <Workspace />
      </RunProvider>
    </RoomProvider>
  );
}

/** The right panel: Chat, People, or a side tool (by id). */
type Right = string;

function Workspace() {
  const { room, doc, provider, synced, can } = useRoom();
  useInlineCompletions();
  // Your editor settings and themes, from and to your account.
  useSettingsSync();
  // What the language servers and TypeScript report: the Problems tab and the status bar's counts.
  const problems = useProblems(room.id);
  // Format document for Python, C, C++, shell, Go, Rust and Java goes to this room's sandbox.
  useEffect(() => {
    setFormatRoom(room.id);
    return () => setFormatRoom(null);
  }, [room.id]);
  const run = useRun();
  const tree = useFileTree();
  // With a Prettier config in the room, its web files format with the project's own Prettier.
  const usesPrettier = useMemo(() => hasPrettierConfig(tree), [tree]);
  useEffect(() => {
    setPrettier(usesPrettier);
    return () => setPrettier(false);
  }, [usesPrettier]);
  const peers = usePeers();
  const waitingToJoin = useRoomPeople().people?.waiting.length ?? 0;
  const tabs = useRoomTabs(room.id);
  const { open, close, prune } = useTabs();
  // The left sidebar: the file list, Search, the Outline or Source control, or none. Clicking the open one's icon closes it.
  const [sidebar, setSidebar] = useState<"files" | "search" | "outline" | "scm" | "history" | "comments" | "debug" | null>("files");
  // Source control: for a room on GitHub, and publishing one that isn't.
  const repo = useRoomRepo();
  const [gistOpen, setGistOpen] = useState(false);
  const showFiles = sidebar === "files";
  /** Ctrl+Shift+F (seeded from the editor's selection), Ctrl+Shift+H, the palette and the activity bar. */
  const openSearch = (options: { seed?: boolean; replace?: boolean } = {}) => {
    useEditorUi.getState().setZen(false);
    setSidebar("search");
    startSearch(room.id, options);
  };
  const [right, setRight] = useSidePanel(room.id);
  // An interview room opens on the question.
  useEffect(() => {
    if (room.kind === "interview") setRight((current) => current ?? "interview");
  }, [room.kind, setRight]);
  // The side panel's tabs scroll sideways when there are many; keep the chosen one in view.
  const sideTabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    sideTabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [right]);
  const [unread, setUnread] = useState(0);
  const onUnread = useCallback((n: number) => setUnread(n), []);
  // Clicking the open panel's icon closes it; any other icon switches to it.
  const toggleRight = (panel: Right) => setRight((current) => (current === panel ? null : panel));
  // "Explain error" and "Fix" on the Run output open the AI with their question.
  useOpenAiOnRequest(() => setRight(AI_TOOL_ID));

  // Plug-in tools (components/room/tools/registry.ts).
  const candidateAiOff = useCandidateAiOff();
  const tools = ROOM_TOOLS.filter((tool) => tool.visible?.(can, room, { candidateAiOff }) ?? true);
  const assessment = useRoomInterview().data?.mode === "assessment";
  // The same panel, called what it is.
  const [layout, setLayout] = useRoomLayout(room);
  const researching = layout === "research";
  const hasBib = flatten(tree).some((node) => node.kind === "file" && /\.bib$/i.test(node.name));
  const sideTools = tools
    .filter((tool) => tool.placement === "side" && (tool.id !== "references" || researching || hasBib))
    .map((tool) => (tool.id === "interview" && assessment ? { ...tool, label: "Assessment" } : tool));
  const mainTools = tools.filter((tool) => tool.placement === "main");
  const shownApps = appsFor(layout, mainTools);
  const [mainToolId, setMainToolId] = useState<string | null>(null);
  // The bar keeps the apps you pinned (Research, its own), and the one open now; the rest are under Apps.
  const pinnedApps = useEditorSettings((state) => state.pinnedApps);
  const barApps = researching
    ? shownApps
    : [...pinnedApps.flatMap((id) => shownApps.filter((tool) => tool.id === id)), ...shownApps.filter((tool) => tool.id === mainToolId && !pinnedApps.includes(tool.id))];
  const togglePin = (id: string) =>
    useEditorSettings.getState().update({ pinnedApps: pinnedApps.includes(id) ? pinnedApps.filter((each) => each !== id) : [...pinnedApps, id] });
  const mainTool = tools.find((tool) => tool.id === mainToolId && tool.placement === "main") ?? null;

  const files = useMemo(() => new Map(flatten(tree).map((n) => [n.id, n])), [tree]);
  const openTabs = tabs.open.map((id) => files.get(id)).filter((n): n is TreeNode => Boolean(n));
  const activeFile = tabs.active ? (files.get(tabs.active) ?? null) : null;

  // IntelliSense from the sandbox's language servers, for people who write code here, from
  // the first file in a language that has one; it runs until they leave the room.
  const canEdit = can("files.edit");
  const activeLanguage = activeFile ? languageFor(activeFile.name) : null;
  useEffect(() => {
    const language = LSP_LANGUAGES.find((l) => l === activeLanguage);
    if (canEdit && language) void startLanguageClient(room.id, language);
  }, [canEdit, activeLanguage, room.id]);
  useEffect(() => () => void stopLanguageClients(), [room.id]);

  // Files deleted by anyone disappear from everyone's tabs.
  useEffect(() => {
    if (synced) prune(room.id, new Set(files.keys()));
  }, [synced, files, prune, room.id]);

  // First visit: open the README or the first file so the room isn't blank.
  useEffect(() => {
    if (!synced || tabs.open.length > 0) return;
    const all = [...files.values()].filter((n) => n.kind === "file");
    const first = all.find((n) => /^readme/i.test(n.name)) ?? all[0];
    if (first) open(room.id, first.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [synced]);

  const openFile = (node: TreeNode) => {
    if (node.kind !== "file") return;
    setMainToolId(null);
    open(room.id, node.id);
  };
  const openFileById = (id: string) => {
    const node = files.get(id);
    if (node) openFile(node);
  };
  // Go to definition and the like into another file: open its tab at that place.
  const openAt = useRef<(path: string, range: RevealRange) => boolean>(() => false);
  useEffect(() => {
    openAt.current = (path, range) => {
      // Straight from the document: a file made a moment ago isn't in the drawn tree yet.
      const node = findByPath(doc, path);
      if (node?.kind !== "file") return false;
      openFile(node);
      revealInFile(node, range);
      return true;
    };
  });
  useEffect(() => {
    setEditorOpener((path, range) => openAt.current(path, range));
    return () => setEditorOpener(null);
  }, []);
  // Every room file, readable by the editor's services (for definitions in files nobody has open).
  useEffect(() => {
    if (synced) void ensureMonaco().then(() => mirrorRoomFiles(doc, [...files.values()]));
  }, [synced, files, doc]);
  useEffect(() => () => clearRoomFiles(), [room.id]);

  // The bottom panel (Output + terminals) collapses instead of unmounting, so
  // terminals stay connected while it's hidden.
  const panel = usePanelRef();
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>("output");
  const [terminals, setTerminals] = useState<number[]>([]);
  const showPanel = (tab?: PanelTab) => {
    if (tab) setPanelTab(tab);
    if (panel.current?.isCollapsed()) {
      panel.current.expand();
      panel.current.resize(280);
    }
  };
  const runActive = () => {
    if (!activeFile || !can("code.run")) return;
    // A notebook runs in its own kernel, cell by cell: Run is Run all.
    if (isNotebookName(activeFile.name)) return void runAll(room.id, doc, activeFile.id);
    if (!canRunFile(doc, activeFile)) {
      // Any language can run here: ask how, once.
      if (can("files.edit") && !activeFile.blob) useEditorUi.getState().open({ kind: "howToRun" });
      return;
    }
    showPanel("output");
    void run.start(activeFile.path);
  };
  const addTerminal = () => {
    const n = Array.from({ length: MAX_TERMINALS }, (_, i) => i + 1).find((i) => !terminals.includes(i));
    if (n === undefined) return;
    setTerminals([...terminals, n].sort());
    showPanel(`terminal-${n}`);
  };
  /** Show your first terminal, or open one. */
  const openTerminal = () => {
    if (!can("terminal.open")) return showPanel("output");
    const first = terminals[0];
    if (first === undefined) addTerminal();
    else showPanel(`terminal-${first}`);
  };
  // Live web preview, split beside the editor.
  const previewPanel = usePanelRef();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [paneShows, setPaneShows] = useState<"web" | "paper" | "browser">("web");
  const hasHtml = useMemo(
    () => [...files.values()].some((n) => n.kind === "file" && /\.html?$/i.test(n.name)),
    [files],
  );
  const openPane = (shows: "web" | "paper" | "browser") => {
    setPaneShows(shows);
    if (previewPanel.current?.isCollapsed()) {
      previewPanel.current.expand();
      previewPanel.current.resize("45%");
    }
  };
  const openPreview = () => openPane("web");
  const togglePane = (shows: "web" | "paper" | "browser") => (previewOpen && paneShows === shows ? previewPanel.current?.collapse() : openPane(shows));
  const togglePreview = () => togglePane("web");

  // \cite completes from the room's .bib files.
  useEffect(() => {
    setReferenceSource(() =>
      flatten(listTree(doc))
        .filter((node) => node.kind === "file" && !node.blob && /\.bib$/i.test(node.name))
        .flatMap((node) => parseBibtex(textOf(doc, node.id)?.toString() ?? "")),
    );
    return () => setReferenceSource(null);
  }, [doc]);

  // Going to the Research layout sets the room out for it: the files, the references, and the paper with its PDF.
  useEffect(() => {
    if (!researching || !synced) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- arranging panels once, on arriving at the layout, and it can only be done once the room's files are here.
    setSidebar("files");
    setRight((current) => current ?? "references");
    const all = [...files.values()].filter((node) => node.kind === "file" && !node.blob && isTexName(node.name));
    const root = rootTexOf(all.map((node) => ({ path: node.path, text: textOf(doc, node.id)?.toString() ?? "" })), null);
    const paper = all.find((node) => node.path === root);
    if (paper) {
      setMainToolId(null);
      open(room.id, paper.id);
      openPane("paper");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arriving at the layout: after that, the room is the person's to arrange.
  }, [researching, synced]);

  const closeTerminal = (n: number) => {
    setTerminals(terminals.filter((i) => i !== n));
    if (panelTab === `terminal-${n}`) setPanelTab("output");
  };

  // Tasks (.vscode/tasks.json and npm scripts) run in your Task terminal, one at a time.
  const [task, setTask] = useState<RunningTask | null>(null);
  const [taskPicker, setTaskPicker] = useState<{ title: string; tasks: Task[] } | null>(null);
  const roomTasks = () =>
    readTasks(
      [...files.values()]
        .filter((n) => n.kind === "file" && (n.path === TASKS_PATH || n.name === "package.json"))
        .map((n) => ({ path: n.path, text: textOf(doc, n.id)?.toString() ?? "" })),
      { activePath: activeFile?.path ?? null },
    );
  const runTask = (picked: Task) => {
    if (!can("terminal.open")) return;
    // A new id per run, so the Task terminal types the line again even for the same task.
    setTask((prev) => ({ label: picked.label, input: taskInput(picked), id: (prev?.id ?? 0) + 1 }));
    showPanel("task");
  };
  const pickTask = () => setTaskPicker({ title: "Run task", tasks: roomTasks() });
  /** Ctrl+Shift+B: the default build task, or a choice of the build tasks (or of every task when none is marked build). */
  const runBuildTask = () => {
    if (!can("terminal.open")) return;
    const tasks = roomTasks();
    const build = buildTask(tasks);
    if (build) return runTask(build);
    const builds = tasks.filter((t) => t.group === "build");
    setTaskPicker({ title: "Run build task", tasks: builds.length ? builds : tasks });
  };
  const closeTask = () => {
    setTask(null);
    if (panelTab === "task") setPanelTab("output");
  };

  // Ctrl/Cmd+Enter runs the open file from anywhere (Monaco's own Ctrl+Enter
  // is overridden); Ctrl+` opens a terminal. Keys typed into a terminal are its
  // own, and so is Ctrl+Enter in a tool that marks itself data-own-run-key (API
  // Studio sends, the database console runs its query): keybindings.ts's "notOwnKey".
  // Ctrl+Shift+F opens Search (Ctrl+Shift+H with replace), as in VS Code.
  const openSourceControl = () => {
    useEditorUi.getState().setZen(false);
    setSidebar("scm");
  };
  // F5 starts debugging the open file, or continues; Shift+F5 stops; F6 pauses; F10, F11
  // and Shift+F11 step over, into and out, as in VS Code (F9, a breakpoint, is the editor's).
  // Each says when it doesn't apply, and the key goes on to the page.
  const paused = () => useDebug.getState().session?.state === "stopped";
  const debugCommands: KeyCommand[] = can("code.run")
    ? [
        {
          id: "debug-continue",
          label: "Start or continue debugging",
          group: "Debug",
          run: () => {
            const session = useDebug.getState().session;
            if (session) {
              if (paused()) void step("continue");
              return true;
            }
            // The configuration picked in Run and debug, else the open file.
            if (!startPicked(doc, activeFile?.path ?? null)) return false;
            setSidebar("debug");
          },
        },
        {
          id: "debug-stop",
          label: "Stop debugging",
          group: "Debug",
          run: () => Boolean(useDebug.getState().session) && (stopDebugging(), true),
        },
        {
          id: "debug-pause",
          label: "Pause",
          group: "Debug",
          run: () => Boolean(useDebug.getState().session) && !paused() && (void step("pause"), true),
        },
        { id: "debug-over", label: "Step over", group: "Debug", run: () => paused() && (void step("next"), true) },
        { id: "debug-into", label: "Step into", group: "Debug", run: () => paused() && (void step("stepIn"), true) },
        { id: "debug-out", label: "Step out", group: "Debug", run: () => paused() && (void step("stepOut"), true) },
      ]
    : [];
  useKeyCommands("debug", debugCommands);
  const debugConsole = () => {
    if (sidebar === "debug") showPanel("debug");
  };
  const shortcuts = useRef({ debugConsole });
  useEffect(() => {
    shortcuts.current = { debugConsole };
  });
  // Everyone in the room follows its debugger, so a session anyone starts shows for all;
  // with Run and debug open, a session starting opens the Debug console under the editor.
  useEffect(() => {
    const disconnect = connectDebugger(room.id);
    const stopWatching = useDebug.subscribe((state, before) => {
      if (state.session && !before.session) shortcuts.current.debugConsole();
    });
    return () => {
      stopWatching();
      disconnect();
    };
  }, [room.id]);
  const debugging = useDebug((s) => s.session !== null);
  // Every key (Ctrl+Enter runs, Ctrl+` a terminal, F5 debugs…) is the key registry's (editor/keybindings.ts).
  useEditorShortcuts();

  // Editor layout from the editor's own store: split, Markdown preview, comparison, Zen mode, following someone.
  const editorUi = useEditorUi(
    useShallow((state) => ({
      zen: state.zen,
      filePreview: state.filePreview,
      following: state.following,
      splitFileId: state.splitFileId,
      splitBelowId: state.splitBelowId,
      splitBelowRightId: state.splitBelowRightId,
      diff: state.diff,
      repoDiff: state.repoDiff,
      gitDiff: state.gitDiff,
      historyDiff: state.historyDiff,
      pullRequest: state.pullRequest,
      setFilePreview: state.setFilePreview,
      setSplit: state.setSplit,
      setDiff: state.setDiff,
      setRepoDiff: state.setRepoDiff,
      setGitDiff: state.setGitDiff,
      setHistoryDiff: state.setHistoryDiff,
      setPullRequest: state.setPullRequest,
      follow: state.follow,
    })),
  );
  const { zen, filePreview, following } = editorUi;
  // The editor grid: up to three more editors, right, below and below right.
  const splitFile = editorUi.splitFileId ? (files.get(editorUi.splitFileId) ?? null) : null;
  const splitBelow = editorUi.splitBelowId ? (files.get(editorUi.splitBelowId) ?? null) : null;
  const splitBelowRight = editorUi.splitBelowRightId ? (files.get(editorUi.splitBelowRightId) ?? null) : null;
  const anySplit = Boolean(splitFile || splitBelow || splitBelowRight);
  // Markdown, CSV and SVG files have a preview (beside the code, or on its own).
  const previewKind = activeFile && !activeFile.blob ? previewKindOf(activeFile.name) : null;
  const isNotebook = activeFile && !activeFile.blob ? isNotebookName(activeFile.name) : false;
  const breadcrumbs = useEditorSettings((state) => state.breadcrumbs);
  const diffLeft = editorUi.diff ? files.get(editorUi.diff.leftId) : undefined;
  const diffRight = editorUi.diff ? files.get(editorUi.diff.rightId) : undefined;
  const diffFiles = diffLeft && diffRight ? ([diffLeft, diffRight] as const) : null;
  // Leaving the room leaves its editor layout behind.
  useEffect(() => () => useEditorUi.getState().reset(), [room.id]);

  // Following someone: their file opens for you as they move between files (and present.ts keeps their scroll).
  const followed = following ? peers.find((peer) => peer.user.id === following) : undefined;
  const present = usePresentMode();
  const presenting = useEditorUi((state) => state.presenting);
  useEffect(() => {
    const id = followed?.activeFileId;
    if (id && id !== tabs.active && files.has(id)) open(room.id, id);
  }, [followed?.activeFileId, tabs.active, files, open, room.id]);

  // The room's commands, for the command palette (Ctrl+Shift+P).
  const roomCommands: PaletteCommand[] = [
    { id: "run", label: "Run the open file", run: runActive },
    { id: "terminal", label: "Open a terminal", run: openTerminal },
    {
      id: "files",
      label: showFiles ? "Hide the file list" : "Show the file list",
      run: () => setSidebar(showFiles ? null : "files"),
    },
    {
      id: "search",
      label: "Search in files",
      run: () => openSearch({ seed: true }),
    },
    { id: "problems", label: "Show problems", run: () => showPanel("problems") },
    ...(can("terminal.open")
      ? [
          { id: "task", label: "Run task…", run: pickTask },
          { id: "build-task", label: "Run build task", run: runBuildTask },
        ]
      : []),
    {
      id: "outline",
      label: sidebar === "outline" ? "Hide the outline" : "Show the outline",
      run: () => setSidebar(sidebar === "outline" ? null : "outline"),
    },
    {
      id: "present",
      label: presenting ? "Stop presenting" : "Present to the room",
      run: () => useEditorUi.getState().setPresenting(!presenting),
    },
    {
      id: "comments",
      label: sidebar === "comments" ? "Hide comments" : "Show comments",
      run: () => setSidebar(sidebar === "comments" ? null : "comments"),
    },
    ...(can("room.chat")
      ? [
          {
            id: "comment-add",
            label: "Add a comment on the selection",
            run: () => {
              if (!startCommentAt(getActiveEditor())) return void toast.error("Open a file first: a comment goes on its code.");
            },
          },
        ]
      : []),
    {
      id: "history",
      label: sidebar === "history" ? "Hide history" : "Show history",
      run: () => setSidebar(sidebar === "history" ? null : "history"),
    },
    ...(can("files.edit")
      ? [
          {
            id: "checkpoint",
            label: "Save a checkpoint of the files",
            run: () =>
              void requestCheckpoint(provider, "manual").then(
                () => toast.success("Saved a checkpoint of the files. History has it."),
                (error: unknown) => toast.error(error instanceof Error ? error.message : "Couldn't save the checkpoint."),
              ),
          },
        ]
      : []),
    {
      id: "source-control",
      label: repo === null ? "Publish the room to GitHub" : "Show source control",
      run: openSourceControl,
    },
    ...(activeFile
      ? [{ id: "gist", label: "Share the file as a GitHub gist…", run: () => setGistOpen(true) }]
      : []),
    {
      id: "breadcrumbs",
      label: breadcrumbs ? "Hide breadcrumbs" : "Show breadcrumbs",
      run: () => useEditorSettings.getState().update({ breadcrumbs: !breadcrumbs }),
    },
    ...(can("files.edit")
      ? [
          {
            id: "replace",
            label: "Replace in files",
            run: () => openSearch({ seed: true, replace: true }),
          },
        ]
      : []),
    ...(room.kind === "interview"
      ? []
      : [
          { id: "layout", label: researching ? "Switch to the code layout" : "Switch to the research layout", run: () => setLayout(researching ? "code" : "research") },
          { id: "paper-pdf", label: "Show the paper's PDF", run: () => openPane("paper") },
        ]),
    { id: "browser", label: "Open the browser (a dev server's page, with its console and network)", run: () => openPane("browser") },
    { id: "chat", label: "Open chat", run: () => setRight("chat") },
    { id: "people", label: "See who's here", run: () => setRight("people") },
    ...sideTools.map((tool) => ({
      id: `side-${tool.id}`,
      label: `Open ${tool.label}`,
      run: () => setRight(tool.id),
    })),
    ...mainTools.map((tool) => ({
      id: `app-${tool.id}`,
      label: `Open ${tool.label}`,
      run: () => setMainToolId(tool.id),
    })),
  ];
  const threadsFor = (id: string) => peers.filter((p) => p.activeFileId === id).map((p) => p.user.slot);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <CallDock />
      <TitleBar
        actions={<RunButton file={activeFile} onRun={runActive} onPreview={openPreview} />}
        side={{
          panel: right,
          toggle: toggleRight,
          items: [
            { id: "chat", label: "Chat", icon: MessageSquare, badge: right === "chat" ? 0 : unread },
            // The rest of the panels are tabs once it's open, and under Apps.
            ...sideTools.filter((tool) => tool.id === "ai" || tool.id === "interview").map((tool) => ({ id: tool.id, label: tool.label, icon: tool.icon })),
          ],
        }}
      />
      {room.kind === "interview" && <InterviewBanner onOpen={() => setRight("interview")} />}
      <div className="flex min-h-0 flex-1">
        {/* Activity bar: your code first, then the apps you pinned and Apps for the rest, terminals at the foot. Chat, People and AI open from the title bar. */}
        {!zen && (
          <nav
            aria-label="Panels"
            // With every app, it's taller than a phone: it scrolls rather than squashing its buttons below a finger's size.
            className="flex min-h-0 w-activitybar shrink-0 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto border-r bg-chrome py-2 [scrollbar-width:none]"
          >
            <ActivityButton
              label="Files"
              active={showFiles}
              onClick={() => setSidebar(showFiles ? null : "files")}
            >
              <FileCode2 className="size-[18px]" />
            </ActivityButton>
            <ActivityButton
              label="Search"
              active={sidebar === "search"}
              onClick={() => (sidebar === "search" ? setSidebar(null) : openSearch())}
            >
              <Search className="size-[18px]" />
            </ActivityButton>
            <ActivityButton
              label="Outline"
              active={sidebar === "outline"}
              onClick={() => setSidebar(sidebar === "outline" ? null : "outline")}
            >
              <ListTree className="size-[18px]" />
            </ActivityButton>
            <ActivityButton
              label="Source control"
              active={sidebar === "scm"}
              onClick={() => setSidebar(sidebar === "scm" ? null : "scm")}
            >
              <GitBranch className="size-[18px]" />
            </ActivityButton>
            <ActivityButton
              label="History"
              active={sidebar === "history"}
              onClick={() => setSidebar(sidebar === "history" ? null : "history")}
            >
              <History className="size-[18px]" />
            </ActivityButton>
            <ActivityButton
              label="Comments"
              active={sidebar === "comments"}
              onClick={() => setSidebar(sidebar === "comments" ? null : "comments")}
            >
              <MessagesSquare className="size-[18px]" />
              {sidebar !== "comments" && <OpenCommentsCount />}
            </ActivityButton>
            {!researching && (
              <ActivityButton
                label="Run and debug"
                active={sidebar === "debug"}
                onClick={() => setSidebar(sidebar === "debug" ? null : "debug")}
              >
                <Bug className="size-[18px]" />
                {debugging && sidebar !== "debug" && (
                  <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-brand" />
                )}
              </ActivityButton>
            )}
            <span aria-hidden className="my-1 h-px w-6 shrink-0 bg-border" />
            <div role="group" aria-label="Your apps" className="flex flex-col items-center gap-1">
              {barApps.map((tool) => {
                const active = mainToolId === tool.id;
                return (
                  <ActivityButton
                    key={tool.id}
                    label={tool.label}
                    active={active}
                    onClick={() => setMainToolId(active ? null : tool.id)}
                  >
                    <tool.icon className="size-[18px]" />
                  </ActivityButton>
                );
              })}
            </div>
            <AppsLauncher
              apps={shownApps}
              sides={sideTools}
              activeId={mainToolId}
              pinned={pinnedApps}
              canPin={!researching}
              onOpen={setMainToolId}
              onOpenSide={(id) => setRight(id)}
              onTogglePin={togglePin}
            />
            <div className="mt-auto">
              <ActivityButton
                label={panelOpen ? "Hide output and terminals" : "Output and terminals"}
                active={panelOpen}
                onClick={() => (panelOpen ? panel.current?.collapse() : openTerminal())}
              >
                <SquareTerminal className="size-[18px]" />
                {run.running && !panelOpen && (
                  <span className="absolute top-1.5 right-1.5 size-2 animate-pulse rounded-full bg-brand" />
                )}
              </ActivityButton>
            </div>
          </nav>
        )}

        <ResizablePanelGroup orientation="horizontal" className="min-w-0 flex-1">
          {sidebar && !zen && (
            <>
              <ResizablePanel id="explorer" defaultSize={248} minSize={180} maxSize={480}>
                {!synced ? (
                  <PanelSkeleton />
                ) : sidebar === "search" ? (
                  <SearchView onOpen={openFile} />
                ) : sidebar === "outline" ? (
                  <OutlineView />
                ) : sidebar === "scm" ? (
                  <SourceControlView onOpen={openFile} />
                ) : sidebar === "history" ? (
                  <HistoryView />
                ) : sidebar === "comments" ? (
                  <CommentsView />
                ) : sidebar === "debug" ? (
                  <DebugView activeFile={activeFile} />
                ) : (
                  <Explorer activeFileId={activeFile?.id ?? null} onOpen={openFile} />
                )}
              </ResizablePanel>
              <ResizableHandle />
            </>
          )}
          <ResizablePanel id="editor" minSize={320}>
            <ResizablePanelGroup orientation="vertical">
              <ResizablePanel id="code" minSize={120}>
                <ResizablePanelGroup orientation="horizontal">
                  <ResizablePanel id="source" minSize={240}>
                    {mainTool ? (
                      <div className="h-full min-h-0 bg-background">
                        <ToolHost
                          tool={mainTool}
                          activeFile={activeFile}
                          openFile={openFileById}
                          close={() => setMainToolId(null)}
                        />
                      </div>
                    ) : (
                      <div className="flex h-full min-h-0 flex-col">
                        <TabBar
                          tabs={openTabs}
                          activeId={activeFile?.id ?? null}
                          threadsFor={threadsFor}
                          onSelect={(id) => open(room.id, id)}
                          onClose={(id) => close(room.id, id)}
                          actions={
                            <>
                              {previewKind && (
                                <Button
                                  size="xs"
                                  variant={filePreview !== "off" ? "secondary" : "ghost"}
                                  aria-pressed={filePreview !== "off"}
                                  title={`${PREVIEW_LABEL[previewKind]} (Ctrl+K V beside, Ctrl+Shift+V on its own)`}
                                  onClick={() =>
                                    editorUi.setFilePreview(filePreview === "off" ? "side" : "off")
                                  }
                                >
                                  {previewKind === "table" ? (
                                    <Table2 />
                                  ) : previewKind === "image" ? (
                                    <ImageIcon />
                                  ) : (
                                    <BookOpen />
                                  )}{" "}
                                  {PREVIEW_LABEL[previewKind]}
                                </Button>
                              )}
                              {activeFile && isPaperName(activeFile.name) && room.kind !== "interview" && (
                                <Button
                                  size="xs"
                                  variant={previewOpen && paneShows === "paper" ? "secondary" : "ghost"}
                                  aria-pressed={previewOpen && paneShows === "paper"}
                                  onClick={() => togglePane("paper")}
                                >
                                  <FileText /> PDF
                                </Button>
                              )}
                              {hasHtml && (
                                <Button
                                  size="xs"
                                  variant={previewOpen && paneShows === "web" ? "secondary" : "ghost"}
                                  aria-pressed={previewOpen && paneShows === "web"}
                                  onClick={togglePreview}
                                >
                                  <Globe2 /> Preview
                                </Button>
                              )}
                              {room.kind !== "interview" && (
                                <Button
                                  size="xs"
                                  variant={previewOpen && paneShows === "browser" ? "secondary" : "ghost"}
                                  aria-pressed={previewOpen && paneShows === "browser"}
                                  title="A dev server's page, with its console and network, and click to code"
                                  onClick={() => togglePane("browser")}
                                >
                                  <Monitor /> Browser
                                </Button>
                              )}
                              {activeFile && (
                                <Button
                                  size="icon-xs"
                                  variant={splitFile ? "secondary" : "ghost"}
                                  aria-label={splitFile ? "Close the split editor" : "Split editor"}
                                  aria-pressed={Boolean(splitFile)}
                                  title="Split editor (Ctrl+\)"
                                  onClick={() => toggleSplit(activeFile.id)}
                                >
                                  <Columns2 />
                                </Button>
                              )}
                              {activeFile && (
                                <Button
                                  size="icon-xs"
                                  variant="ghost"
                                  aria-label="Split down"
                                  title="Split editor down: below this one, then below the right one"
                                  onClick={() => splitDown(activeFile.id)}
                                >
                                  <Rows2 />
                                </Button>
                              )}
                              {anySplit && (
                                <Button
                                  size="icon-xs"
                                  variant="ghost"
                                  aria-label="Close all split editors"
                                  title="Back to one editor"
                                  onClick={closeSplits}
                                >
                                  <SquareX />
                                </Button>
                              )}
                            </>
                          }
                        />
                        <PresentBanner
                          presenter={present.presenter}
                          followers={present.followers}
                          followed={followed}
                          presentationKey={present.presentationKey}
                        />
                        <div className="min-h-0 flex-1">
                          {editorUi.pullRequest ? (
                            <PullRequestView
                              number={editorUi.pullRequest}
                              onClose={() => editorUi.setPullRequest(null)}
                            />
                          ) : editorUi.repoDiff ? (
                            <RepoDiffView
                              path={editorUi.repoDiff}
                              onClose={() => editorUi.setRepoDiff(null)}
                            />
                          ) : editorUi.gitDiff ? (
                            <GitDiffView path={editorUi.gitDiff} onClose={() => editorUi.setGitDiff(null)} />
                          ) : editorUi.historyDiff ? (
                            <HistoryDiffView
                              checkpointId={editorUi.historyDiff.checkpointId}
                              path={editorUi.historyDiff.path}
                              onClose={() => editorUi.setHistoryDiff(null)}
                            />
                          ) : diffFiles ? (
                            <DiffView
                              left={diffFiles[0]}
                              right={diffFiles[1]}
                              onClose={() => editorUi.setDiff(null)}
                            />
                          ) : !activeFile ? (
                            <EmptyEditor synced={synced} />
                          ) : previewKind && filePreview === "full" ? (
                            <FilePreview
                              file={activeFile}
                              kind={previewKind}
                              mode="full"
                              onMode={editorUi.setFilePreview}
                            />
                          ) : (
                            <EditorGrid
                              main={
                                isNotebook ? (
                                  <NotebookView file={activeFile} />
                                ) : (
                                  <CodeEditor file={activeFile} role="primary" />
                                )
                              }
                              preview={
                                previewKind && filePreview === "side" ? (
                                  <FilePreview
                                    file={activeFile}
                                    kind={previewKind}
                                    mode="side"
                                    onMode={editorUi.setFilePreview}
                                  />
                                ) : null
                              }
                              right={splitFile}
                              below={splitBelow}
                              belowRight={splitBelowRight}
                            />
                          )}
                        </div>
                      </div>
                    )}
                  </ResizablePanel>
                  <ResizableHandle />
                  <ResizablePanel
                    id="preview"
                    panelRef={previewPanel}
                    collapsible
                    collapsedSize={0}
                    defaultSize={0}
                    minSize={260}
                    onResize={(size) => setPreviewOpen(size.inPixels > 0)}
                  >
                    {previewOpen &&
                      (paneShows === "paper" ? (
                        <PaperPane activeFile={activeFile} onClose={() => previewPanel.current?.collapse()} />
                      ) : paneShows === "browser" ? (
                        <BrowserPane
                          onClose={() => previewPanel.current?.collapse()}
                          onOpenCode={(place) => {
                            setMainToolId(null);
                            openAt.current(place.path, { startLine: place.line, startColumn: place.column, endLine: place.line, endColumn: place.column });
                          }}
                        />
                      ) : (
                        <WebPreview
                          preferred={activeFile?.path ?? null}
                          onClose={() => previewPanel.current?.collapse()}
                        />
                      ))}
                  </ResizablePanel>
                </ResizablePanelGroup>
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel
                id="panel"
                panelRef={panel}
                collapsible
                collapsedSize={0}
                defaultSize={0}
                minSize={140}
                style={panelOpen ? undefined : { overflow: "hidden" }}
                onResize={(size) => setPanelOpen(size.inPixels > 0)}
              >
                {/* Closed, it has no height but keeps running: hidden, so focus and screen readers can't land on what can't be seen. */}
                <div className={panelOpen ? "h-full" : "invisible h-full"}>
                <BottomPanel
                  tab={panelTab}
                  file={activeFile}
                  onTab={setPanelTab}
                  terminals={terminals}
                  onAddTerminal={addTerminal}
                  onCloseTerminal={closeTerminal}
                  onClose={() => panel.current?.collapse()}
                  problems={problems}
                  task={task}
                  onCloseTask={closeTask}
                />
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>
          {right && !zen && (
            <>
              <ResizableHandle />
              <ResizablePanel id="right" defaultSize={300} minSize={240} maxSize={460}>
                <div className="flex h-full min-h-0 flex-col bg-panel">
                  <div
                    ref={sideTabs}
                    role="tablist"
                    aria-label="Side panel"
                    // With many tools the tabs scroll sideways (no bar); the chosen one scrolls into view.
                    className="flex h-9 shrink-0 items-stretch gap-4 overflow-x-auto border-b px-3 [scrollbar-width:none]"
                  >
                    {([
                      { id: "chat", label: "Chat" },
                      { id: "people", label: "People", badge: waitingToJoin },
                      ...sideTools.map((tool) => ({ id: tool.id, label: tool.label })),
                    ] as Array<{ id: string; label: string; badge?: number }>).map((tab) => (
                      <button
                        key={tab.id}
                        role="tab"
                        type="button"
                        aria-selected={right === tab.id}
                        aria-label={tab.badge ? `${tab.label}, ${tab.badge} waiting to join` : undefined}
                        onClick={() => setRight(tab.id)}
                        className={cn(
                          "relative shrink-0 text-xs font-medium whitespace-nowrap",
                          right === tab.id
                            ? "text-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {tab.label}
                        {Boolean(tab.badge) && (
                          <span className="ml-1 rounded-full bg-brand px-1 text-[9px] leading-none font-semibold text-brand-foreground tabular-nums">{tab.badge}</span>
                        )}
                        {right === tab.id && (
                          <span aria-hidden className="absolute inset-x-0 -bottom-px h-[2px] bg-brand" />
                        )}
                      </button>
                    ))}
                  </div>
                  {/* Chat stays mounted (hidden) so it keeps its socket and counts unread messages. */}
                  <div className={cn("min-h-0 flex-1", right !== "chat" && "hidden")}>
                    <ChatPanel visible={right === "chat"} onUnread={onUnread} />
                  </div>
                  {right === "people" && (
                    <div className="min-h-0 flex-1">
                      <PeoplePanel tree={tree} onOpen={openFile} />
                    </div>
                  )}
                  {sideTools.map(
                    (tool) =>
                      right === tool.id && (
                        <div key={tool.id} className="min-h-0 flex-1">
                          <ToolHost
                            tool={tool}
                            activeFile={activeFile}
                            openFile={openFileById}
                            close={() => setRight(null)}
                          />
                        </div>
                      ),
                  )}
                </div>
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>
      </div>
      {zen ? (
        <Button
          variant="outline"
          size="xs"
          className="fixed right-3 bottom-3 z-50 bg-background"
          onClick={toggleZen}
        >
          Leave Zen mode <span className="text-muted-foreground">Ctrl K Z</span>
        </Button>
      ) : (
        <StatusBar file={activeFile} problems={problems} onProblems={() => showPanel("problems")} layout={layout} onLayout={setLayout} />
      )}
      <EditorOverlays openFile={openFile} activeFile={activeFile} commands={roomCommands} />
      {taskPicker && (
        <TaskPicker
          title={taskPicker.title}
          tasks={taskPicker.tasks}
          onRun={runTask}
          onClose={() => setTaskPicker(null)}
        />
      )}
      <GistDialog file={activeFile} open={gistOpen} onOpenChange={setGistOpen} />
    </div>
  );
}

/** The right panel (Chat, People, AI), remembered per room on this device. Closed until you open it, so code gets the room. */
function useSidePanel(
  roomId: string,
): [Right | null, (next: Right | null | ((current: Right | null) => Right | null)) => void] {
  const key = `cc:side:${roomId}`;
  const [value, setValue] = useState<Right | null>(() => {
    try {
      return localStorage.getItem(key) || null;
    } catch {
      return null;
    }
  });
  const set = useCallback(
    (next: Right | null | ((current: Right | null) => Right | null)) =>
      setValue((current) => {
        const resolved = typeof next === "function" ? next(current) : next;
        try {
          if (resolved) localStorage.setItem(key, resolved);
          else localStorage.removeItem(key);
        } catch {
          // Storage can be off (private windows); the panel still works for this visit.
        }
        return resolved;
      }),
    [key],
  );
  return [value, set];
}

const SLOT_LABEL: Record<SplitSlot, string> = {
  right: "Split editor",
  below: "Editor below",
  belowRight: "Editor below right",
};
const SLOT_ROLE = { right: "split", below: "split-below", belowRight: "split-below-right" } as const;

/** One of the grid's other editors: any file, so you can read one while writing another. */
function SplitPane({ slot, file }: { slot: SplitSlot; file: TreeNode }) {
  const ui = useEditorUi.getState;
  const change = () =>
    ui().open({
      kind: "pickFile",
      title: "Show in this editor",
      exclude: null,
      onPick: (picked) => ui().setSplitSlot(slot, picked.id),
    });
  const closeLabel =
    slot === "right" ? "Close the split editor" : `Close the ${SLOT_LABEL[slot].toLowerCase()}`;
  return (
    <section aria-label={`${SLOT_LABEL[slot]}: ${file.path}`} className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b bg-chrome pr-1 pl-3 text-xs">
        <span className="truncate">{file.path}</span>
        <Button variant="ghost" size="xs" className="ml-auto" onClick={change}>
          Change file
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={closeLabel}
          onClick={() => ui().setSplitSlot(slot, null)}
        >
          <X />
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <CodeEditor file={file} role={SLOT_ROLE[slot]} />
      </div>
    </section>
  );
}

/**
 * The editors in VS Code's grid: the main one (top left), the preview or a split on its
 * right, one below it, and one below the right one. Columns and rows resize.
 */
function EditorGrid({
  main,
  preview,
  right,
  below,
  belowRight,
}: {
  main: ReactNode;
  preview: ReactNode;
  right: TreeNode | null;
  below: TreeNode | null;
  belowRight: TreeNode | null;
}) {
  const stack = (id: string, top: ReactNode, bottom: ReactNode) => (
    <ResizablePanelGroup orientation="vertical">
      <ResizablePanel id={`${id}-top`} minSize={100}>
        {top}
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel id={`${id}-bottom`} minSize={100}>
        {bottom}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
  const left = below ? stack("grid-left", main, <SplitPane slot="below" file={below} />) : main;
  const rightTop = preview ?? (right ? <SplitPane slot="right" file={right} /> : null);
  const rightBottom = belowRight ? <SplitPane slot="belowRight" file={belowRight} /> : null;
  const rightColumn =
    rightTop && rightBottom ? stack("grid-right", rightTop, rightBottom) : (rightTop ?? rightBottom);
  if (!rightColumn) return <>{left}</>;
  return (
    <ResizablePanelGroup orientation="horizontal">
      <ResizablePanel id="grid-left" minSize={200}>
        {left}
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel id="grid-right" minSize={200}>
        {rightColumn}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

function PanelSkeleton() {
  return (
    <div className="grid gap-2 bg-panel p-3">
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-4" style={{ width: `${60 + ((i * 17) % 35)}%` }} />
      ))}
    </div>
  );
}

function EmptyEditor({ synced }: { synced: boolean }) {
  return (
    <div className="flex h-full items-center justify-center p-8 text-center">
      {synced ? (
        <div className="max-w-xs">
          <p className="font-medium">No file open</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Pick a file in the explorer, or create one with the + button above the file list.
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Opening the room…</p>
      )}
    </div>
  );
}

function ActivityButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "relative flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground",
        active && "text-foreground",
      )}
    >
      {active && <span aria-hidden className="absolute inset-y-2 -left-2 w-thread rounded-full bg-brand" />}
      {children}
    </button>
  );
}
