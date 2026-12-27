import type { AiMode } from "@codechatter/contracts";

import type { AiAttach } from "./ai-requests";

/** How far back a room summary looks, in minutes. */
export const SUMMARY_WINDOWS: Array<[number, string]> = [
  [15, "Last 15 minutes"],
  [60, "Last hour"],
  [240, "Last 4 hours"],
  [1440, "Last day"],
];

type ModeInfo = {
  label: string;
  description: string;
  placeholder: string;
  /** Sent when the message box is empty and you press Enter. */
  fallbackPrompt: string | null;
  starters: string[];
  attach: AiAttach;
  /** Asked from its own dialog, so the panel's list leaves it out. */
  notInPanel?: boolean;
};

export const MODES: Record<AiMode, ModeInfo> = {
  assistant: {
    label: "Assistant",
    description: "Ask about the code in this room, or ask it to write or change some.",
    placeholder: "Ask about the code",
    fallbackPrompt: null,
    starters: ["Explain what this file does", "Find bugs in this file", "Suggest a cleaner way to write this"],
    attach: { file: true, selection: true, run: false, paths: false },
  },
  "explain-error": {
    label: "Explain error",
    description: "Reads the last Run output and explains what went wrong and how to fix it.",
    placeholder: "Ask about the error, or press Enter",
    fallbackPrompt: "Explain the error in my last run and how to fix it.",
    starters: ["Why did my last run fail?", "How do I fix this error?"],
    attach: { file: true, selection: false, run: true, paths: false },
  },
  tutor: {
    label: "Tutor",
    description: "Hints and questions that help you solve it yourself. It won't hand over a full solution unless you ask twice.",
    placeholder: "What are you stuck on?",
    fallbackPrompt: null,
    starters: ["Give me a hint for this problem", "Is my approach on the right track?", "What concept should I learn for this?"],
    attach: { file: true, selection: true, run: false, paths: false },
  },
  interviewer: {
    label: "Mock interviewer",
    description: "Asks one coding question, waits for your solution in the open file, then scores it out of 10.",
    placeholder: "Answer, ask a question, or say you're done",
    fallbackPrompt: null,
    starters: ["Start the interview", "I'm done, review my code"],
    attach: { file: true, selection: false, run: false, paths: false },
  },
  complexity: {
    label: "Complexity",
    description: "Time and space Big-O of the open file or your selection, with ways to make it faster.",
    placeholder: "Ask about performance, or press Enter",
    fallbackPrompt: "Analyze the time and space complexity, and suggest how to make it faster.",
    starters: ["Analyze the complexity", "How can I make this faster?"],
    attach: { file: true, selection: true, run: false, paths: false },
  },
  screenshot: {
    label: "Screenshot to code",
    description: "Paste an error screenshot or a UI mockup. It explains the error, or writes HTML, CSS and JavaScript for the design.",
    placeholder: "Paste an image, then say what you want",
    fallbackPrompt: "Turn this into code, or explain it if it's an error.",
    starters: ["Turn this mockup into HTML and CSS", "What does this error mean?"],
    attach: { file: false, selection: false, run: false, paths: false },
  },
  edit: {
    label: "Edit",
    description: "Select code, describe the change, then review a side-by-side diff before anything changes in the file.",
    placeholder: "Describe the change",
    fallbackPrompt: null,
    starters: ["Add type hints", "Add error handling", "Make this faster", "Rename things to be clearer"],
    attach: { file: true, selection: true, run: false, paths: false },
  },
  agent: {
    label: "Agent",
    description: "Plans a task, changes files across the room, runs them and fixes what fails. You choose what it may do without asking.",
    placeholder: "What should the agent do?",
    fallbackPrompt: null,
    starters: ["Add tests for this file", "Find and fix the bug from my last run", "Split this into smaller functions"],
    attach: { file: true, selection: false, run: true, paths: true },
  },
  summary: {
    label: "Room summary",
    description: "Summarises the room's recent chat and what changed in the files.",
    placeholder: "Ask about the recent activity, or press Enter",
    fallbackPrompt: "Catch me up on what happened in this room.",
    starters: ["Catch me up on what happened", "What did people decide?", "What still needs doing?"],
    attach: { file: false, selection: false, run: false, paths: false },
  },
  data: {
    label: "Explain this data",
    description: "Explains a table of results from the numbers DuckDB worked out, with a few of its rows. Start it from \"Explain this data\" on a table.",
    placeholder: "Ask about this data",
    fallbackPrompt: null,
    starters: ["What stands out?", "What should I check next?", "Is any of this suspicious?"],
    attach: { file: false, selection: false, run: false, paths: false },
  },
  diagram: {
    label: "Diagram",
    description: "Draws a Mermaid diagram of some code or of what you describe. Start it from \"Draw a diagram with the AI\" in the command palette.",
    placeholder: "What to draw",
    fallbackPrompt: null,
    starters: [],
    attach: { file: false, selection: false, run: false, paths: false },
    notInPanel: true,
  },
  setup: {
    label: "Setup",
    description: "Works out how the room's app starts from its files. Start it from the Dev server tab.",
    placeholder: "How does this start?",
    fallbackPrompt: null,
    starters: [],
    attach: { file: false, selection: false, run: false, paths: false },
    notInPanel: true,
  },
  command: {
    label: "Terminal command",
    description: "Turns what you want to do into a command, for you to run. Start it from a terminal.",
    placeholder: "What do you want to do?",
    fallbackPrompt: null,
    starters: [],
    attach: { file: false, selection: false, run: false, paths: false },
    notInPanel: true,
  },
  query: {
    label: "Database query",
    description: "Turns a question about your data into a query, for you to run. Start it from a database's Query tab.",
    placeholder: "What do you want to know?",
    fallbackPrompt: null,
    starters: [],
    attach: { file: false, selection: false, run: false, paths: false },
    notInPanel: true,
  },
  codebase: {
    label: "Ask the codebase",
    description: "Searches the room's files for what answers your question, by meaning and by words, and answers from that, citing each place. You can see what it read. Secrets are left out.",
    placeholder: "Where do we handle failed logins?",
    fallbackPrompt: null,
    starters: ["How does this project start?", "Where are errors handled?", "What calls the database?"],
    attach: { file: false, selection: false, run: false, paths: false },
  },
  project: {
    label: "Project review",
    description: "Runs the Analysis tools over the whole project, then reviews it: how it's put together, the risks, and what to fix first. Secrets are left out.",
    placeholder: "Ask about the project, or press Enter",
    fallbackPrompt: "Review this project: how it's put together, the risks, and what to fix first.",
    starters: ["Review this project", "What should we fix first?", "How is this project put together?"],
    attach: { file: false, selection: false, run: false, paths: false },
  },
};
