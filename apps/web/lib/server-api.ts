import "server-only";

import { cookies } from "next/headers";

import { API_BUSY, API_UNREACHABLE } from "@/lib/page-error";

const API = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

/**
 * fetch, but no answer at all, and "you've asked for too much" (429), are errors the error page knows (lib/page-error.ts):
 * production hides every other message from the browser.
 */
async function ask(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (cause) {
    throw Object.assign(new Error("The API can't be reached", { cause }), { digest: API_UNREACHABLE });
  }
  if (response.status === 429) throw Object.assign(new Error("Too many requests from this person"), { digest: API_BUSY });
  return response;
}

/**
 * Server Components reach the API directly (not through Caddy), forwarding
 * the visitor's cookies so the API sees the same session the browser has.
 * Returns null on 401 so callers can redirect to sign-in.
 */
export async function serverApi<T>(path: `/api/${string}`, init: RequestInit = {}): Promise<T | null> {
  const cookieHeader = (await cookies()).toString();
  const response = await ask(`${API}${path}`, {
    ...init,
    headers: { accept: "application/json", ...(cookieHeader && { cookie: cookieHeader }), ...init.headers },
    cache: "no-store",
  });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`API ${path} failed: ${response.status}`);
  return (await response.json()) as T;
}

/** Like serverApi, but hands back the status, and what the API said, instead of throwing on 4xx. */
export async function serverApiResult<T>(
  path: `/api/${string}`,
  init: RequestInit = {},
): Promise<{ status: number; data: T | null; problem: { detail?: string; code?: string } | null }> {
  const cookieHeader = (await cookies()).toString();
  const response = await ask(`${API}${path}`, {
    ...init,
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      ...(cookieHeader && { cookie: cookieHeader }),
      ...init.headers,
    },
    cache: "no-store",
  });
  const data = response.ok && response.status !== 204 ? ((await response.json()) as T) : null;
  const problem = response.ok ? null : ((await response.json().catch(() => null)) as { detail?: string; code?: string } | null);
  return { status: response.status, data, problem };
}

export type ServerMeta = { auth: { emailPassword: boolean; google: boolean; github: boolean } };

export async function getMeta(): Promise<ServerMeta> {
  try {
    return (await serverApi<ServerMeta>("/api/meta")) ?? { auth: { emailPassword: true, google: false, github: false } };
  } catch {
    // API unreachable: still render email sign-in; the submit will surface the error.
    return { auth: { emailPassword: true, google: false, github: false } };
  }
}
