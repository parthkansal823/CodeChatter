/** Prints something made for paper in place of the app, with the browser's own print, which also saves it as a PDF. */
"use client";

import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

import { OnPaper } from "./on-paper";

import "./paper.css";

/** Something that still hasn't come after this long, such as a picture on a slow connection, is left as it is. */
const LONGEST_WAIT_MS = 10_000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until diagrams and formulas are drawn (until then they have `data-pending`), and the pictures and fonts are here. */
async function everythingDrawn(sheet: Element) {
  const until = Date.now() + LONGEST_WAIT_MS;
  const waiting = () => sheet.querySelector("[data-pending]") !== null || [...sheet.querySelectorAll("img")].some((image) => !image.complete);
  do await pause(50);
  while (waiting() && Date.now() < until);
  await document.fonts.ready;
}

function Paper({ name, children, onDone }: { name: string; children: ReactNode; onDone: () => void }) {
  const [sheet, setSheet] = useState<HTMLDivElement | null>(null);
  const done = useEffectEvent(onDone);

  useEffect(() => {
    if (!sheet) return;
    let here = true;
    const titleBefore = document.title;
    const finished = () => done();
    const wait = toast.loading("Getting it ready to print…");
    void everythingDrawn(sheet).then(() => {
      toast.dismiss(wait);
      if (!here) return;
      // What the browser suggests calling the PDF.
      document.title = name;
      window.addEventListener("afterprint", finished, { once: true });
      window.print();
    });
    return () => {
      here = false;
      toast.dismiss(wait);
      window.removeEventListener("afterprint", finished);
      if (document.title === name) document.title = titleBefore;
    };
  }, [sheet, name]);

  return createPortal(
    <div ref={setSheet} className="cc-paper" aria-hidden inert>
      {sheet && <OnPaper value={sheet}>{children}</OnPaper>}
    </div>,
    document.body,
  );
}

/** `print` takes the file's name and what goes on the paper. `paper` has to be rendered somewhere: what's printed gets its contexts from there. */
export function usePrint(): { print: (name: string, content: ReactNode) => void; paper: ReactNode } {
  const [job, setJob] = useState<{ id: number; name: string; content: ReactNode } | null>(null);
  return {
    print: (name, content) => {
      if (typeof window.print !== "function") toast.error("This browser can't print. Try another one, or download it instead.");
      else setJob((before) => ({ id: (before?.id ?? 0) + 1, name, content }));
    },
    paper: job && <Paper key={job.id} name={job.name} onDone={() => setJob(null)}>{job.content}</Paper>,
  };
}
