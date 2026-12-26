/* eslint-disable no-restricted-syntax -- Monaco's themes only take hex colours; the test keeps them equal to the tokens. */
/**
 * The code editor's own themes, light and dark: in colour (the default) and in black and white.
 * Monaco draws without CSS, so it needs hex: each value is a token from `app/globals.css`, named
 * beside it, and `cc-themes.test.ts` fails when the two drift apart or code gets hard to read.
 */
import type { MonacoThemeData } from "./vscode-theme";

type Ink = {
  background: string;
  foreground: string;
  mutedForeground: string;
  popover: string;
  brand: string;
  brandText: string;
  /** Hairlines, guides and scrollbars: ink at a low strength, as two hex digits after it. */
  line: string;
  /** The row you're on in a list. */
  active: string;
  hover: string;
  lineHighlight: string;
  lineNumber: string;
  whitespace: string;
  comment: string;
};

export type Tones = Record<"violet" | "blue" | "teal" | "green" | "amber" | "red" | "rose", string>;

export const LIGHT: Ink = {
  background: "#ffffff", // --background
  foreground: "#0a0a0a", // --foreground
  mutedForeground: "#555555", // --muted-foreground
  popover: "#ffffff", // --popover
  brand: "#fc5d00", // --brand
  brandText: "#b13700", // --brand-text
  line: "#000000",
  active: "#eeeeee",
  hover: "#f7f7f7",
  lineHighlight: "#f7f7f7",
  lineNumber: "#8c8c8c",
  whitespace: "#dcdcdc",
  comment: "#707070",
};

export const DARK: Ink = {
  background: "#171717", // --background
  foreground: "#f5f5f5", // --foreground
  mutedForeground: "#a9a9a9", // --muted-foreground
  popover: "#242424", // --popover
  brand: "#ff7527", // --brand
  brandText: "#ff7527", // --brand-text
  line: "#ffffff",
  active: "#333333",
  hover: "#2c2c2c",
  lineHighlight: "#1f1f1f",
  lineNumber: "#737373",
  whitespace: "#3a3a3a",
  comment: "#8f8f8f",
};

export const LIGHT_TONES: Tones = {
  violet: "#6143c3", // --tone-violet
  blue: "#0061b2", // --tone-blue
  teal: "#00696e", // --tone-teal
  green: "#1b6c36", // --tone-green
  amber: "#835600", // --tone-amber
  red: "#b72725", // --tone-red
  rose: "#a82571", // --tone-rose
};

export const DARK_TONES: Tones = {
  violet: "#b9adff", // --tone-violet
  blue: "#82c2f7", // --tone-blue
  teal: "#75d3d3", // --tone-teal
  green: "#86d797", // --tone-green
  amber: "#eec96c", // --tone-amber
  red: "#fc928a", // --tone-red
  rose: "#f59ac5", // --tone-rose
};

type Syntax = Record<
  "keyword" | "string" | "escape" | "number" | "type" | "name" | "tag" | "attribute" | "delimiter" | "wrong",
  string
>;

const inColour = (ink: Ink, tone: Tones): Syntax => ({
  keyword: tone.violet,
  string: tone.green,
  escape: tone.amber,
  number: ink.brandText,
  type: tone.teal,
  name: tone.blue,
  tag: tone.blue,
  attribute: tone.amber,
  delimiter: ink.mutedForeground,
  wrong: tone.red,
});

/** Structure through weight and tone, orange only for literals worth noticing. */
const inBlackAndWhite = (ink: Ink, tone: Tones): Syntax => ({
  keyword: ink.mutedForeground,
  string: ink.mutedForeground,
  escape: ink.foreground,
  number: ink.brandText,
  type: ink.foreground,
  name: ink.foreground,
  tag: ink.foreground,
  attribute: ink.mutedForeground,
  delimiter: ink.mutedForeground,
  wrong: tone.red,
});

function theme(base: MonacoThemeData["base"], ink: Ink, syntax: Syntax, brackets: readonly [string, string, string]): MonacoThemeData {
  const rule = (token: string, colour: string, fontStyle?: string) => ({
    token,
    foreground: colour.slice(1),
    ...(fontStyle ? { fontStyle } : {}),
  });
  const selected = {
    background: ink.active,
    foreground: ink.foreground,
  };
  const colors: Record<string, string> = {
    "editor.background": ink.background,
    "editor.foreground": ink.foreground,
    "editorLineNumber.foreground": ink.lineNumber,
    "editorLineNumber.activeForeground": ink.foreground,
    "editor.lineHighlightBackground": ink.lineHighlight,
    "editor.lineHighlightBorder": "#00000000",
    "editorCursor.foreground": ink.brand, // you
    "editor.selectionBackground": `${ink.brand}38`,
    "editor.inactiveSelectionBackground": `${ink.brand}22`,
    "editorIndentGuide.background1": `${ink.line}17`,
    "editorWhitespace.foreground": ink.whitespace,
    "editorWidget.background": ink.popover,
    "editorWidget.border": `${ink.line}1f`,
    // Suggestions, hovers and lists: matches in orange. Without the foregrounds, VS Code's
    // white-on-blue text shows white on our grey.
    "editorSuggestWidget.background": ink.popover,
    "editorSuggestWidget.border": `${ink.line}1f`,
    "editorSuggestWidget.foreground": ink.foreground,
    "editorSuggestWidget.selectedBackground": selected.background,
    "editorSuggestWidget.selectedForeground": selected.foreground,
    "editorSuggestWidget.selectedIconForeground": selected.foreground,
    "editorSuggestWidget.highlightForeground": ink.brandText,
    "editorSuggestWidget.focusHighlightForeground": ink.brandText,
    "editorHoverWidget.background": ink.popover,
    "editorHoverWidget.border": `${ink.line}1f`,
    "editorHoverWidget.foreground": ink.foreground,
    "list.activeSelectionBackground": selected.background,
    "list.activeSelectionForeground": selected.foreground,
    "list.activeSelectionIconForeground": selected.foreground,
    "list.inactiveSelectionBackground": selected.background,
    "list.inactiveSelectionForeground": selected.foreground,
    "list.focusBackground": selected.background,
    "list.focusForeground": selected.foreground,
    "list.hoverBackground": ink.hover,
    "list.hoverForeground": ink.foreground,
    "list.highlightForeground": ink.brandText,
    "list.focusHighlightForeground": ink.brandText,
    "quickInputList.focusBackground": selected.background,
    "quickInputList.focusForeground": selected.foreground,
    "scrollbarSlider.background": `${ink.line}1f`,
    "scrollbarSlider.hoverBackground": `${ink.line}38`,
    "editorBracketHighlight.unexpectedBracket.foreground": syntax.wrong,
  };
  // Three colours in turn, for six levels of brackets and the line joining the pair you're in.
  for (let level = 1; level <= 6; level += 1) {
    const colour = brackets[(level - 1) % 3]!;
    colors[`editorBracketHighlight.foreground${level}`] = colour;
    colors[`editorBracketPairGuide.background${level}`] = `${ink.line}17`;
    colors[`editorBracketPairGuide.activeBackground${level}`] = `${colour}99`;
  }
  return {
    base,
    inherit: true, // so every kind of token VS colours is named below: one that isn't keeps VS's blue or red
    rules: [
      rule("", ink.foreground),
      rule("comment", ink.comment, "italic"),
      rule("keyword", syntax.keyword),
      rule("keyword.flow", syntax.keyword),
      rule("keyword.flow.scss", syntax.keyword),
      rule("keyword.json", syntax.number),
      rule("operator", syntax.delimiter),
      rule("operator.scss", syntax.delimiter),
      rule("operator.sql", syntax.delimiter),
      rule("operator.swift", syntax.delimiter),
      rule("predefined", syntax.name),
      rule("predefined.sql", syntax.name),
      rule("string", syntax.string),
      rule("string.escape", syntax.escape),
      // These languages' highlighters call the quotes themselves escapes.
      ...["python", "r", "objective-c"].map((language) => rule(`string.escape.${language}`, syntax.string)),
      rule("string.key", syntax.name),
      rule("string.key.json", syntax.name),
      rule("string.value", syntax.string),
      rule("string.value.json", syntax.string),
      rule("string.html", syntax.string),
      rule("string.sql", syntax.string),
      rule("string.yaml", syntax.string),
      rule("regexp", syntax.escape),
      rule("number", syntax.number),
      rule("number.hex", syntax.number),
      rule("constant", syntax.number),
      rule("type", syntax.type),
      rule("type.identifier", syntax.type),
      rule("namespace", syntax.type),
      rule("annotation", syntax.escape),
      rule("function", syntax.name),
      rule("variable.predefined", syntax.name),
      rule("variable", ink.foreground),
      rule("variable.parameter", ink.foreground),
      rule("key", syntax.name),
      rule("tag", syntax.tag),
      rule("tag.id.pug", syntax.tag),
      rule("tag.class.pug", syntax.tag),
      rule("metatag", syntax.keyword),
      rule("metatag.content.html", syntax.string),
      rule("metatag.html", syntax.keyword),
      rule("metatag.xml", syntax.keyword),
      rule("meta", ink.foreground),
      rule("meta.scss", syntax.keyword),
      rule("meta.tag", syntax.tag),
      rule("attribute.name", syntax.attribute),
      rule("attribute.value", syntax.string),
      rule("attribute.value.number", syntax.number),
      rule("attribute.value.unit", syntax.number),
      rule("attribute.value.hex.css", syntax.number),
      rule("attribute.value.number.css", syntax.number),
      rule("attribute.value.unit.css", syntax.number),
      rule("attribute.value.html", syntax.string),
      rule("attribute.value.xml", syntax.string),
      rule("delimiter", syntax.delimiter),
      rule("delimiter.html", syntax.delimiter),
      rule("delimiter.xml", syntax.delimiter),
      rule("invalid", syntax.wrong),
      rule("emphasis", ink.foreground, "italic"),
      rule("strong", ink.foreground, "bold"),
    ],
    colors,
  };
}

const colourBrackets = (tone: Tones) => [tone.amber, tone.violet, tone.blue] as const;
const inkBrackets = (ink: Ink) => [ink.brandText, ink.foreground, ink.mutedForeground] as const;

/** Every theme of ours by the id Monaco knows it by. */
export const CC_THEMES: Readonly<Record<string, MonacoThemeData>> = {
  "cc-light": theme("vs", LIGHT, inColour(LIGHT, LIGHT_TONES), colourBrackets(LIGHT_TONES)),
  "cc-dark": theme("vs-dark", DARK, inColour(DARK, DARK_TONES), colourBrackets(DARK_TONES)),
  "cc-mono-light": theme("vs", LIGHT, inBlackAndWhite(LIGHT, LIGHT_TONES), inkBrackets(LIGHT)),
  "cc-mono-dark": theme("vs-dark", DARK, inBlackAndWhite(DARK, DARK_TONES), inkBrackets(DARK)),
};
