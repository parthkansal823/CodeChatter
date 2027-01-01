// Printing, and saving as a PDF, in the dark theme, where paper has to come out white all the same: a Docs page with every kind of block over several
// sheets, and an interview's report with a candidate's awkward answer in it. The browser's own dialog can't be pressed here, so window.print only says it was
// called, and the PDF is the one Chromium makes of the same page.
//   node test/print.e2e.mjs        (from apps/web, with the dev stack running; SHOTS=<folder> keeps the PDFs and screenshots, KEEP=1 the room)
import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

import { BASE, check, finish, launch, openApp } from "./browser.mjs";

const ok = (promise) => promise.then(() => true, () => false);
const keep = (name, bytes) => process.env.SHOTS && writeFileSync(`${process.env.SHOTS}/${name}`, bytes);

/** An orange rectangle. */
function png(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.from([0, ...Array.from({ length: width }, () => [255, 140, 0]).flat()])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const LONG_LINE = `curl ${"--header 'X-Long: value' ".repeat(12)}https://example.com/the-end-of-the-line`;
const PAGE = `# Release plan: v2

Who does what, and [where it's written](https://example.com/plan). The cost is $a^2 + b^2$ an hour.

> [!WARNING]
> Nobody deploys on a Friday.

- [x] Write it
- [ ] Ship it

<details>
<summary>The small print</summary>

Only seen once it's opened.

</details>

| Step | Who |
| --- | --- |
| Build | Ana |
| Deploy | Bo |

\`\`\`bash
${LONG_LINE}
\`\`\`

![An orange box](art/orange.png)

${Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}. ${"It goes on for a while, so the page needs more than one sheet of paper. ".repeat(3)}`).join("\n\n")}

\`\`\`mermaid
graph TD
  A[Idea] --> B[Shipped]
\`\`\`

$$
\\int_0^1 x^2\\,dx
$$

The very last words.
`;

const { browser, errors, signIn } = await launch();
let call;
let room = null;

try {
  const { page, context } = await signIn("test1@codechatter.local");
  page.setDefaultTimeout(20_000);
  call = async (method, path, data) => context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  await page.addInitScript(() => {
    localStorage.setItem("theme", "dark");
    window.print = () => (window.printed = [...(window.printed ?? []), { title: document.title, pending: document.querySelectorAll(".cc-paper [data-pending]").length }]);
  });
  const printed = async (times) => {
    await page.waitForFunction((n) => (window.printed ?? []).length === n, times);
    return page.evaluate(() => window.printed.at(-1));
  };
  /** What's on the sheet, as print shows it. */
  const onPaper = async () => {
    await page.emulateMedia({ media: "print" });
    const seen = await page.evaluate(() => {
      const sheet = document.querySelector(".cc-paper");
      const style = getComputedStyle(sheet);
      // Any way a colour is written, as red, green and blue.
      const inkOf = (colour) => {
        const pen = new OffscreenCanvas(1, 1).getContext("2d");
        pen.fillStyle = colour;
        pen.fillRect(0, 0, 1, 1);
        return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const wide = [...sheet.querySelectorAll("*")].filter((one) => !one.closest(".katex") && one.getBoundingClientRect().right > sheet.getBoundingClientRect().right + 1);
      return {
        text: sheet.innerText,
        ink: inkOf(style.color),
        others: [...document.body.children].filter((one) => one !== sheet && one.getClientRects().length > 0).length,
        behind: [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.documentElement).backgroundColor],
        wide: wide.map((one) => one.tagName),
        pictures: [...sheet.querySelectorAll("img")].map((one) => ({ alt: one.alt, src: one.src.slice(0, 200), width: one.naturalWidth })),
        links: [...sheet.querySelectorAll("a")].map((one) => one.href),
        html: sheet.innerHTML,
      };
    });
    await page.emulateMedia({ media: null });
    return seen;
  };
  const pdf = async (name) => {
    const bytes = await page.pdf({ preferCSSPageSize: true, format: "A4" });
    keep(`${name}.pdf`, bytes);
    return { sheets: bytes.toString("latin1").match(/\/Type \/Page\b/g)?.length ?? 0 };
  };
  const dark = (ink) => ink.every((part) => part < 40);
  const clear = (colour) => colour === "rgba(0, 0, 0, 0)";

  // A page of Docs.
  room = (await (await call("POST", "/api/rooms", { name: "Printing", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).json()).id;
  await page.goto(`${BASE}/rooms/${room}`);
  await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  check("the app is dark", await page.evaluate(() => document.documentElement.classList.contains("dark")));
  await page.locator('input[type="file"][multiple]').first().setInputFiles({ name: "orange.png", mimeType: "image/png", buffer: png(240, 120) }).catch(() => {});
  await openApp(page, "Docs");
  await page.getByRole("button", { name: "New page" }).first().click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("menuitem", { name: /Import Markdown/ }).click()]);
  await chooser.setFiles({ name: "plan.md", mimeType: "text/markdown", buffer: Buffer.from(PAGE.replace("art/orange.png", "orange.png")) });
  await page.locator(".cc-doc-content[contenteditable]").getByText("The very last words.").waitFor({ state: "attached" });
  const before = await page.title();
  const print = async () => {
    await page.getByRole("button", { name: "More page actions" }).click();
    await page.getByRole("menuitem", { name: "Print or save as PDF" }).click();
  };
  await print();
  const first = await printed(1);
  check("the PDF is called after the page", first.title === "Release plan v2", first.title);
  check("it waits until everything is drawn", first.pending === 0, String(first.pending));
  const seen = await onPaper();
  check("only the page is printed, not the app around it", seen.others === 0 && !/Explorer|More page actions|Comments/.test(seen.text), `${seen.others} others`);
  check("in dark ink on white paper, in the dark theme too", dark(seen.ink) && seen.behind.every(clear), JSON.stringify([seen.ink, seen.behind]));
  check("with its title and when it was changed", seen.text.startsWith("Release plan: v2") && /Last changed \d+ \w+ \d{4}/.test(seen.text), seen.text.slice(0, 120));
  check("from the first words to the last", seen.text.includes("Who does what") && seen.text.includes("Paragraph 60.") && seen.text.includes("The very last words."));
  check("a part that opens is open", seen.text.includes("Only seen once it's opened."));
  check("tables, to-dos and warnings are there", ["Deploy", "Ship it", "Nobody deploys on a Friday."].every((words) => seen.text.includes(words)));
  check("formulas are drawn", (seen.html.match(/class="katex"/g) ?? []).length >= 2);
  const diagram = seen.pictures.find((one) => one.alt.startsWith("Diagram"));
  check("a diagram far down the page is drawn", Boolean(diagram?.width), JSON.stringify(seen.pictures.map((one) => one.alt)));
  const drawnIn = await page.evaluate(() => decodeURIComponent(document.querySelector(".cc-paper img[alt^=Diagram]")?.src ?? "").match(/#[0-9a-f]{6}\b/gi)?.map((colour) => colour.toLowerCase()) ?? []);
  // eslint-disable-next-line no-restricted-syntax -- the colours the diagram on the paper was drawn in
  check("in light colours", drawnIn.includes("#ffffff") && !drawnIn.some((colour) => /^#(1[0-9a-f]|2[0-9a-f]){3}$/.test(colour)), [...new Set(drawnIn)].join(" "));
  const box = seen.pictures.find((one) => one.alt === "An orange box");
  check("a picture of the room is there", box?.width === 240, JSON.stringify(box));
  check("a link still goes where it went", seen.links.includes("https://example.com/plan"), seen.links.join(" "));
  check("nothing runs off the side, a very long line of code either", seen.wide.length === 0 && seen.text.includes("the-end-of-the-line"), [...new Set(seen.wide)].join(" "));
  const file = await pdf("page");
  check("it takes as many sheets as it needs", file.sheets >= 4, `${file.sheets} sheets`);
  if (await page.locator(".cc-paper").count()) await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  check("afterwards the app is as it was, its title too", (await ok(page.locator(".cc-paper").waitFor({ state: "detached" }))) && (await page.title()) === before, await page.title());

  // A version from the history is printed as it was.
  const history = page.getByRole("button", { name: "Version history", exact: true });
  await history.click();
  await page.getByRole("button", { name: "Save version" }).click();
  const version = page.getByRole("list", { name: "Versions" }).getByRole("button").filter({ hasText: "Saved by hand" });
  await version.waitFor();
  await page.getByRole("textbox", { name: "Page title" }).fill("Renamed since");
  await print();
  check("the page is printed as it's called now", (await printed(2)).title === "Renamed since" && (await onPaper()).text.startsWith("Renamed since"));
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await version.click();
  await page.getByLabel("Saved version").waitFor();
  await print();
  check("and a version that's open as it was", (await printed(3)).title === "Release plan v2" && (await onPaper()).text.startsWith("Release plan: v2"));

  // An interview's report. The API's answer is stood in for, so there's an answer in it that no suite would leave behind.
  const asked = [];
  page.on("request", (request) => request.url().includes("elsewhere.example") && asked.push(request.url()));
  const answer = 'Use 2*3*4, a_name | <b>tags</b> and ![seen](https://elsewhere.example/seen.png) at https://elsewhere.example/visit';
  const person = { id: "u1", name: "Bo Interviewer", image: null };
  const card = { scores: [{ id: "c1", score: 4, note: "Good start" }], overall: 4, recommendation: "yes", notes: "First line.\nSecond line.", interviewer: person, submittedAt: "2026-11-06T12:00:00.000Z", updatedAt: "2026-11-06T12:00:00.000Z" };
  const none = { marks: 0, max: 0 };
  const interview = {
    id: "print-me", roomId: "ABC234", mode: "assessment", batchId: null, title: "Short answers", candidateName: "नियति Candidate", interviewerName: person.name, status: "finished",
    startedAt: "2026-11-06T10:00:00.000Z", endsAt: "2026-11-06T11:00:00.000Z", finishedAt: "2026-11-06T10:45:00.000Z", durationMinutes: 60, now: "2026-11-06T12:00:00.000Z",
    prompt: "", file: "main.py", timeLimitMs: 2000, visibleTests: [], hiddenTests: [], hiddenTestCount: 0, role: "interviewer", candidateEmail: null, candidateJoined: true,
    fullscreen: false, lockClipboard: false, aiAllowed: false, recordWebcam: false, recordScreen: false, recordingConsentAt: null, aiReview: null, aiReviewRecording: false,
    paper: [{ id: "q1", bankId: "b1", kind: "short", title: "Explain it", prompt: "", marks: 5, difficulty: "easy", choices: [], modelAnswer: "", file: "", tests: [], timeLimitMs: 2000, starterFiles: [], askedAt: null }],
    answers: [{ questionId: "q1", choiceIds: [], text: answer, at: "2026-11-06T10:30:00.000Z", awarded: 3 }],
    score: { marks: 3, max: 5, unmarked: 0, byKind: { coding: none, mcq: none, short: { marks: 3, max: 5 }, design: none } },
    integrity: { events: [], counts: {}, bigEdits: 0, level: "clear" }, rubric: [{ id: "c1", label: "Clarity" }], scorecard: card, runs: [],
    scorecards: { canWrite: false, own: null, submitted: [card], otherSubmittedCount: 1, locked: false, summary: { submitted: 1, pending: [], recommendations: { yes: 1, maybe: 0, no: 0 }, overall: { average: 4, count: 1 }, criteria: [{ id: "c1", label: "Clarity", average: 4, count: 1 }] } },
  };
  await page.route("**/api/interviews/print-me", (route) => route.fulfill({ json: interview }));
  await page.goto(`${BASE}/interviews/print-me`);
  await page.getByRole("tab", { name: "Report" }).click();
  await page.getByRole("button", { name: "Print or save as PDF" }).click();
  check("a report is called after the candidate", (await printed(1)).title === "interview-नियति-candidate", (await printed(1)).title);
  const report = await onPaper();
  check("the report is laid out, not its Markdown", report.text.includes("Assessment report: नियति Candidate") && report.html.includes("<table") && !/\*\*|\| ---/.test(report.text), report.text.slice(0, 200));
  check("with the answer exactly as it was written", report.text.includes(answer), report.text.match(/Use 2.*/)?.[0]);
  check("nothing in it is loaded, or can be pressed", report.pictures.length === 0 && report.links.length === 0 && asked.length === 0, asked.join(" "));
  check("lines of a note are kept", report.text.includes("First line.\nSecond line."));
  check("in dark ink on white paper", dark(report.ink) && report.behind.every(clear) && report.others === 0, report.ink);
  check("and nothing runs off the side", report.wide.length === 0, report.wide.join(" "));
  check("on one sheet or two", (await pdf("report")).sheets <= 2);
  await page.setViewportSize({ width: 390, height: 800 });
  check("the buttons fit a phone", await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/report-phone.png` });
} catch (error) {
  check("the flow completes", false, error instanceof Error ? error.message : String(error));
} finally {
  if (room && process.env.KEEP !== "1") check("the room is removed", (await call("DELETE", `/api/rooms/${room}`)).ok());
  check("no errors in the page", errors.length === 0, errors.join(" | "));
  await browser.close();
}
finish();
