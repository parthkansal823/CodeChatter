"use client";

/** The editor themes there are to choose from. No Monaco here (that's `theme-id.ts`): Preferences lists them, and is drawn on the server. */
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { convertVsCodeTheme, type MonacoThemeData } from "./vscode-theme";

/** Themes everyone has: the room's own (following light and dark) and Monaco's. */
export const BUILT_IN_THEMES: ReadonlyArray<readonly [id: string, label: string]> = [
  ["auto", "CodeChatter (follows the app)"],
  ["mono", "CodeChatter, black and white"],
  ["vs", "Visual Studio Light"],
  ["vs-dark", "Visual Studio Dark"],
  ["hc-light", "High contrast light"],
  ["hc-black", "High contrast dark"],
];

export type ImportedTheme = { id: string; name: string; data: MonacoThemeData };

/** VS Code themes you imported, kept in this browser (like the other editor settings). */
export const useImportedThemes = create<{
  themes: ImportedTheme[];
  add: (theme: ImportedTheme) => void;
  remove: (id: string) => void;
}>()(
  persist(
    (set) => ({
      themes: [],
      add: (theme) => set((s) => ({ themes: [...s.themes.filter((t) => t.id !== theme.id), theme] })),
      remove: (id) => set((s) => ({ themes: s.themes.filter((t) => t.id !== id) })),
    }),
    { name: "cc-editor-themes", version: 1 },
  ),
);

/** A VS Code theme file's text, kept and returned as an imported theme (or a ThemeError saying why not). */
export function importVsCodeTheme(text: string): ImportedTheme {
  const converted = convertVsCodeTheme(text);
  const slug = converted.name.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24) || "theme";
  const theme: ImportedTheme = { id: `custom-${slug}${Date.now().toString(36).slice(-4)}`, name: converted.name, data: converted.data };
  useImportedThemes.getState().add(theme);
  return theme;
}
