/** An interview's report as Markdown, to copy or download. It has hidden tests' results and the scorecard, so it's for interviewers. */
import { INTEGRITY_LABEL, type IntegrityKind, type InterviewerInterview, type InterviewerRun, type InterviewScorecard, type ScorecardSummary } from "@codechatter/contracts";

import { KIND_LABEL, MODE_LABEL, RECOMMENDATION_LABEL, STATUS_LABEL } from "./format";

/** Someone's words as they wrote them: a star, a tag or a picture's address among them isn't Markdown. An underscore inside a name is left alone, as it's only a letter there. */
const plain = (text: string) => text.replace(/[\\`*[\]<~|]|(?<![\p{L}\p{N}_])_|_(?![\p{L}\p{N}_])|&(?=#?[a-z\d]+;)/giu, "\\$&");
/** One table cell, or anything else that has to stay on its line. */
const cell = (text: string) => plain(text.replace(/\s*\r?\n\s*/g, " ").trim());

/** What a downloaded report is called, without its ending. */
export const reportName = (interview: InterviewerInterview) => `interview-${interview.candidateName.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").toLowerCase() || "report"}`;
const when = (iso: string | null) => (iso ? new Date(iso).toUTCString() : "Not recorded");
const score = (value: number | null) => (value === null ? "Not scored" : `${value} / 5`);

export const scoreAverage = (value: number | null) => value === null ? "Not scored" : `${Number(value.toFixed(2))} / 5`;
export const recommendationSpread = (summary: ScorecardSummary | null): string => summary
  ? (["yes", "maybe", "no"] as const).filter((key) => summary.recommendations[key] > 0).map((key) => `${summary.recommendations[key]} ${key}`).join(", ") || "None yet"
  : "Submit your scorecard to see recommendations";

function scorecardLines(card: InterviewScorecard, labels: Map<string, string>, heading: string): string[] {
  return [
    "", `## ${heading}`, "",
    `- **Interviewer:** ${cell(card.interviewer.name)}`,
    `- **Status:** ${card.submittedAt ? `Submitted ${when(card.submittedAt)}` : "Your private draft — not included in the summary"}`,
    `- **Recommendation:** ${card.recommendation ? RECOMMENDATION_LABEL[card.recommendation] : "None yet"}`,
    `- **Overall:** ${score(card.overall)}`,
    ...(card.scores.length ? ["", "| Criterion | Score | Note |", "| --- | --- | --- |", ...card.scores.map((entry) => `| ${cell(labels.get(entry.id) ?? entry.id)} | ${score(entry.score)} | ${cell(entry.note)} |`)] : []),
    ...(card.notes.trim() ? ["", "### Notes", "", card.notes.trim()] : []),
  ];
}

function scorecardReport(interview: InterviewerInterview): string[] {
  const view = interview.scorecards;
  const labels = new Map(interview.rubric.map((criterion) => [criterion.id, criterion.label]));
  const lines = ["", "## Result", ""];
  if (view.own && !view.own.submittedAt) lines.push(...scorecardLines(view.own, labels, "Your draft"));
  if (view.locked) {
    lines.push("", `${view.otherSubmittedCount} other scorecards submitted. Submit your scorecard to see submitted reviews and their summary.`);
    return lines;
  }
  const summary = view.summary;
  if (summary) {
    lines.push(`- **Recommendation spread:** ${recommendationSpread(summary)}`, `- **Overall average:** ${scoreAverage(summary.overall.average)}`, `- **Submitted scorecards:** ${summary.submitted}`, `- **Not submitted:** ${summary.pending.length ? summary.pending.map((person) => cell(person.name)).join(", ") : "Nobody"}`);
    if (summary.criteria.length) lines.push("", "### Criterion averages", "", "| Criterion | Average | Scored reviews |", "| --- | --- | --- |", ...summary.criteria.map((criterion) => `| ${cell(criterion.label)} | ${scoreAverage(criterion.average)} | ${criterion.count} |`));
  }
  for (const card of view.submitted) lines.push(...scorecardLines(card, labels, `Scorecard: ${cell(card.interviewer.name)}`));
  if (!view.submitted.length) lines.push("", "No scorecards have been submitted yet.");
  return lines;
}

function runLine(run: InterviewerRun): string {
  const result = run.compileError !== null ? "didn't compile" : `${run.passed} of ${run.total} passed`;
  return `- ${when(run.at)}: ${result}${run.by ? ` (${cell(run.by)})` : ""}`;
}

function lastRunCases(run: InterviewerRun): string[] {
  const rows = [
    ...run.visible.map((result, index) => ({ result, label: `Test ${index + 1}`, kind: "Visible" })),
    ...run.hiddenCases.map((result, index) => ({ result, label: `Hidden test ${index + 1}`, kind: "Hidden" })),
  ];
  if (!rows.length) return [];
  return [
    "",
    "### The last run, case by case",
    "",
    "| Case | Kind | Verdict | Time |",
    "| --- | --- | --- | --- |",
    ...rows.map(({ result, label, kind }) => `| ${label} | ${kind} | ${cell(result.verdict)} | ${result.timeMs} ms |`),
  ];
}

/** The paper, question by question. Questions never asked aren't part of what happened. */
function paperLines(interview: InterviewerInterview): string[] {
  const asked = interview.paper.filter((question) => interview.mode === "assessment" || question.askedAt !== null);
  if (!asked.length) return [];
  const answers = new Map(interview.answers.map((answer) => [answer.questionId, answer]));
  const { score } = interview;
  return [
    "",
    "## Questions",
    "",
    `**${score.marks} of ${score.max} marks**${score.unmarked ? ` (${score.unmarked} not marked yet)` : ""}`,
    "",
    "| # | Question | Kind | Marks | Answer |",
    "| --- | --- | --- | --- | --- |",
    ...asked.map((question, index) => {
      const answer = answers.get(question.id);
      const runs = interview.runs.filter((run) => run.questionId === question.id);
      const best = runs.length ? Math.max(...runs.map((run) => (run.total ? run.passed / run.total : 0))) : null;
      const chosen = question.choices.filter((choice) => answer?.choiceIds.includes(choice.id)).map((choice) => `${choice.text}${choice.correct ? " (right)" : " (wrong)"}`);
      const given = question.kind === "mcq" ? chosen.join("; ") || "Not answered" : question.kind === "coding" ? (best === null ? `${question.file}: tests not run` : `${question.file}: best run ${Math.round(best * 100)}%`) : answer?.text.trim() || "Nothing written";
      const marks = question.kind === "mcq" ? (answer?.awarded ?? 0) : question.kind === "coding" && answer?.awarded == null ? Math.round(question.marks * (best ?? 0)) : (answer?.awarded ?? "Not marked");
      return `| ${index + 1} | ${cell(question.title)} | ${KIND_LABEL[question.kind]} | ${marks} of ${question.marks} | ${cell(given)} |`;
    }),
  ];
}

function recordLines(interview: InterviewerInterview): string[] {
  const { integrity } = interview;
  const counts = Object.entries(integrity.counts) as Array<[IntegrityKind, number]>;
  if (!counts.length && !integrity.bigEdits) return ["", "## The record", "", "Nothing was recorded."];
  return [
    "",
    "## The record",
    "",
    "Signs to weigh, not proof.",
    "",
    ...counts.map(([kind, count]) => `- ${INTEGRITY_LABEL[kind] ?? kind}: ${count}`),
    ...(integrity.bigEdits ? [`- Big edits at once: ${integrity.bigEdits}`] : []),
  ];
}

/** The AI's reading, marked as what it is. */
function aiLines(interview: InterviewerInterview): string[] {
  const review = interview.aiReview;
  if (!review) return [];
  return [
    "",
    "## What the AI suggested",
    "",
    `From ${cell(review.model)}. It points, and it can be wrong: this isn't a finding, and it didn't change any marks.`,
    ...(review.summary ? ["", plain(review.summary)] : []),
    ...(review.findings.length ? ["", ...review.findings.map((finding) => `- ${cell(finding.title)}${finding.detail ? `: ${cell(finding.detail)}` : ""}`)] : []),
    ...(review.questions.length ? ["", "Questions to ask them:", "", ...review.questions.map((question) => `- ${cell(question.question)}`)] : []),
  ];
}

export function interviewReport(interview: InterviewerInterview): string {
  const latest = interview.runs[0];
  const lines = [
    `# ${MODE_LABEL[interview.mode ?? "interview"]} report: ${cell(interview.candidateName)}`,
    "",
    `- **${interview.paper?.length ? "Paper" : "Question"}:** ${cell(interview.title)}`,
    `- **Interviewer:** ${cell(interview.interviewerName ?? "Not recorded")}`,
    `- **Status:** ${STATUS_LABEL[interview.status]}`,
    `- **Started:** ${when(interview.startedAt)}`,
    `- **Finished:** ${when(interview.finishedAt)}`,
  ];
  lines.push(...scorecardReport(interview));
  if (interview.paper?.length) lines.push(...paperLines(interview));
  if (interview.integrity) lines.push(...recordLines(interview));
  if (interview.recordingConsentAt) lines.push("", `Recorded with their agreement, given ${when(interview.recordingConsentAt)}.`);
  lines.push(...aiLines(interview));
  lines.push("", "## Test runs", "");
  if (latest) {
    // Newest first in the data; a report reads oldest first.
    lines.push(...[...interview.runs].reverse().map(runLine), ...lastRunCases(latest));
  } else {
    lines.push("No tests were run.");
  }
  return `${lines.join("\n")}\n`;
}
