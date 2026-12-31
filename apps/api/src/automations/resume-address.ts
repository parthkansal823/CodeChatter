/**
 * Where a run that waits for a call is carried on from. Its token is the run's own, checked in the room's sandbox, which has to be running for that; so the
 * address also carries the room's mark, which the API checks first. Without it, anyone who knows a room's code could keep waking it with addresses they make up.
 */
import { RoomCode } from "@codechatter/contracts";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const markOf = (secret: string, roomId: string) => createHmac("sha256", secret).update(`automation-resume:${roomId}`).digest("base64url").slice(0, 22);

/** What a run is given; it adds its own id and token. */
export const resumeBase = (env: { APP_URL: string; SERVICE_SECRET: string }, roomId: string) => `${env.APP_URL.replace(/\/$/, "")}/api/hooks/automations/resume/${roomId}.${markOf(env.SERVICE_SECRET, roomId)}`;

/** The room in an address, and its mark. Addresses made before there were marks have none. */
export const ResumeRoom = z
  .string()
  .regex(/^[^.]+(\.[A-Za-z0-9_-]{22})?$/, "Nothing is waiting at this address.")
  .transform((text) => {
    const [room, mark] = text.split(".");
    return { room, mark: mark ?? null };
  })
  .pipe(z.object({ room: RoomCode, mark: z.string().nullable() }));
export type ResumeRoom = z.output<typeof ResumeRoom>;

export const rightMark = (secret: string, { room, mark }: ResumeRoom): boolean => mark !== null && timingSafeEqual(Buffer.from(mark), Buffer.from(markOf(secret, room)));
