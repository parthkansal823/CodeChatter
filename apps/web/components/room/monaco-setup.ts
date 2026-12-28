"use client";

import {
  registerFileSystemOverlay,
  RegisteredFileSystemProvider,
  RegisteredMemoryFile,
} from "@codingame/monaco-vscode-files-service-override";
import { ILanguageStatusService } from "@codingame/monaco-vscode-api/vscode/vs/workbench/services/languageStatus/common/languageStatusService.service";
import { emmetCSS, emmetHTML } from "emmet-monaco-es";
import * as monaco from "monaco-editor";
import "@codingame/monaco-vscode-standalone-languages";
import { typescriptDefaults } from "@codingame/monaco-vscode-standalone-typescript-language-features";
import { MonacoVscodeApiWrapper } from "monaco-languageclient/vscodeApiWrapper";
import { configureMonacoYaml } from "monaco-yaml";

import { CC_THEMES } from "@/components/room/editor/cc-themes";
import { openFromWorkbench, registerEditorOpenerOnce } from "@/components/room/editor/editor-opener";
import { registerInlineCompletions } from "@/components/room/editor/inline-completions";
import { registerLatex } from "@/components/room/editor/latex-language";
import { registerMermaid } from "@/components/room/editor/mermaid-language";
import { registerSandboxFormatters } from "@/components/room/editor/sandbox-format";
import { registerSnippets } from "@/components/room/editor/snippet-provider";

export { monaco };

/** VS Code's language status service, keeping what's added and showing none of it. */
class QuietLanguageStatus {
  declare readonly _serviceBrand: undefined;
  private readonly statuses = new Set<unknown>();
  readonly onDidChange = () => ({ dispose() {} });
  addStatus(status: unknown) {
    this.statuses.add(status);
    return { dispose: () => void this.statuses.delete(status) };
  }
  getLanguageStatus(): never[] {
    return [];
  }
}

/**
 * monaco-yaml asks for its worker the older way ({ label, moduleId, createData }); this
 * Monaco takes the worker itself, and its settings as the worker's second message (as its
 * own TypeScript worker gets them). So monaco-yaml gets a Monaco that makes it that way.
 */
function yamlMonaco(): typeof monaco {
  type Older = { createData?: unknown; host?: Record<string, (...args: unknown[]) => unknown>; keepIdleModels?: boolean };
  const createWebWorker = (options: Older) => {
    const worker = new Worker(new URL("monaco-yaml/yaml.worker", import.meta.url), { type: "module" });
    worker.postMessage("ignore");
    worker.postMessage(options.createData);
    return monaco.editor.createWebWorker({ worker, host: options.host, keepIdleModels: options.keepIdleModels });
  };
  return { ...monaco, editor: { ...monaco.editor, createWebWorker } } as unknown as typeof monaco;
}

const PIPELINE_FILES = ["workspace/pipelines/*.yaml", "workspace/pipelines/*.yml"];

/** Kept on the page, not in this module: in development a change to anything it imports runs the module again, and the services start only once. */
const kept = globalThis as typeof globalThis & { monacoReady?: Promise<void> };
let workspaceFiles: RegisteredFileSystemProvider | null = null;

/**
 * Make an open file readable at its file:///workspace URI. The VS Code
 * services behind Monaco read the resource when an editor opens it and
 * throw "Unable to resolve nonexistent file" otherwise. This is an
 * in-memory mirror only: the Yjs document stays the source of truth.
 */
export function registerWorkspaceFile(uri: monaco.Uri, content: string): { dispose(): void } {
  if (!workspaceFiles) {
    workspaceFiles = new RegisteredFileSystemProvider(false);
    registerFileSystemOverlay(1, workspaceFiles);
  }
  return workspaceFiles.registerFile(new RegisteredMemoryFile(uri, content));
}

/**
 * The VS Code services can start only once per page (ADR 0001). Workers use
 * MonacoEnvironment.getWorker with the global Worker constructor — the form
 * Turbopack bundles (spike S1b).
 */
export function ensureMonaco(): Promise<void> {
  kept.monacoReady ??= (async () => {
    (self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
      getWorker(_moduleId: string, label: string) {
        if (label === "typescript" || label === "javascript") {
          return new Worker(new URL("@codingame/monaco-vscode-standalone-typescript-language-features/worker", import.meta.url), {
            type: "module",
          });
        }
        return new Worker(new URL("monaco-editor/esm/vs/editor/editor.worker.js", import.meta.url), {
          type: "module",
        });
      },
    };
    await new MonacoVscodeApiWrapper({
      $type: "classic",
      // Language statuses (a language server's "ready", JDT LS's among them) are kept but not
      // shown: the room says how its servers are doing itself. Without this, adding one throws.
      serviceOverrides: { [ILanguageStatusService.toString()]: new QuietLanguageStatus() },
      // Another file's definition (the language client) opens as the room's own tab.
      viewsConfig: { $type: "EditorService", openEditorFunc: openFromWorkbench },
      monacoWorkerFactory: () => {},
    }).start();

    typescriptDefaults.setCompilerOptions({
      target: 99,
      module: 99,
      moduleResolution: 2, // NodeJs: the only non-classic mode this Monaco build types
      jsx: 4,
      strict: true,
      allowJs: true,
      allowNonTsExtensions: true,
    });
    defineThemes();
    // YAML: completions, hover and checks, and for Kubernetes manifests the schemas of the
    // playground's Kubernetes (scripts/kubernetes-schema.mjs). A kind's schema applies only
    // to a document whose apiVersion and kind name it, so other YAML just gets the syntax.
    // The room's pipelines have a schema of their own (sandbox/image/pipeline.py reads them).
    configureMonacoYaml(yamlMonaco(), {
      enableSchemaRequest: true,
      schemas: [
        { uri: new URL("/schemas/kubernetes.json", window.location.origin).href, fileMatch: ["**/*.yaml", "**/*.yml", ...PIPELINE_FILES.map((files) => `!${files}`)] },
        { uri: new URL("/schemas/pipeline.json", window.location.origin).href, fileMatch: PIPELINE_FILES },
      ],
    });
    registerInlineCompletions();
    registerSnippets();
    registerMermaid();
    registerLatex();
    registerSandboxFormatters();
    // Emmet abbreviations (ul>li*3, .card>h2+p) among the completions of HTML and CSS.
    emmetHTML(monaco, ["html"]);
    emmetCSS(monaco, ["css", "scss", "less"]);
    registerEditorOpenerOnce();
    // VS Code's own code leaves a cancelled wait unhandled now and then (Tab accepting an inline
    // suggestion cancels one). VS Code ignores its CancellationError ("Canceled"); so do we.
    // So is the language client's own failure to dispose a client that never started, when its
    // connection drops (a sandbox still starting): it's replacing that client anyway.
    // Every other unhandled rejection still reaches the console.
    window.addEventListener("unhandledrejection", (event) => {
      const reason: unknown = event.reason;
      if (reason instanceof Error && reason.name === "Canceled" && reason.message === "Canceled") event.preventDefault();
      if (reason instanceof Error && /^languageClientWrapper \(.*\): Disposing the monaco-languageclient/.test(reason.message)) {
        event.preventDefault();
      }
    });
  })();
  return kept.monacoReady;
}

/** Our own themes: `editor/cc-themes.ts` has the colours. */
function defineThemes() {
  for (const [id, data] of Object.entries(CC_THEMES)) monaco.editor.defineTheme(id, data);
}
