import type * as monaco from "monaco-editor";

import { sanitizeOverrides, type KeyOverrides } from "./keybindings";

export const LINE_NUMBERS = ["on", "relative", "off"] as const;
export const WHITESPACE = ["none", "selection", "boundary", "trailing", "all"] as const;
export const CURSOR_STYLES = [
  "line",
  "line-thin",
  "block",
  "block-outline",
  "underline",
  "underline-thin",
] as const;
export const CURSOR_BLINKING = ["smooth", "blink", "phase", "expand", "solid"] as const;
export const TAB_SIZES = [2, 3, 4, 8] as const;
/** How keys behave in the editor: the usual way, Vim's (modes, motions, :commands), or Emacs's (the mark, the kill ring, C-x). */
export const KEYMAPS = ["standard", "vim", "emacs"] as const;
/** What each needs people to know, under the choice in Settings. */
export const KEYMAP_HINTS: Partial<Record<(typeof KEYMAPS)[number], string>> = {
  emacs: "In the editor, these win over the room's shortcuts. Browsers keep Ctrl+N, Ctrl+T and Ctrl+W: use the arrows, and Shift+Delete to kill the region. Shift+Insert pastes from other apps.",
};

/** Per-person editor preferences, kept in this browser (see settings-store.ts). */
export type EditorSettings = {
  fontSize: number;
  fontLigatures: boolean;
  tabSize: number;
  insertSpaces: boolean;
  /** Follow the indentation a file already uses instead of the two settings above. */
  detectIndentation: boolean;
  wordWrap: boolean;
  minimap: boolean;
  lineNumbers: (typeof LINE_NUMBERS)[number];
  renderWhitespace: (typeof WHITESPACE)[number];
  cursorStyle: (typeof CURSOR_STYLES)[number];
  cursorBlinking: (typeof CURSOR_BLINKING)[number];
  bracketColors: boolean;
  bracketGuides: boolean;
  stickyScroll: boolean;
  /** The file's folders and the symbol you're in, above the code (breadcrumbs.tsx). */
  breadcrumbs: boolean;
  formatOnPaste: boolean;
  formatOnSave: boolean;
  /** AI suggestions as faint text while you type (inline-completions.ts), in rooms where AI is set up. */
  aiCompletions: boolean;
  keymap: (typeof KEYMAPS)[number];
  /** "auto" follows the app's light or dark; else a built-in Monaco theme or an imported one (themes.ts). */
  editorTheme: string;
  /** Your keyboard shortcuts, by command (keybindings.ts): replacing that command's defaults. */
  keybindings: KeyOverrides;
  /** The room apps you keep in the activity bar, in order (tools/registry.ts ids); the rest are under Apps. */
  pinnedApps: string[];
};

export const FONT_SIZE = { min: 10, max: 32, default: 14 } as const;

export const DEFAULT_SETTINGS: EditorSettings = {
  fontSize: FONT_SIZE.default,
  fontLigatures: true,
  tabSize: 2,
  insertSpaces: true,
  detectIndentation: true,
  wordWrap: false,
  minimap: true,
  lineNumbers: "on",
  renderWhitespace: "none",
  cursorStyle: "line",
  cursorBlinking: "smooth",
  bracketColors: false,
  bracketGuides: false,
  stickyScroll: true,
  breadcrumbs: true,
  formatOnPaste: false,
  formatOnSave: false,
  aiCompletions: true,
  keymap: "standard",
  editorTheme: "auto",
  keybindings: {},
  pinnedApps: [],
};

export const clampFontSize = (size: number) =>
  Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, Math.round(size)));

/**
 * Whatever localStorage hands back (an older version, a hand edit, nothing) becomes a
 * complete, valid settings object: each key keeps its default unless the stored value fits.
 */
export function sanitizeSettings(raw: unknown): EditorSettings {
  const stored = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof EditorSettings)[]) {
    const value = stored[key];
    const fallback = DEFAULT_SETTINGS[key];
    if (typeof fallback === "boolean" && typeof value === "boolean") out[key] = value;
    else if (key === "fontSize" && typeof value === "number" && Number.isFinite(value))
      out[key] = clampFontSize(value);
    else if (
      key === "tabSize" &&
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 1 &&
      value <= 8
    )
      out[key] = value;
    else if (key === "lineNumbers" && LINE_NUMBERS.includes(value as never)) out[key] = value;
    else if (key === "renderWhitespace" && WHITESPACE.includes(value as never)) out[key] = value;
    else if (key === "cursorStyle" && CURSOR_STYLES.includes(value as never)) out[key] = value;
    else if (key === "cursorBlinking" && CURSOR_BLINKING.includes(value as never)) out[key] = value;
    else if (key === "keymap" && KEYMAPS.includes(value as never)) out[key] = value;
    else if (key === "editorTheme" && typeof value === "string" && /^(auto|mono|vs|vs-dark|hc-black|hc-light|custom-[a-z0-9]{1,40})$/.test(value)) out[key] = value;
    else if (key === "keybindings") out[key] = sanitizeOverrides(value);
    else if (key === "pinnedApps" && Array.isArray(value))
      out[key] = [...new Set(value.filter((id): id is string => typeof id === "string" && /^[a-z0-9-]{1,40}$/.test(id)))].slice(0, 20);
  }
  return out as EditorSettings;
}

type Options = monaco.editor.IEditorOptions & monaco.editor.IGlobalEditorOptions;

/** The settings as Monaco options; the same object works for create() and updateOptions(). */
export function monacoOptions(s: EditorSettings): Options {
  return {
    fontSize: s.fontSize,
    lineHeight: Math.round(s.fontSize * 1.6),
    fontLigatures: s.fontLigatures,
    tabSize: s.tabSize,
    insertSpaces: s.insertSpaces,
    detectIndentation: s.detectIndentation,
    wordWrap: s.wordWrap ? "on" : "off",
    minimap: { enabled: s.minimap, showSlider: "mouseover", renderCharacters: false, maxColumn: 80 },
    lineNumbers: s.lineNumbers,
    renderWhitespace: s.renderWhitespace,
    cursorStyle: s.cursorStyle,
    cursorBlinking: s.cursorBlinking,
    bracketPairColorization: { enabled: s.bracketColors },
    guides: { indentation: true, bracketPairs: s.bracketGuides ? "active" : false },
    stickyScroll: { enabled: s.stickyScroll },
    formatOnPaste: s.formatOnPaste,
    // Off hides any suggestion on screen at once and stops asking for more.
    inlineSuggest: { enabled: s.aiCompletions },
  };
}
