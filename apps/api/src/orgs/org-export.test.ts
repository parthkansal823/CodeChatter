/** An export's words and shapes: nothing an interview hides, no key in a webhook's address, and a README that says what's missing. */
import type { RoomInterview } from "@codechatter/contracts";
import { describe, expect, it } from "vitest";

import { candidateInterview, interviewerInterview, type InterviewRow, type RunRow, type ScorecardRow } from "../interviews/views.js";
import { exportedInterview, exportReadme, webhookAddress } from "./org-export.js";

const SECRET = "SECRET";
const at = new Date("2026-12-01T10:00:00Z");
const tests = [
  { id: "t1", input: "1", expected: "one", hidden: false },
  { id: "t2", input: `${SECRET} in`, expected: `${SECRET} out`, hidden: true },
];
const row = {
  id: "i", orgId: "o", roomId: "ROOM01", mode: "interview", status: "finished", candidateName: "Asha", candidateEmail: "asha@example.test", candidateUserId: "asha", interviewerId: "ina",
  question: { title: "Sums", prompt: "Add them", file: "main.py", starterFiles: [], tests, rubric: [{ id: "r1", label: "Clear" }], timeLimitMs: 1000 },
  paper: [{ id: "q1", bankId: null, kind: "mcq", title: "Pick", prompt: "Which?", marks: 1, difficulty: "easy", choices: [{ id: "a", text: "A", correct: true }, { id: "b", text: "B", correct: false }], modelAnswer: SECRET, file: "", tests, timeLimitMs: 1, starterFiles: [], askedAt: at.toISOString() }],
  aiReview: { summary: SECRET }, startedAt: at, finishedAt: at, endsAt: at, scheduledAt: null, createdAt: at, durationMinutes: 60,
} as unknown as InterviewRow;
const runs = [{ id: "run", questionId: null, path: "main.py", compileError: null, passed: 1, total: 2, createdAt: at, results: [{ id: "t1", hidden: false, verdict: "passed", stdout: "one", stderr: "", timeMs: 1 }, { id: "t2", hidden: true, verdict: "wrong", stdout: `${SECRET} got`, stderr: "", timeMs: 1 }] }] as unknown as RunRow[];
const card = (interviewerId: string, notes: string, submittedAt: Date | null) => ({ id: interviewerId, interviewId: "i", interviewerId, interviewerName: interviewerId, scores: [], overall: 3, recommendation: "yes", notes, submittedAt, updatedAt: at }) as unknown as ScorecardRow;
const view = (cards: ScorecardRow[]) =>
  interviewerInterview(row, runs, "Ina", at, { scorecards: cards, interviewers: ["ina", "ivo"].map((id) => ({ id, name: id, image: null })), viewer: { userId: "ina", interviewer: true, admin: true } }) as RoomInterview;

describe("exportedInterview", () => {
  it("has no hidden tests, right answers or AI review, for an interviewer who may see them on the page", () => {
    const shown = view([card("ina", "mine", at)]);
    expect(JSON.stringify(shown)).toContain(SECRET);
    const said = JSON.stringify(exportedInterview(shown));
    expect(said).not.toContain(SECRET);
    expect(said).not.toMatch(/"correct"|integrity|hiddenTests|aiReview/);
    expect(exportedInterview(shown)).toMatchObject({ yourRole: "interviewer", candidate: { name: "Asha", email: "asha@example.test" }, questions: [{ choices: [{ id: "a", text: "A" }, { id: "b", text: "B" }] }], runs: [{ passed: 1, total: 2, visibleTests: [{ id: "t1", stdout: "one" }] }] });
  });

  it("has another's scorecard only once both are in", () => {
    const before = exportedInterview(view([card("ina", "my draft", null), card("ivo", "Ivo's words", at)]));
    expect(before.scorecards).toMatchObject({ yours: { notes: "my draft", submittedAt: null }, submitted: [], note: expect.stringContaining("once you've submitted yours") });
    const after = exportedInterview(view([card("ina", "mine", at), card("ivo", "Ivo's words", at)]));
    expect(after.scorecards).toMatchObject({ yours: { notes: "mine" }, submitted: [{ interviewer: "ivo", notes: "Ivo's words" }] });
    expect(JSON.stringify(exportedInterview(view([card("ina", "mine", at), card("ivo", "Ivo's draft", null)])))).not.toContain("Ivo's draft");
  });

  it("gives a candidate what a candidate sees", () => {
    const said = exportedInterview({ ...candidateInterview(row, runs, "Ina", at), role: "candidate" });
    expect(said).not.toHaveProperty("scorecards");
    expect(said.candidate).toEqual({ name: "Asha" });
    expect(JSON.stringify(said)).not.toContain(SECRET);
  });
});

describe("webhookAddress", () => {
  it("names the server, and nothing after it, where the key often is", () => {
    expect(webhookAddress("https://hooks.example.test/in")).toBe("https://hooks.example.test/…");
    expect(webhookAddress("https://hooks.example.test:8443/in?key=abc&key=def&x=1")).toBe("https://hooks.example.test:8443/…");
    expect(webhookAddress("https://user:pass@hooks.example.test")).toBe("https://hooks.example.test");
    expect(webhookAddress("nonsense")).toBe("(not an address)");
  });
});

describe("exportReadme", () => {
  const base = { org: "Acme", by: "Asha", at, opened: 2, closed: [], incomplete: [] };
  it("lists rooms that are there by name only, and what couldn't be read", () => {
    const text = exportReadme({ ...base, closed: [{ id: "PRIV01", name: "Board\n- FAKE01  Not a room", why: null }, { id: "PRIV02", name: "Two", why: "It needs two-factor sign-in." }], incomplete: [{ id: "ROOM02", name: "Big", notes: ["Its files couldn't be read."] }] });
    expect(text).toContain("4 rooms: 2 in full, 2 by name only.");
    expect(text).toContain("- PRIV01  Board - FAKE01  Not a room\r\n- PRIV02  Two  (It needs two-factor sign-in.)");
    expect(text).toContain("- ROOM02  Big\r\n    Its files couldn't be read.");
  });
  it("has neither list when there's nothing for it", () => {
    expect(exportReadme(base)).not.toMatch(/ROOMS YOU CAN'T OPEN|ROOMS WITH SOMETHING MISSING/);
  });
});
