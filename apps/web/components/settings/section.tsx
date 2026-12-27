/** A part of a settings page: its title, what it's about, and what's in it. And what to say when saving it didn't work. */
import { useId, type ReactNode } from "react";

import { ApiError } from "@/lib/api";

export const detail = (error: unknown) => (error instanceof ApiError ? (error.errors?.[0]?.message ?? error.detail) : "Couldn't reach the server. Try again.");
export const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

export function Section({ title, about, children }: { title: string; about: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid gap-3">
      <div className="grid gap-1">
        <h2 id={id} className="font-medium">{title}</h2>
        <p className="text-sm text-muted-foreground">{about}</p>
      </div>
      {children}
    </section>
  );
}
