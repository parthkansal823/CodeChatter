# ADR 0006: Design direction is black and white, one orange, and colour that means something

- **Status:** Accepted (2026-09-24, revised the same day). Revised 2026-12-26 to add depth, friendlier screens and colour for kinds of things.
- **Tokens:** `apps/web/app/globals.css`, whose top comment is the short version of this page.

## Briefs (owner's words)

**2026-09-24:** "Make it totally unique and the best. Pure black and white. Modern, premium, simple UI. Add a bit of an orangish colour."

**2026-12-26:** "Bring big changes to the UI, make it user-friendly, improve the colours and everything, make it better."

The first token pass was rejected because it was the stock shadcn/Vercel look (Geist, zinc and a blue accent). A second, graphite with no brand accent, was superseded by the first brief. The black, white and orange identity from it stays. What the second brief changed: surfaces that can be told apart, colour that says what kind of thing something is, one obvious thing to do on each screen, and a room that works on a phone. Where the owner names a direction, it wins.

## Decision

| Axis | Choice |
|---|---|
| Neutrals | True greys with zero chroma: ink on paper in light, light text on near-black in dark. |
| Depth | The work (editor, documents, cards) is the brightest surface in both themes, and what frames it steps back: `--background` and `--card`, then `--panel`, then `--chrome`. Reading pages put cards on `--page`. What floats is `--popover` with `shadow-float`. In dark, the page is near-black and what's on it is lighter: a surface comes forward by its lightness, not a shadow. |
| Orange | One job: **act here**. The one main action on a screen (`variant="brand"`: Run, New room, Schedule an interview; never two side by side), focus, what's selected or active (`--selected`, a soft orange, with an orange edge in dense lists), and **you** (`--me`). Text on orange is always black, because white on orange fails WCAG. |
| Other buttons | **Ink** (`default`) for every other confirm; `outline` and `ghost` beside it. |
| Tones | Eight category hues (`--tone-violet`, `blue`, `teal`, `green`, `amber`, `red`, `rose`, `slate`), each with a soft fill. They tell *kinds* apart: apps by their group, settings by their section. They're an icon's colour, usually on its own tile (`IconTile`), never a state and never a whole surface. |
| Status | Success, warning, destructive and info each have a soft fill and a text colour that reads on it, and always come with an icon or words. |
| People | Collaborators get presence hues on their carets, name flags and 2px **presence threads** (on the file rows, tabs, messages and dashboard rows they touch), and nowhere else. The hues avoid pure red and green, so a person never reads as an error or a success. |
| Type | **Mona Sans** variable. UI text uses it at normal width, and display type is set wide (`font-wide`). **Monaspace** is for code, and its styles mark authorship: **Neon** for people, **Krypton** for AI output, **Radon** for review comments. The room is dense at 13px; the pages around it are a size up. |
| Motion | One orchestrated moment: the landing headline is typed live by named carets. Otherwise motion only answers an action, over 120–200 ms. Reduced motion is honoured. |
| Structure | Pages are a header (title, a line on what it's for, one main action) over cards (`surface`) that each hold one subject. No grids of three giant cards, no ALL-CAPS eyebrows, no `→` suffixes or ornamental numbering, no gradients, glass or glow. The dashboard is a dense live table. Chat uses author-coloured rules instead of bubbles. |

## The shared pieces

In `apps/web/components/ui`. A screen that needs one of these uses it rather than its own version.

- **`EmptyState`**: what goes here, why you'd want it, and the button that starts it. `page` for a page or an app, `panel` for a side panel, a tab or a card.
- **`IconTile`**: an icon on its tone's soft tile.
- **`Banner`**: something to know or fix, in one of the four statuses, with its action.
- **`StatRow` and `Stat`**: a few numbers with their labels.
- **`PageHeader`** (in `components/app/app-shell.tsx`): a page's title, the way back, and its actions.

## The room

- **The activity bar** has the code's own views, then the apps a person pinned, in their group's tone, then Apps. Every button says its name on hover and keyboard focus.
- **Apps** are grouped (Write and plan, Data, Build and run, Check and improve), and each says in a line what it does. The group sets the colour (`toneOf` in `components/room/tools/registry.ts`). An app without a group is listed under Build and run, so a new one always has a place and a colour.
- **Code is in colour**, from the tones: keywords violet, text green, types teal, names and tags blue, attributes and escapes amber, numbers orange. The editor's background, lists and hovers are the app's own surfaces. Monaco needs hex, so `editor/cc-themes.ts` repeats the tokens' values and its test fails when they drift or a colour reads below 4.5:1. "CodeChatter, black and white" keeps the first look (structure by weight and tone).
- **Files and folders** have the icons people know from VS Code (the Material Icon Theme, `components/room/file-icon.tsx`) wherever they're listed, and templates have their framework's logo. They bring their own colours: the one place that isn't from the tokens.
- **Getting started** (`components/room/room-welcome.tsx`) is a small card under the file list for someone's first room on a device. Dismissed or read, it's gone for every room; "Show me around the room" in the command palette brings it back. It never covers the work, and interview rooms don't have it.
- **On a phone** the room shows one thing at a time: the sidebar or the side panel goes over the editor, and opening a file, an app or the output puts it away. The title bar is two rows, with every action still there.

## Accessibility

| Element | Guarantee |
|---|---|
| Body text | 14:1 or better on every surface, in both themes |
| Muted text | at least 4.5:1 on every surface, hovered or selected too |
| Status text, and a tone on its tile | at least 4.5:1 on their soft fill |
| Tone icons with no tile | at least 3:1 on every surface, hovered or selected too |
| Edges of fields, focus rings and icons that matter | at least 3:1 |
| Carets and threads | at least 3:1 against the background |
| Name flags | pair a `--p-N-soft` fill with black text |
| Selected and pressed | never colour alone: an edge, a weight or `aria-pressed`/`aria-selected` goes with it |
| Targets | 24px or more, and about 40px for the controls people reach for on a phone |

`apps/web/test/a11y.e2e.mjs` runs axe over every kind of screen in both themes and at phone width.

## Consequences

- Changing a colour means changing a token. No hex, `rgb()` or `oklch()` in components: ESLint and a hook refuse it. Canvas and terminals read tokens through `cssVar()`.
- A new category picks one of the eight tones. A ninth isn't added: past eight, hues can't be told apart.
- What this costs: more tokens to know than black, white and orange, and the rule that tones and status mustn't be mixed has to be kept by review, not by a tool.
