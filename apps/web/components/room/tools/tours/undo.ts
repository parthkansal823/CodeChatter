/** Undo for a deleted tour or stop, offered for a few seconds: the button works after the tool is closed, too. */
import { toast } from "sonner";

import { holdTours } from "./connection";

const UNDO_MS = 8_000;
/** Long enough for the restored stop to reach the server when nothing else keeps the connection open. */
const SEND_MS = 2_000;

export function offerUndo(roomId: string, what: "tour" | "stop", restore: () => boolean): void {
  const held = holdTours(roomId);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    held.release();
  };
  toast(what === "tour" ? "Tour deleted." : "Stop removed.", {
    duration: UNDO_MS,
    onDismiss: close,
    onAutoClose: close,
    action: {
      label: "Undo",
      onClick: () => {
        if (!open) return;
        open = false;
        void held.canWrite().then((writable) => {
          if (!writable) toast.error(`Couldn't put the ${what} back. Check your connection and your access to this room.`);
          else if (restore()) toast.success(what === "tour" ? "Tour back." : "Stop back in its place.");
          else toast.error(what === "tour" ? "Couldn't put the tour back. The room may be full of tours, or it's back already." : "Couldn't put the stop back. Its tour may be gone or full, or it's back already.");
          setTimeout(held.release, SEND_MS);
        });
      },
    },
  });
}
