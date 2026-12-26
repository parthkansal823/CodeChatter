"use client";

/** The chosen editor theme as Monaco knows it. */
import { monaco } from "@/components/room/monaco-setup";

import { currentSettings } from "./settings-store";
import { useImportedThemes, type ImportedTheme } from "./themes";

const defined = new Set<string>();

/** Monaco knows an imported theme by its id once it's been defined. */
function define(theme: ImportedTheme): void {
  if (defined.has(theme.id)) return;
  monaco.editor.defineTheme(theme.id, theme.data);
  defined.add(theme.id);
}

/** The Monaco theme for the editor setting, with the app in dark or light. */
export function editorThemeId(appDark: boolean, setting = currentSettings().editorTheme): string {
  if (setting === "auto") return appDark ? "cc-dark" : "cc-light";
  if (setting === "mono") return appDark ? "cc-mono-dark" : "cc-mono-light";
  if (setting.startsWith("custom-")) {
    const theme = useImportedThemes.getState().themes.find((t) => t.id === setting);
    if (!theme) return appDark ? "cc-dark" : "cc-light";
    define(theme);
    return theme.id;
  }
  return setting;
}
