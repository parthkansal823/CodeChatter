/** What an organisation's export says, and what it leaves out: the shapes and words of its files, apart from where they come from. */
import type { InterviewScorecard, RoomInterview } from "@codechatter/contracts";

/** Only which server a webhook goes to: with Slack, Discord and many others, the rest of the address is the key to post there. */
export function webhookAddress(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "(not an address)";
  }
  return url.pathname === "/" && !url.search ? url.origin : `${url.origin}/…`;
}

const cardOf = ({ interviewer, scores, overall, recommendation, notes, submittedAt }: InterviewScorecard) => ({ interviewer: interviewer.name, scores, overall, recommendation, notes, submittedAt });

/**
 * An interview as this person may already see it (interviews/views.ts decides that), less what an export never holds: hidden tests and
 * how a program did on them, right answers, recordings, the integrity record, the AI's review and the candidate's link. Named field by field, so something new
 * stays out until it's put here.
 */
export function exportedInterview(view: RoomInterview) {
  const cards = view.role === "interviewer" ? view.scorecards : null;
  return {
    yourRole: view.role,
    mode: view.mode,
    title: view.title,
    status: view.status,
    candidate: { name: view.candidateName, ...(view.role === "interviewer" && { email: view.candidateEmail }) },
    interviewer: view.interviewerName,
    startedAt: view.startedAt,
    finishedAt: view.finishedAt,
    durationMinutes: view.durationMinutes,
    prompt: view.prompt,
    file: view.file,
    questions: view.paper.map(({ id, kind, title, prompt, marks, file, choices }) => ({ id, kind, title, prompt, marks, file, choices: choices.map((choice) => ({ id: choice.id, text: choice.text })) })),
    answers: view.answers.map(({ questionId, choiceIds, text, at }) => ({ questionId, choiceIds, text, at })),
    runs: view.runs.map(({ at, path, questionId, compileError, passed, total, visible }) => ({ at, path, questionId, compileError, passed, total, visibleTests: visible.map(({ id, verdict, input, expected, stdout, stderr, timeMs }) => ({ id, verdict, input, expected, stdout, stderr, timeMs })) })),
    ...(cards && {
      scorecards: {
        yours: cards.own && cardOf(cards.own),
        submitted: cards.submitted.filter((card) => card.interviewer.id !== cards.own?.interviewer.id).map(cardOf),
        ...(cards.locked && cards.otherSubmittedCount > 0 && { note: "Other interviewers have submitted theirs. You see them once you've submitted yours, so they aren't here." }),
      },
    }),
  };
}

export type ClosedRoom = { id: string; name: string; why: string | null };
export type IncompleteRoom = { id: string; name: string; notes: string[] };

/** One line each, whatever is in a name. */
const line = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();
const many = (n: number, one: string, more: string) => `${n.toLocaleString("en")} ${n === 1 ? one : more}`;

/** Written last, as only then is it known what couldn't be read. */
export function exportReadme(input: { org: string; by: string; at: Date; opened: number; closed: readonly ClosedRoom[]; incomplete: readonly IncompleteRoom[] }): string {
  const { org, by, at, opened, closed, incomplete } = input;
  const total = opened + closed.length;
  const lines = [
    `${line(org)}: everything this organisation has in CodeChatter that ${line(by)} may take out`,
    `Started ${at.toISOString().slice(0, 16).replace("T", " ")} UTC. Rooms were read one after another, so each is as it was at its turn.`,
    "",
    "WHAT'S IN IT",
    "",
    "organisation.json   Its name, members and their roles, policies, which AI account its rooms use, single sign-on, webhooks, and what it used each month.",
    "audit-log.csv       Every event in the audit log, newest first. A cell that a spreadsheet would run as a formula starts with a '.",
    `rooms/              ${many(total, "room", "rooms")}: ${opened.toLocaleString("en")} in full, ${closed.length.toLocaleString("en")} by name only.`,
    "",
    "In a room's folder:",
    "  room.json         Its settings and members, and any of its files that were left out or renamed.",
    "  chat.json         Its chat, oldest first.",
    "  files/            Its files, as they were in the editor.",
    "  pages/, notes.md  Its pages and shared notes, as Markdown. A page's comments are under its text, and the pages inside it are in a folder with its name.",
    "  whiteboards/      Its whiteboards and designs/, as SVG pictures, which browsers, Figma and Inkscape open. Fonts and pen strokes can look a little different.",
    "  diagrams/         Its diagrams, for draw.io.",
    "  tasks.csv         Its task board, with the TODO comments it shows. A cell that a spreadsheet would run as a formula starts with a '.",
    "  comments.json     Its comments on code. tours.json, api-requests.json and prompts.json have its code tours, saved API requests and prompts.",
    "  postman/          The same saved API requests and their environments, for Postman to import. WebSocket requests are only in api-requests.json.",
    "  interview.json    In an interview: the questions, answers, runs and scorecards that you may see.",
    "",
    "A room has only those that it uses. Files' names are changed where Windows, macOS or Linux couldn't hold them. room.json has the names they had.",
    "It's all as people wrote it. If someone kept a password in a file, a page or a saved request, it's in here too, so keep this zip somewhere private.",
    "",
    "WHAT WAS LEFT OUT, AND WHY",
    "",
    "- Rooms you can't open. Owning an organisation doesn't open its private rooms, and neither does this export. They're listed below.",
    "- Keys and secrets: the AI account's key, single sign-on's client secret, webhooks' signing secrets and full addresses (only the server is named), rooms' invite links, and the",
    "  connections, variables and tokens that automations and GitHub use, and API variables marked secret. Set these up again wherever you need them.",
    "- From interviews: candidates' recordings, hidden tests and how a program did on them, right answers, the integrity record, the AI's review, and scorecards",
    "  you can't see yet. The question bank too, as it holds the hidden tests and right answers.",
    "- People's private notes, which only they can open, and rooms' history and AI traces.",
    "- What's only in a room's sandbox: its databases, installed packages, git history and files that aren't in the editor. The export doesn't start sandboxes.",
    "- Empty folders and drawings, whatever is in a room's bin, and deleted messages.",
  ];
  if (closed.length > 0) {
    lines.push("", "ROOMS YOU CAN'T OPEN", "", "Only their name, code, kind, and when they were made and last used are here. A room's owner can let you in.", "");
    for (const room of closed) lines.push(`- ${room.id}  ${line(room.name)}${room.why ? `  (${line(room.why)})` : ""}`);
  }
  if (incomplete.length > 0) {
    lines.push("", "ROOMS WITH SOMETHING MISSING", "", "The rest of each is here. Export again to try these once more.", "");
    for (const room of incomplete) {
      lines.push(`- ${room.id}  ${line(room.name)}`);
      for (const note of room.notes) lines.push(`    ${line(note)}`);
    }
  }
  // Windows' Notepad and every other editor read this.
  return `${lines.join("\r\n")}\r\n`;
}
