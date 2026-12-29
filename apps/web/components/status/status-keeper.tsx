"use client";

import { AWAY_AFTER_MS, type StatusEvent, type StatusList } from "@codechatter/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { getSocket } from "@/lib/socket";

import { askAgain, keepStatus, STATUSES, timePassed, useStatuses } from "./use-status";

/** The longest a browser's timer can wait; one asked to wait longer goes off at once. */
const LONGEST_TIMER = 2 ** 31 - 1;
/** Many people's quiet ends at the same minute, on every page at once: they don't all ask for the next one together. */
const ASK_WITHIN_MS = 30_000;
/** A computer whose clock is ahead of the server's is told the same again: it doesn't keep asking. */
const ASK_AGAIN_MS = 5 * 60_000;
const USED = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;

/**
 * Keeps everyone's status true while a page is open: takes changes as they come, ends a status
 * when its time passes, and says when this tab hasn't been used for a while. The server puts
 * someone's tabs and devices together, so they're away only when none of them is in use.
 */
export function StatusKeeper() {
  const client = useQueryClient();
  const statuses = useStatuses();
  const askedAfter = useRef("");

  useEffect(() => {
    const socket = getSocket();
    const changed = ({ userId, status }: StatusEvent) => void keepStatus(client, userId, status);
    // Whatever changed while the connection was away wasn't heard.
    const again = () => void askAgain(client);
    socket.on("status:changed", changed);
    socket.on("connect", again);
    return () => {
      socket.off("status:changed", changed);
      socket.off("connect", again);
    };
  }, [client]);

  // Someone's quiet time to begin or end. The server says only when the next one is, so there's a new one to ask for once it's over.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let asking: ReturnType<typeof setTimeout> | undefined;
    const quiet = Object.values(statuses ?? {}).flatMap((status) => (status.quiet ? [status.quiet] : []));
    const wait = (since: number) => {
      const now = Date.now();
      const moments = quiet.flatMap(({ from, until }) => [Date.parse(from), Date.parse(until)]);
      if (moments.some((at) => at > since && at <= now)) timePassed();
      const over = quiet.flatMap(({ until }) => (Date.parse(until) <= now ? [until] : [])).sort().join();
      if (over) {
        asking ??= setTimeout(() => {
          askedAfter.current = over;
          void askAgain(client);
        }, askedAfter.current === over ? ASK_AGAIN_MS : Math.random() * ASK_WITHIN_MS);
      }
      const next = Math.min(...moments.filter((at) => at > now));
      if (Number.isFinite(next)) timer = setTimeout(wait, Math.min(next - now, LONGEST_TIMER), now);
    };
    wait(Date.now());
    return () => {
      clearTimeout(timer);
      clearTimeout(asking);
    };
  }, [client, statuses]);

  // The next status to end. A computer that slept past it finds out here as it wakes.
  useEffect(() => {
    const ends = Object.values(statuses ?? {}).flatMap((status) => (status.until ? [Date.parse(status.until)] : []));
    if (ends.length === 0) return;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      const left = Math.min(...ends) - Date.now();
      if (left > 0) {
        timer = setTimeout(wait, Math.min(left, LONGEST_TIMER));
        return;
      }
      client.setQueryData<StatusList>(STATUSES, (list) =>
        list && Object.fromEntries(Object.entries(list).map(([id, status]) =>
          [id, status.until && Date.parse(status.until) <= Date.now() ? { ...status, kind: "available", message: "", until: null } : status])));
    };
    wait();
    return () => clearTimeout(timer);
  }, [client, statuses]);

  useEffect(() => {
    const socket = getSocket();
    let idle = false;
    let last = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    // Not kept for later when the connection is away: `connected` says it again with what's true then.
    const say = (now: boolean) => {
      idle = now;
      socket.volatile.emit("status:idle", now);
    };
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => say(true), AWAY_AFTER_MS);
    };
    const used = () => {
      // Moving the pointer is hundreds of these a second; one every few seconds is enough.
      if (!idle && Date.now() - last < 5000) return;
      last = Date.now();
      wait();
      if (idle) say(false);
    };
    const connected = () => {
      if (idle) say(true);
    };
    wait();
    for (const name of USED) window.addEventListener(name, used, { capture: true, passive: true });
    socket.on("connect", connected);
    return () => {
      clearTimeout(timer);
      for (const name of USED) window.removeEventListener(name, used, { capture: true });
      socket.off("connect", connected);
      if (idle) say(false);
    };
  }, []);

  return null;
}
