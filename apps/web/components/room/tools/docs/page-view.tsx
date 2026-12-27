"use client";

import type { PageRecord } from "@codechatter/workspace-model/docs/pages-model";

import { DocumentPage } from "./document-page";

/** One open page. Databases (database/) get their own view once their UI lands; until then nothing creates them. */
export function PageView({ page }: { page: PageRecord }) {
  return <DocumentPage page={page} />;
}
