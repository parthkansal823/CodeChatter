"use client";

import { ROOM_CONFIG_PATH } from "@codechatter/contracts";
import type { TreeNode } from "@codechatter/workspace-model";
import {
  Bug,
  ChevronDown,
  CircleAlert,
  FlaskConical,
  Gauge,
  ListChecks,
  Loader2,
  Plus,
  Rocket,
  Square,
  SquareTerminal,
  X,
} from "lucide-react";

import { DebugConsole } from "@/components/room/debug/debug-console";
import { useDebug } from "@/components/room/debug/debug-store";
import { DevServerPanel } from "@/components/room/dev-server-panel";
import type { Problem } from "@/components/room/editor/problems";
import { useRoomFiles } from "@/components/room/editor/room-files";
import { PortsPanel } from "@/components/room/ports-panel";
import { ProblemsPanel } from "@/components/room/problems-panel";
import { useRoom } from "@/components/room/room-context";
import { useRun } from "@/components/room/run-context";
import { RunOutput } from "@/components/room/run-output";
import { TerminalView } from "@/components/room/terminal-view";
import { TestsPanel } from "@/components/room/tests-panel";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export const MAX_TERMINALS = 4;

export type PanelTab =
  "output" | "problems" | "tests" | "ports" | "dev" | "task" | "debug" | `terminal-${number}`;

/** The task running in your Task terminal: its name, and the line typed for this run. */
export type RunningTask = { label: string; input: string; id: number };

/**
 * The panel under the editor: the room's shared Run output plus your
 * terminals. Every tab stays mounted while the panel is open, so switching
 * tabs never drops a terminal connection or loses output.
 */
export function BottomPanel({
  tab,
  onTab,
  file,
  terminals,
  onAddTerminal,
  onCloseTerminal,
  onClose,
  problems,
  task,
  onCloseTask,
}: {
  /** The last task you ran (Run task…), in its own terminal tab. */
  task: RunningTask | null;
  onCloseTask: () => void;
  tab: PanelTab;
  /** What the language servers and TypeScript report in the open files (the Problems tab). */
  problems: Problem[];
  /** The open file (the Tests tab shows its test cases). */
  file: TreeNode | null;
  onTab: (tab: PanelTab) => void;
  /** Open terminal numbers (1–4); the workspace owns them so shortcuts can add one. */
  terminals: number[];
  onAddTerminal: () => void;
  onCloseTerminal: (n: number) => void;
  onClose: () => void;
}) {
  const { can } = useRoom();
  const run = useRun();
  // The Debug console is there while the room's debugger has something to say.
  const debugging = useDebug((s) => s.session !== null);
  const debugOutput = useDebug((s) => s.output.length > 0);
  const showDebug = debugging || debugOutput || tab === "debug";
  const canTerminal = can("terminal.open");
  // The Dev server tab is there when the room says how to run its app, and for whoever may say it.
  const saysHow = useRoomFiles().some((file) => file.path === ROOM_CONFIG_PATH);
  const hasDevServer = saysHow || (canTerminal && can("files.edit"));

  return (
    <section
      aria-label="Output and terminals"
      className="flex h-full min-h-0 flex-col border-t bg-background"
    >
      <div className="flex h-8 shrink-0 items-stretch gap-1 border-b bg-chrome pr-1 pl-2 max-sm:h-11 max-sm:[&_button:not([role=tab])]:size-10">
        <div
          role="tablist"
          aria-label="Panel"
          // As the side panel's tabs do, it fades where there's more to scroll to.
          className="flex min-w-0 items-stretch gap-3 overflow-x-auto overflow-y-hidden pr-4 [mask-image:linear-gradient(to_right,black_calc(100%-1rem),transparent)] [scrollbar-width:none]"
        >
          <PanelTabButton selected={tab === "output"} onClick={() => onTab("output")}>
            Output
            {run.running && (
              <span aria-label="running" className="size-1.5 animate-pulse rounded-full bg-brand" />
            )}
          </PanelTabButton>
          <PanelTabButton selected={tab === "problems"} onClick={() => onTab("problems")}>
            <CircleAlert className="size-3.5" /> Problems
            {problems.length > 0 && (
              <span className="min-w-4 rounded-full bg-secondary px-1 text-center text-2xs text-muted-foreground tabular-nums">
                {problems.length}
              </span>
            )}
          </PanelTabButton>
          {showDebug && (
            <PanelTabButton selected={tab === "debug"} onClick={() => onTab("debug")}>
              <Bug className="size-3.5" /> Debug console
              {debugging && <span aria-label="debugging" className="size-1.5 rounded-full bg-brand" />}
            </PanelTabButton>
          )}
          <PanelTabButton selected={tab === "tests"} onClick={() => onTab("tests")}>
            <FlaskConical className="size-3.5" /> Tests
          </PanelTabButton>
          <PanelTabButton selected={tab === "ports"} onClick={() => onTab("ports")}>
            <Gauge className="size-3.5" /> Ports
          </PanelTabButton>
          {hasDevServer && (
            <PanelTabButton selected={tab === "dev"} onClick={() => onTab("dev")}>
              <Rocket className="size-3.5" /> Dev server
            </PanelTabButton>
          )}
          {task && (
            <PanelTabButton selected={tab === "task"} onClick={() => onTab("task")} onClose={onCloseTask}>
              <ListChecks className="size-3.5" /> Task: {task.label}
            </PanelTabButton>
          )}
          {terminals.map((n) => (
            <PanelTabButton
              key={n}
              selected={tab === `terminal-${n}`}
              onClick={() => onTab(`terminal-${n}`)}
              onClose={() => onCloseTerminal(n)}
            >
              <SquareTerminal className="size-3.5" /> Terminal {n}
            </PanelTabButton>
          ))}
        </div>
        {/* Beside the tabs, not among them: a tab list holds only tabs. */}
        {canTerminal && terminals.length < MAX_TERMINALS && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onAddTerminal}
                aria-label="New terminal"
                className="grid size-6 shrink-0 place-items-center self-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <Plus className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>New terminal (Ctrl+`)</TooltipContent>
          </Tooltip>
        )}

        <div className="ml-auto flex items-center gap-1">
          {tab === "output" && run.running && can("code.run") && (
            <Button size="xs" variant="ghost" onClick={() => void run.stop()}>
              <Square className="fill-current" /> Stop
            </Button>
          )}
          {run.starting && (
            <Loader2 aria-label="Starting" className="size-3.5 animate-spin text-muted-foreground" />
          )}
          <Button size="icon-xs" variant="ghost" aria-label="Hide panel" onClick={onClose}>
            <ChevronDown />
          </Button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        <div className={cn("absolute inset-0", tab !== "output" && "hidden")}>
          <RunOutput />
        </div>
        <div className={cn("absolute inset-0", tab !== "problems" && "hidden")}>
          <ProblemsPanel problems={problems} />
        </div>
        {showDebug && (
          <div className={cn("absolute inset-0", tab !== "debug" && "hidden")}>
            <DebugConsole />
          </div>
        )}
        <div className={cn("absolute inset-0", tab !== "tests" && "hidden")}>
          <TestsPanel file={file} />
        </div>
        <div className={cn("absolute inset-0", tab !== "ports" && "hidden")}>
          <PortsPanel visible={tab === "ports"} />
        </div>
        {hasDevServer && (
          <div className={cn("absolute inset-0", tab !== "dev" && "hidden")}>
            <DevServerPanel visible={tab === "dev"} />
          </div>
        )}
        {task && (
          <div className={cn("absolute inset-0", tab !== "task" && "hidden")}>
            <TerminalView shared="task" input={{ text: task.input, id: task.id }} />
          </div>
        )}
        {terminals.map((n) => (
          <div key={n} className={cn("absolute inset-0", tab !== `terminal-${n}` && "hidden")}>
            <TerminalView n={n} />
          </div>
        ))}
      </div>
    </section>
  );
}

function PanelTabButton({
  selected,
  onClick,
  onClose,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  onClose?: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="group relative flex items-center">
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        aria-keyshortcuts={onClose ? "Delete" : undefined}
        onClick={onClick}
        onKeyDown={(event) => {
          if (event.key === "Delete") onClose?.();
        }}
        className={cn(
          "flex h-full items-center gap-1.5 text-xs font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          selected ? "text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {children}
      </button>
      {onClose && (
        // For the mouse. A tab list holds only tabs, so the keyboard and screen readers close it with Delete.
        <span
          aria-hidden
          title="Close (Delete)"
          onClick={onClose}
          className="ml-1 cursor-pointer rounded-sm p-0.5 text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100"
        >
          <X className="size-3" />
        </span>
      )}
      {selected && <span aria-hidden className="absolute inset-x-0 bottom-0 h-[2px] bg-brand" />}
    </div>
  );
}
