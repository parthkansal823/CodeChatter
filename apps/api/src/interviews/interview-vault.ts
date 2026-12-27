import { VaultError, type Opened, type schema, type Vault } from "@codechatter/db";

type Stored<Table extends "interviewQuestions" | "interviews" | "interviewAnswers" | "interviewRuns" | "interviewScorecards"> = (typeof schema)[Table]["$inferSelect"];

export type QuestionRow = Opened<Stored<"interviewQuestions">>;
export type InterviewRow = Opened<Stored<"interviews">>;
export type AnswerRow = Opened<Stored<"interviewAnswers">>;
export type RunRow = Opened<Stored<"interviewRuns">>;
export type ScorecardRow = Opened<Stored<"interviewScorecards">>;

type QuestionText = Pick<QuestionRow, "prompt" | "modelAnswer" | "choices" | "starterFiles" | "tests" | "rubric">;

const UNREADABLE = "This can't be read.";

/**
 * What interviews keep of questions, code and judgements, sealed before it's written and opened
 * after it's read (ADR 0013): the bank under its organisation's key, a sitting under its room's, and
 * answers, runs and scorecards under the interview's. The columns take nothing else, and what's read
 * from them is no use until it has been here, so a query that forgets doesn't compile.
 */
export class InterviewVault {
  constructor(private readonly vault: Vault) {}

  question = (row: Stored<"interviewQuestions">): QuestionRow => ({
    ...row,
    prompt: this.vault.openText("question", row.orgId, row.prompt),
    modelAnswer: this.vault.openText("question", row.orgId, row.modelAnswer),
    choices: this.vault.openJson("question", row.orgId, row.choices),
    starterFiles: this.vault.openJson("question", row.orgId, row.starterFiles),
    tests: this.vault.openJson("question", row.orgId, row.tests),
    rubric: this.vault.openJson("question", row.orgId, row.rubric),
  });

  sealQuestion<Rest extends QuestionText>(orgId: string, input: Rest) {
    return {
      ...input,
      prompt: this.vault.sealText("question", orgId, input.prompt),
      modelAnswer: this.vault.sealText("question", orgId, input.modelAnswer),
      choices: this.vault.sealJson("question", orgId, input.choices),
      starterFiles: this.vault.sealJson("question", orgId, input.starterFiles),
      tests: this.vault.sealJson("question", orgId, input.tests),
      rubric: this.vault.sealJson("question", orgId, input.rubric),
    };
  }

  interview = (row: Stored<"interviews">): InterviewRow => ({
    ...row,
    question: this.vault.openJson("interview", row.roomId, row.question),
    paper: this.vault.openJson("interview", row.roomId, row.paper),
    aiReview: row.aiReview && this.vault.openJson("interview", row.roomId, row.aiReview),
  });

  /** For a list, where one that can't be opened shouldn't hide the rest. Never to write back. */
  listed = (row: Stored<"interviews">): InterviewRow => {
    try {
      return this.interview(row);
    } catch (error) {
      if (!(error instanceof VaultError)) throw error;
      return { ...row, question: { title: UNREADABLE, prompt: "", file: "", starterFiles: [], tests: [], rubric: [], timeLimitMs: 0 }, paper: [], aiReview: null };
    }
  };

  sealPaper(roomId: string, { question, paper }: Pick<InterviewRow, "question" | "paper">) {
    return { question: this.vault.sealJson("interview", roomId, question), paper: this.vault.sealJson("interview", roomId, paper) };
  }

  sealAiReview(roomId: string, aiReview: NonNullable<InterviewRow["aiReview"]>) {
    return { aiReview: this.vault.sealJson("interview", roomId, aiReview) };
  }

  answer = (row: Stored<"interviewAnswers">): AnswerRow => ({
    ...row,
    choiceIds: this.vault.openJson("answer", row.interviewId, row.choiceIds),
    text: this.vault.openText("answer", row.interviewId, row.text),
  });

  sealAnswer(interviewId: string, answer: Pick<AnswerRow, "choiceIds" | "text">) {
    return { choiceIds: this.vault.sealJson("answer", interviewId, answer.choiceIds), text: this.vault.sealText("answer", interviewId, answer.text) };
  }

  run = (row: Stored<"interviewRuns">): RunRow => ({
    ...row,
    results: this.vault.openJson("interview-run", row.interviewId, row.results),
    compileError: row.compileError === null ? null : this.vault.openText("interview-run", row.interviewId, row.compileError),
  });

  sealRun(interviewId: string, run: Pick<RunRow, "results" | "compileError">) {
    return {
      results: this.vault.sealJson("interview-run", interviewId, run.results),
      compileError: run.compileError === null ? null : this.vault.sealText("interview-run", interviewId, run.compileError),
    };
  }

  scorecard = (row: Stored<"interviewScorecards">): ScorecardRow => ({
    ...row,
    scores: this.vault.openJson("scorecard", row.interviewId, row.scores),
    notes: this.vault.openText("scorecard", row.interviewId, row.notes),
  });

  sealScorecard(interviewId: string, card: Pick<ScorecardRow, "scores" | "notes">) {
    return { scores: this.vault.sealJson("scorecard", interviewId, card.scores), notes: this.vault.sealText("scorecard", interviewId, card.notes) };
  }
}
