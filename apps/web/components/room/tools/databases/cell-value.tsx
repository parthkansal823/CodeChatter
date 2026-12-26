/** One value in a grid: NULL said quietly, long text on one line until it's opened. */
import { cn } from "@/lib/utils";

export function CellValue({ value, whole = false }: { value: string | null; whole?: boolean }) {
  if (value === null) return <span className="text-muted-foreground italic">NULL</span>;
  if (value === "") return <span className="text-muted-foreground italic">empty</span>;
  return <span className={cn(whole ? "break-words whitespace-pre-wrap" : "whitespace-pre")}>{whole ? value : value.replace(/\s*\n\s*/g, " ↵ ")}</span>;
}
