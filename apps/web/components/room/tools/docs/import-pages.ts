/** Markdown files from someone's device as pages of the room: each one's text is written to its page first, then the page appears in the list. */
import { randomId, roomDocName, type TreeNode } from "@codechatter/workspace-model";
import { createPage, titleOf, type PageRecord } from "@codechatter/workspace-model/docs/pages-model";
import { getSchema } from "@tiptap/react";
import { prosemirrorToYXmlFragment } from "@tiptap/y-tiptap";
import type * as Y from "yjs";

import { baseExtensions } from "./base-extensions";
import { withDoc } from "./headless";
import { fromMarkdown, type ImportLookup } from "./import-markdown";
import { findPicture } from "./pictures";

const MAX_BYTES = 1024 * 1024;
const MOST_FILES = 50;
export const MARKDOWN_TYPES = ".md,.markdown,.mdown,text/markdown";

type Into = { roomId: string; indexDoc: Y.Doc; files: TreeNode[]; live: PageRecord[]; userId: string; parentId: string | null };

/** The room's page or file a link in the text names. Only what's there: an import makes no empty pages. */
export function lookupIn(files: TreeNode[], live: PageRecord[]): ImportLookup {
  return {
    link: (text) => {
      const wanted = text.toLowerCase();
      const page = live.find((each) => titleOf(each).toLowerCase() === wanted);
      if (page) return { kind: "page", target: page.id, path: null, label: titleOf(page) };
      const file = files.find((each) => each.path === text);
      return file ? { kind: "file", target: file.id, path: file.path, label: file.path } : null;
    },
    picture: (src) => findPicture(files, src),
  };
}

/** The ids of the new pages, and what couldn't be read, in words. */
export async function importPages(chosen: File[], into: Into): Promise<{ pages: string[]; problems: string[] }> {
  const schema = getSchema(baseExtensions());
  const lookup = lookupIn(into.files, into.live);
  const pages: string[] = [];
  const problems = chosen.length > MOST_FILES ? [`Only the first ${MOST_FILES} files were imported.`] : [];
  for (const file of chosen.slice(0, MOST_FILES)) {
    const name = file.name.replace(/\.(md|markdown|mdown)$/i, "");
    if (file.size > MAX_BYTES) {
      problems.push(`${file.name} is over 1 MB, which is too big for a page.`);
      continue;
    }
    try {
      const { title, doc } = fromMarkdown(await file.text(), lookup);
      const content = schema.nodeFromJSON(doc);
      content.check();
      const id = randomId();
      await withDoc(roomDocName(into.roomId, "page", id), (page) => void prosemirrorToYXmlFragment(content, page.getXmlFragment("content")), { write: true });
      createPage(into.indexDoc, { id, title: title ?? name, parentId: into.parentId, createdBy: into.userId });
      pages.push(id);
    } catch {
      problems.push(`${file.name} couldn't be imported. Try again.`);
    }
  }
  return { pages, problems };
}
