/** Safe instance-administration filters and DTOs expose operational metadata without credentials or room contents. */
import { z } from "zod";

export const AdminPageQuery = z.strictObject({
  search: z.string().trim().max(200).default(""),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type AdminPageQuery = z.output<typeof AdminPageQuery>;
export const AdminBanInput = z.strictObject({ reason: z.string().trim().min(1).max(1000), expiresAt: z.iso.datetime({ offset: true }).nullable().optional() });
export type AdminBanInput = z.infer<typeof AdminBanInput>;
export const AdminRoleInput = z.strictObject({ role: z.enum(["admin", "user"]) });
export type AdminRoleInput = z.infer<typeof AdminRoleInput>;
export type AdminAccess = { userId: string; role: "admin" };
export type AdminUser = {
  id: string; name: string; email: string; image: string | null; createdAt: string;
  emailVerified: boolean; twoFactorEnabled: boolean; role: "admin" | "user";
  banned: boolean; banReason: string | null; banExpires: string | null;
  organizations: Array<{ id: string; name: string; role: string }>;
};
export type AdminRoom = {
  id: string; name: string; kind: "workspace" | "interview"; visibility: "private" | "public";
  organization: { id: string; name: string }; owners: Array<{ id: string; name: string }>;
  members: number; lastActiveAt: string; sandbox: "running" | "stopped" | "unknown";
};
export type AdminUsersPage = { items: AdminUser[]; total: number; page: number; pageSize: number };
export type AdminRoomsPage = { items: AdminRoom[]; total: number; page: number; pageSize: number };
export type AdminHealth = { checkedAt: string; checks: Array<{ id: string; label: string; status: "up" | "down" | "unknown"; checkedAt: string; detail: string | null; value: number | null }> };

/** The kinds of thing in the server's own log: what its admins did, what happened to accounts, and people's own agents. */
export const ADMIN_LOG_KINDS = ["admins", "accounts", "agents"] as const;
export type AdminLogKind = (typeof ADMIN_LOG_KINDS)[number];
const LogFilters = z.strictObject({
  kind: z.enum(ADMIN_LOG_KINDS).optional(),
  action: z.string().trim().min(1).max(64).optional(),
  /** Part of the name or address of whoever did it, or whom it's about. */
  person: z.string().trim().max(200).default(""),
  /** One network address, or the start of many when it ends in a dot or a colon. */
  address: z.string().trim().max(64).regex(/^[0-9a-fA-F.:]*$/, "An address has only digits, letters a to f, dots and colons.").default(""),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});
const inOrder = (query: { from?: string; to?: string }) => !query.from || !query.to || Date.parse(query.from) <= Date.parse(query.to);
const OUT_OF_ORDER = { path: ["to"], message: "To must be at or after From." };
export const AdminLogQuery = LogFilters.extend({
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).refine(inOrder, OUT_OF_ORDER);
export type AdminLogQuery = z.output<typeof AdminLogQuery>;
/** The log as a file: the same filters, and all of what they find. */
export const AdminLogExportQuery = LogFilters.refine(inOrder, OUT_OF_ORDER);
export type AdminLogExportQuery = z.output<typeof AdminLogExportQuery>;
/** `about`: whose account it happened to. Null when there's nobody (left) to name; `targetId` still says which it was. */
export type AdminLogItem = {
  id: string; at: string; action: string;
  actor: { id: string; name: string; email: string } | null;
  about: { id: string; name: string; email: string } | null;
  targetType: string | null; targetId: string | null;
  data: Record<string, unknown> | null; ip: string | null; userAgent: string | null;
};
export type AdminLogPage = { items: AdminLogItem[]; next: string | null };
export type AdminLogActions = { actions: string[] };

/** From which addresses accounts were locked, over the last day, week or month. */
export const ADMIN_LOCK_DAYS = [1, 7, 30] as const;
export const AdminLocksQuery = z.strictObject({ days: z.coerce.number().pipe(z.union([z.literal(1), z.literal(7), z.literal(30)])).default(1) });
export type AdminLocksQuery = z.output<typeof AdminLocksQuery>;
/** `accounts` counts each account once, however often it was locked. `total`: all addresses, though only the first ones are listed. */
export type AdminLocks = { days: number; total: number; items: Array<{ ip: string | null; accounts: number; locks: number; latest: string }> };
