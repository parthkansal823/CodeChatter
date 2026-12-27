import { Vault, VaultError } from "@codechatter/db";
import { describe, expect, it } from "vitest";

import { InterviewVault, type AnswerRow, type InterviewRow, type QuestionRow, type RunRow, type ScorecardRow } from "./interview-vault.js";

const vault = new InterviewVault(new Vault("a".repeat(40)));
const off = new InterviewVault(new Vault(""));

const bank = {
  title: "Two sum",
  prompt: "PROMPT",
  modelAnswer: "MODEL",
  choices: [{ id: "a", text: "CHOICE", correct: true }],
  starterFiles: [{ path: "main.py", content: "STARTER" }],
  tests: [{ id: "t1", input: "INPUT", expected: "EXPECTED", hidden: true }],
  rubric: [{ id: "r1", label: "CRITERION" }],
};
const question: InterviewRow["question"] = { title: "Two sum", prompt: "PROMPT", file: "main.py", starterFiles: bank.starterFiles, tests: bank.tests, rubric: bank.rubric, timeLimitMs: 1_000 };
const paper = [{ id: "q1", title: "Two sum", prompt: "PROMPT", tests: bank.tests }] as unknown as InterviewRow["paper"];

/** As a query gives it back. */
const stored = <Row>(row: object) => JSON.parse(JSON.stringify(row)) as Row;

describe("what interviews keep", () => {
  it("shows a question's name and nothing else of it", () => {
    const sealed = vault.sealQuestion("org1", bank);
    expect(sealed.title).toBe("Two sum");
    expect(JSON.stringify(sealed)).not.toMatch(/PROMPT|MODEL|CHOICE|STARTER|INPUT|EXPECTED|CRITERION|correct/);
    expect(vault.question(stored({ ...sealed, orgId: "org1" })) as Partial<QuestionRow>).toEqual({ ...bank, orgId: "org1" });
  });

  it("seals a sitting's paper, the AI's reading of it, its answers, runs and scorecards", () => {
    const aiReview = { summary: "SUMMARY" } as NonNullable<InterviewRow["aiReview"]>;
    const answer = { choiceIds: ["CHOSEN"], text: "ANSWER" };
    const run = { results: [{ id: "t1", hidden: true, verdict: "passed", stdout: "PRINTED", stderr: "", timeMs: 1 }], compileError: "BROKEN" } as Pick<RunRow, "results" | "compileError">;
    const card = { scores: [{ id: "r1", score: 4, note: "NOTED" }], notes: "THOUGHTS" };
    const row = { ...vault.sealPaper("ROOM01", { question, paper }), ...vault.sealAiReview("ROOM01", aiReview), roomId: "ROOM01" };
    const kept = [row, vault.sealAnswer("i1", answer), vault.sealRun("i1", run), vault.sealScorecard("i1", card)];
    expect(JSON.stringify(kept)).not.toMatch(/PROMPT|STARTER|EXPECTED|CRITERION|SUMMARY|CHOSEN|ANSWER|PRINTED|BROKEN|NOTED|THOUGHTS/);
    expect(vault.interview(stored(row)) as Partial<InterviewRow>).toEqual({ question, paper, aiReview, roomId: "ROOM01" });
    expect(vault.answer(stored({ ...kept[1], interviewId: "i1" })) as Partial<AnswerRow>).toEqual({ ...answer, interviewId: "i1" });
    expect(vault.run(stored({ ...kept[2], interviewId: "i1" })) as Partial<RunRow>).toEqual({ ...run, interviewId: "i1" });
    expect(vault.scorecard(stored({ ...kept[3], interviewId: "i1" })) as Partial<ScorecardRow>).toEqual({ ...card, interviewId: "i1" });
  });

  it("leaves nothing where there was nothing", () => {
    expect(vault.sealRun("i1", { results: [], compileError: null }).compileError).toBeNull();
    expect(vault.interview(stored({ ...vault.sealPaper("ROOM01", { question, paper: [] }), aiReview: null, roomId: "ROOM01" }))).toMatchObject({ paper: [], aiReview: null });
  });

  it("doesn't open one moved into another interview, room or organisation", () => {
    expect(() => vault.question(stored({ ...vault.sealQuestion("org1", bank), orgId: "org2" }))).toThrow(VaultError);
    expect(() => vault.interview(stored({ ...vault.sealPaper("ROOM01", { question, paper }), aiReview: null, roomId: "ROOM02" }))).toThrow(VaultError);
    expect(() => vault.answer(stored({ ...vault.sealAnswer("i1", { choiceIds: [], text: "mine" }), interviewId: "i2" }))).toThrow(VaultError);
    expect(() => vault.scorecard(stored({ ...vault.sealScorecard("i1", { scores: [], notes: "" }), interviewId: "i2" }))).toThrow(VaultError);
  });

  it("lists one it can't open, without what's in it", () => {
    const row = stored<Parameters<typeof vault.listed>[0]>({ ...vault.sealPaper("ROOM01", { question, paper }), aiReview: null, roomId: "ROOM02", candidateName: "Asha" });
    expect(vault.listed(row)).toMatchObject({ candidateName: "Asha", paper: [], question: { title: "This can't be read.", tests: [] } });
  });

  it("reads what was written before there was a key", () => {
    const row = stored<Parameters<typeof vault.interview>[0]>({ ...off.sealPaper("ROOM01", { question, paper }), aiReview: null, roomId: "ROOM01" });
    expect(row.question).toEqual(question);
    expect(vault.interview(row)).toMatchObject({ question, paper });
  });
});
