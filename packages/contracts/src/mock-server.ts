/**
 * API Studio's mock server: a room's saved example responses at an address that anyone who has it can call, so that a frontend can be started before its
 * backend (workspace-model: api-mock.ts says which one answers). Collab reads the saved requests, and the API answers for them.
 */
import { z } from "zod";

import { RoomCode } from "./rooms.js";

export const MockLink = z.object({ roomId: RoomCode, token: z.string().regex(/^[0-9a-f]{32}$/) });
export type MockLink = z.infer<typeof MockLink>;

/** What a call asks for, on its way to collab. A longer address isn't one that an example is for. */
export const MOCK_LONGEST_ADDRESS = 4_096;
export const MockCall = z.object({
  method: z.string().regex(/^[A-Z]{1,16}$/),
  path: z.string().startsWith("/").max(MOCK_LONGEST_ADDRESS),
  query: z.string().max(MOCK_LONGEST_ADDRESS),
  /** The status and the name of another of the request's examples, from the two headers below. */
  code: z.string().max(200).optional(),
  name: z.string().max(200).optional(),
});

/** A call asks for another example with these, which are Postman's own names for them. */
export const MOCK_ASKS = { code: "x-mock-response-code", name: "x-mock-response-name" } as const;

export type MockCall = z.infer<typeof MockCall>;

/** What collab finds for a call: the same as workspace-model's api-mock.ts gives, which works in the browser too. */
export type MockExample = { name: string; status: number; headers: Array<[string, string]>; body: string; base64: boolean; waitMs: number };
export type MockAnswer =
  | { kind: "example"; request: string; example: MockExample }
  | { kind: "no-example"; request: string }
  | { kind: "other-examples"; request: string; has: string[] }
  | { kind: "too-large"; request: string }
  | { kind: "wrong-method"; allow: string[] }
  | { kind: "unknown"; known: string[] };

/** What a token for collab's own route is about. */
export const mockSubject = (roomId: string) => `mock:${roomId}`;

/** What a frontend uses in place of its backend's address. */
export const mockAddress = (origin: string, { roomId, token }: MockLink) => `${origin}/api/mock/${roomId}/${token}`;
