"use client";

import { WHEN_BROKE_LIMITS, type WhenBrokeFile } from "@codechatter/contracts";
import { History } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";

import { useRoom } from "@/components/room/room-context";
import { Button } from "@/components/ui/button";

const WhenBrokeDialog = dynamic(() => import("./when-broke-dialog").then((module) => module.WhenBrokeDialog));

/**
 * "When did it break?" beside what has just failed: a file that was run, or one of its tests. The search starts at once.
 * Without a file there's no button, but a search goes on: everyone shares Run, and the next one may be somebody else's.
 */
export function WhenBrokeButton({ file, about, className }: { file: WhenBrokeFile | null; /** Which of several it's for, for screen readers. */ about?: string; className?: string }) {
  const { can, room } = useRoom();
  // What's being looked for, as it was when it was asked: someone may run another file, or change the test, meanwhile.
  const [looking, setLooking] = useState<WhenBrokeFile | null>(null);
  const tooLong = file?.test && Math.max(file.test.input.length, file.test.expected.length) > WHEN_BROKE_LIMITS.testChars;
  // A candidate's history has the interviewer's edits too.
  if (!can("code.run") || room.role === "candidate") return null;
  return (
    <>
      {file && !tooLong && (
        <Button size="xs" variant="outline" className={className} aria-label={about && `When did it break? ${about}`} title="Find the edit after which it stopped working" onClick={() => setLooking(file)}>
          <History aria-hidden /> When did it break?
        </Button>
      )}
      {looking && <WhenBrokeDialog file={looking} onClose={() => setLooking(null)} />}
    </>
  );
}
