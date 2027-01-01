/** Running a command in your Task terminal from anywhere in the room (a tool, say): the workspace, which has the terminal, sets how while a room is open. */
import type { Task } from "@/components/room/editor/tasks";

type Runner = (task: Task) => void;
let runner: Runner | null = null;

export function setTaskRunner(next: Runner | null): void {
  runner = next;
}

/** `folder`: where in the room it runs, "" for the top. What the terminal was running stops. */
export function runInTaskTerminal(label: string, command: string, folder = ""): void {
  runner?.({ label, command, cwd: folder, group: null, isDefault: false, source: "tasks.json" });
}
