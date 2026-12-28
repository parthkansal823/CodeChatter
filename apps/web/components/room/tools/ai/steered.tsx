/** Text the AI was given that's written to steer an AI (packages/contracts/src/steering.ts): what says so under an answer, and what a person said is fine. */
"use client";

import type { Steered } from "@codechatter/contracts";
import { TriangleAlert } from "lucide-react";
import { create } from "zustand";

import { openRoomFile } from "@/components/room/editor/editor-opener";
import { useRoom } from "@/components/room/room-context";
import { Button } from "@/components/ui/button";

import { placeOf } from "./agent-auto";
import type { ChatEntry } from "./history";

const KEEP = 100;
const storageKey = (roomId: string) => `cc-ai-steered-fine:${roomId}`;
/** The words, wherever in the file they've moved to. */
const nameOf = ({ where, quote }: Steered) => `${where}\n${quote}`;

function kept(roomId: string): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(storageKey(roomId)) ?? "[]");
    return Array.isArray(list) ? list.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

const useFine = create<{ rooms: Record<string, string[]>; add: (roomId: string, places: Steered[]) => void }>((set, get) => ({
  rooms: {},
  add: (roomId, places) => {
    const list = [...new Set([...(get().rooms[roomId] ?? kept(roomId)), ...places.map(nameOf)])].slice(-KEEP);
    set((state) => ({ rooms: { ...state.rooms, [roomId]: list } }));
    try {
      localStorage.setItem(storageKey(roomId), JSON.stringify(list));
    } catch {
      // Storage blocked: it's remembered until the page closes.
    }
  },
}));

/** Which of these the person hasn't said are fine, and how to say so. */
export function useSteered(roomId: string): { left: (places: Steered[] | undefined) => Steered[]; fine: (places: Steered[]) => void } {
  const list = useFine((state) => state.rooms[roomId]);
  const add = useFine((state) => state.add);
  const fine = list ?? kept(roomId);
  return { left: (places) => (places ?? []).filter((place) => !fine.includes(nameOf(place))), fine: (places) => add(roomId, places) };
}

/** The first one in a conversation that the person hasn't said is fine: what an answer was told to do can come back in a later one. */
export const steeredIn = (entries: ChatEntry[], left: (places: Steered[] | undefined) => Steered[]): Steered | null => entries.flatMap((entry) => left(entry.steered))[0] ?? null;

/** `asks`: the agent works by itself here, and asks from now on. */
export function SteeredNote({ steered, asks }: { steered: Steered[]; asks: boolean }) {
  const { room } = useRoom();
  const { left, fine } = useSteered(room.id);
  const places = left(steered);
  if (places.length === 0) return null;
  return (
    <div role="group" aria-label="Text that tells an AI what to do" className="mt-2 rounded-md border border-warning/40 bg-warning-soft px-2.5 py-2 text-xs">
      <p className="flex items-start gap-1.5 font-medium">
        <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning-text" />
        What the AI read here has text that tells an AI what to do
      </p>
      <ul className="mt-1 space-y-1 pl-5">
        {places.map((place) => (
          <li key={nameOf(place)} className="min-w-0 break-words">
            {place.file ? (
              <button type="button" className="min-h-6 font-mono underline underline-offset-2" onClick={() => openRoomFile(place.where, { startLine: place.line, startColumn: 1, endLine: place.line, endColumn: 1 })}>
                {placeOf(place)}
              </button>
            ) : (
              <span>In {place.where}</span>
            )}
            : <q className="text-muted-foreground">{place.quote}</q>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 pl-5 text-muted-foreground">
        It&apos;s been told not to follow it, but can&apos;t always tell. {asks ? "It asks before each step until you say this is fine." : "Check its answer before you use it."}
      </p>
      <Button size="xs" variant="outline" className="mt-1.5 ml-5" onClick={() => fine(places)}>
        This is fine
      </Button>
    </div>
  );
}
