/** Emacs key bindings on one editor (Settings, Key bindings): moving, the mark and region, killing and yanking, and C-x. Written here, as the packages for it are no longer kept up. */
"use client";

import { monaco } from "@/components/room/monaco-setup";

import { capitalize, emacsKey, EmacsKeys, endOf, KillRing, transpose, wordEnd, wordStart, type EmacsCommand, type Lines, type Place } from "./emacs-keys";
import { onEditorKey, runCommand } from "./shortcuts";

/** One ring for every editor you have open, as Emacs has one for every buffer. It's yours only: nobody else in the room sees it. */
const ring = new KillRing();

/** Monaco's own command for each way of moving; with the mark set, its "Select" one. */
const MOVES: Partial<Record<EmacsCommand, string>> = {
  "forward-char": "cursorRight",
  "backward-char": "cursorLeft",
  "next-line": "cursorDown",
  "previous-line": "cursorUp",
  "line-start": "cursorLineStart",
  "line-end": "cursorLineEnd",
  "buffer-start": "cursorTop",
  "buffer-end": "cursorBottom",
  "page-down": "cursorPageDown",
  "page-up": "cursorPageUp",
};
/** The arrows and the like also take the region with them while the mark is set. */
const PLAIN_MOVES: Record<string, string> = { ArrowRight: "cursorRight", ArrowLeft: "cursorLeft", ArrowDown: "cursorDown", ArrowUp: "cursorUp", Home: "cursorHome", End: "cursorEnd", PageDown: "cursorPageDown", PageUp: "cursorPageUp" };

/** Turns the bindings on for `editor`, with the prefix and what just happened shown in `status`. Returns what turns them off. */
export function attachEmacs(editor: monaco.editor.IStandaloneCodeEditor, status: HTMLElement): () => void {
  const keys = new EmacsKeys();
  // Decorations move with the text, so the mark and what was yanked stay right while others type above them.
  const mark = editor.createDecorationsCollection();
  const yanked = editor.createDecorationsCollection();
  let selecting = false;
  let last: "kill" | "yank" | null = null;

  const say = (text = "Emacs") => {
    status.textContent = text;
  };
  const run = (id: string) => editor.trigger("emacs", id, null);
  const act = (id: string) => void editor.getAction(id)?.run();
  const stay = (range: monaco.IRange) => [{ range, options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } }];
  const at = (from: Place, to: Place) => monaco.Range.fromPositions(from, to);
  const lines = (model: monaco.editor.ITextModel): Lines => ({ count: model.getLineCount(), line: (n) => model.getLineContent(n) });

  const setMark = (place: Place) => mark.set(stay(at(place, place)));
  const markPlace = () => mark.getRange(0)?.getStartPosition() ?? null;
  const stopSelecting = () => {
    selecting = false;
    const point = editor.getPosition();
    if (point) editor.setPosition(point);
  };
  /** What's selected, or from the mark to the cursor. */
  const region = (): monaco.Range | null => {
    const selection = editor.getSelection();
    if (selection && !selection.isEmpty()) return monaco.Range.lift(selection);
    const from = markPlace();
    const point = editor.getPosition();
    return from && point && !from.equals(point) ? at(from, point) : null;
  };
  const moveTo = (place: Place) => {
    const selection = editor.getSelection()!;
    if (selecting) editor.setSelection(new monaco.Selection(selection.selectionStartLineNumber, selection.selectionStartColumn, place.lineNumber, place.column));
    else editor.setPosition(place);
    editor.revealPosition(place);
  };
  /** One change, one undo; false where the file can't be edited. */
  const replace = (range: monaco.IRange, text: string, after: Place): boolean => {
    editor.pushUndoStop();
    const done = editor.executeEdits("emacs", [{ range, text, forceMoveMarkers: true }], [new monaco.Selection(after.lineNumber, after.column, after.lineNumber, after.column)]);
    editor.pushUndoStop();
    editor.revealPosition(after);
    return done;
  };
  const kill = (range: monaco.Range, join: "after" | "before" | null) => {
    const text = editor.getModel()!.getValueInRange(range);
    if (!text) return;
    ring.kill(text, last === "kill" ? join : null);
    // Other apps get it too. A browser may refuse; the ring still has it.
    void navigator.clipboard?.writeText(ring.yank()!).catch(() => undefined);
    selecting = false;
    if (!replace(range, "", range.getStartPosition())) say("Read only: copied, not removed");
  };
  const yank = (range: monaco.Range, text: string) => {
    const start = range.getStartPosition();
    const end = endOf(start, text);
    selecting = false;
    if (!replace(range, text, end)) return say("Read only");
    yanked.set(stay(at(start, end)));
  };
  const changeWord = (change: (text: string) => string) => {
    const model = editor.getModel()!;
    const point = editor.getPosition()!;
    const range = at(point, wordEnd(lines(model), point));
    const text = change(model.getValueInRange(range));
    replace(range, text, endOf(point, text));
  };

  const execute = (command: EmacsCommand) => {
    const model = editor.getModel();
    const point = editor.getPosition();
    const selection = editor.getSelection();
    if (!model || !point || !selection) return;
    const previous = last;
    let next: typeof last = null;
    say();
    const suggesting = Boolean(editor.getDomNode()?.querySelector(".suggest-widget.visible"));
    const move = MOVES[command];
    if (move) {
      if (suggesting && command === "next-line") run("selectNextSuggestion");
      else if (suggesting && command === "previous-line") run("selectPrevSuggestion");
      else run(selecting ? `${move}Select` : move);
      last = null;
      return;
    }
    switch (command) {
      case "forward-word":
        moveTo(wordEnd(lines(model), point));
        break;
      case "backward-word":
        moveTo(wordStart(lines(model), point));
        break;
      case "recenter":
        editor.revealLineInCenter(point.lineNumber);
        break;
      case "set-mark":
        editor.setPosition(point);
        setMark(point);
        selecting = true;
        say("Mark set");
        break;
      case "cancel":
        run("hideSuggestWidget");
        run("removeSecondaryCursors");
        stopSelecting();
        say("Quit");
        break;
      case "swap-point-and-mark": {
        const from = selecting ? selection.getSelectionStart() : markPlace();
        if (!from) {
          say("No mark set in this file");
          break;
        }
        editor.setSelection(new monaco.Selection(point.lineNumber, point.column, from.lineNumber, from.column));
        editor.revealPosition(from);
        setMark(point);
        selecting = true;
        break;
      }
      case "select-all":
        editor.setSelection(model.getFullModelRange());
        setMark({ lineNumber: 1, column: 1 });
        selecting = true;
        break;
      case "kill-line": {
        const lineEnd = model.getLineMaxColumn(point.lineNumber);
        const to = point.column < lineEnd ? { lineNumber: point.lineNumber, column: lineEnd } : point.lineNumber < model.getLineCount() ? { lineNumber: point.lineNumber + 1, column: 1 } : point;
        kill(at(point, to), "after");
        next = "kill";
        break;
      }
      case "kill-word":
        kill(at(point, wordEnd(lines(model), point)), "after");
        next = "kill";
        break;
      case "backward-kill-word":
        kill(at(wordStart(lines(model), point), point), "before");
        next = "kill";
        break;
      case "kill-region":
      case "copy-region": {
        const range = region();
        if (!range) {
          say("No region: set the mark with Ctrl+Space, then move");
          break;
        }
        if (command === "kill-region") {
          kill(range, "after");
          next = "kill";
          break;
        }
        ring.kill(model.getValueInRange(range));
        void navigator.clipboard?.writeText(ring.yank()!).catch(() => undefined);
        stopSelecting();
        say("Copied");
        break;
      }
      case "yank": {
        const text = ring.yank();
        if (text === null) {
          say("Nothing killed yet");
          break;
        }
        yank(monaco.Range.lift(selection), text);
        next = "yank";
        break;
      }
      case "yank-pop": {
        const range = yanked.getRange(0);
        const text = previous === "yank" && range ? ring.older() : null;
        if (text === null || !range) {
          say("Alt+Y goes straight after Ctrl+Y");
          break;
        }
        yank(range, text);
        next = "yank";
        break;
      }
      case "delete-char":
        selecting = false;
        run("deleteRight");
        break;
      case "transpose-chars": {
        const swap = transpose(model.getLineContent(point.lineNumber), point.column);
        if (swap) replace(new monaco.Range(point.lineNumber, swap.from, point.lineNumber, swap.to), swap.text, { lineNumber: point.lineNumber, column: swap.to });
        break;
      }
      case "upcase-word":
        changeWord((text) => text.toUpperCase());
        break;
      case "downcase-word":
        changeWord((text) => text.toLowerCase());
        break;
      case "capitalize-word":
        changeWord(capitalize);
        break;
      case "open-line":
        replace(at(point, point), "\n", point);
        break;
      case "newline":
        selecting = false;
        editor.trigger("emacs", "type", { text: "\n" });
        break;
      case "undo":
        selecting = false;
        run("undo");
        break;
      case "save":
        runCommand("save");
        break;
      case "find":
      case "find-back":
        selecting = false;
        act("actions.find");
        break;
      case "palette":
        runCommand("palette");
        break;
      case "quick-open":
        runCommand("quick-open");
        break;
    }
    last = next;
  };

  /** In the find box, the keys Emacs has for searching: on, back, and stop. */
  const inFind = (key: string): boolean => {
    if (key === "C-s") act("editor.action.nextMatchFindAction");
    else if (key === "C-r") act("editor.action.previousMatchFindAction");
    else if (key === "C-g") {
      run("closeFindWidget");
      editor.focus();
    } else return false;
    return true;
  };

  const stopListening = onEditorKey((event) => {
    const target = event.target as HTMLElement | null;
    if (event.isComposing || !target || !editor.getContainerDomNode().contains(target)) return false;
    const key = emacsKey(event);
    if (!key) return false;
    if (!editor.hasTextFocus()) return Boolean(target.closest(".find-widget")) && inFind(key);
    const result = keys.press(key);
    if (result.kind === "command") execute(result.command);
    else if (result.kind === "prefix") say(`${result.keys}-`);
    else if (result.kind === "undefined") say(`${result.keys} isn't a command here`);
    else {
      last = null;
      say();
      const move = PLAIN_MOVES[key];
      if (selecting && move) {
        run(`${move}Select`);
        return true;
      }
      // Typing ends the region. A shortcut of the room's (F5, Ctrl+Shift+F) leaves it.
      if (key.length === 1 || /^(Space|Enter|Tab|Backspace|Delete|Escape)$/.test(key)) selecting = false;
      return false;
    }
    return true;
  });

  const listeners = [
    editor.onDidChangeModel(() => {
      mark.clear();
      yanked.clear();
      keys.reset();
      selecting = false;
      last = null;
      say();
    }),
    // A click puts the cursor somewhere new: no region, and no M-y for what was yanked before it.
    editor.onMouseDown(() => {
      selecting = false;
      last = null;
      keys.reset();
      say();
    }),
    editor.onDidBlurEditorText(() => {
      keys.reset();
      last = null;
    }),
  ];
  say();
  return () => {
    stopListening();
    listeners.forEach((listener) => listener.dispose());
    mark.clear();
    yanked.clear();
  };
}
