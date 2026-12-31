/**
 * The forms for CodeChatter's built-in steps, as n8n has for working on data (Edit Fields, Filter, Sort and the rest): what each needs, in the shape pieces'
 * fields have, so the step panel draws them the same way. What they do is sandbox/image/automation/builtins.mjs, in the room's sandbox; this side only describes
 * them. A built-in step is a code step marked `builtin`, so the engine works out its inputs' expressions as for any code step.
 */
import type { PieceField } from "@codechatter/contracts";

/** "room": CodeChatter's own steps, with the room (its sandbox, its AI, its chat), listed under This room; the rest work on data. */
export type Builtin = { label: string; description: string; fields: Record<string, PieceField>; defaults: Record<string, unknown>; group?: "room" };

const text = (label: string, description = "", required = false): PieceField => ({ type: "SHORT_TEXT", label, description, required });
const json = (label: string, description = "", required = false): PieceField => ({ type: "JSON", label, description, required });
const long = (label: string, description = "", required = false): PieceField => ({ type: "LONG_TEXT", label, description, required });
const number = (label: string, description = "", required = false): PieceField => ({ type: "NUMBER", label, description, required });
const check = (label: string, description = ""): PieceField => ({ type: "CHECKBOX", label, description, required: false });
const choice = (label: string, options: Array<[string, string]>, description = ""): PieceField => ({ type: "STATIC_DROPDOWN", label, description, required: true, options: options.map(([value, words]) => ({ label: words, value })) });

const items = json("Items", "The list to work on, from a step before: click into this, then Use on its data, such as {{step_1.output}}.", true);
const first = json("First list", "From a step before, such as {{step_1.output}}.", true);
const second = json("Second list", "From another step, such as {{step_2.output}}.", true);

/** The tests Filter can do, by the names builtins.mjs uses. */
export const FILTER_TESTS: Array<[string, string]> = [
  ["equals", "is"],
  ["not_equals", "isn't"],
  ["contains", "contains"],
  ["not_contains", "doesn't contain"],
  ["starts_with", "starts with"],
  ["ends_with", "ends with"],
  ["greater", "is more than"],
  ["less", "is less than"],
  ["at_least", "is at least"],
  ["at_most", "is at most"],
  ["before", "is before the date"],
  ["after", "is after the date"],
  ["matches", "matches the pattern"],
  ["exists", "has a value"],
  ["not_exists", "has no value"],
  ["empty", "is empty"],
  ["not_empty", "isn't empty"],
  ["is_true", "is true"],
  ["is_false", "is false"],
];

export const BUILTINS: Record<string, Builtin> = {
  edit_fields: {
    label: "Edit Fields",
    description: "Set fields on each item, keep only some, or take some away",
    fields: {
      items: { ...items, required: false, description: "The list to change. Leave it empty to make one item from the fields." },
      mode: choice("Do", [["set", "Set these fields"], ["keep", "Keep only these fields"], ["remove", "Take these fields away"]]),
      fields: json("Fields", 'To set: names and values as JSON, such as {"status": "done", "who": "$item.user.login"}, where $item reads from each item. To keep or take away: their names, with commas.', true),
    },
    defaults: { items: "", mode: "set", fields: {} },
  },
  filter: {
    label: "Filter",
    description: "Keep the items whose field passes a test",
    fields: {
      items,
      field: text("Field", "In each item, such as status or user.login. Leave it empty to test the item itself."),
      test: choice("Test", FILTER_TESTS),
      value: text("Compared with", "Not needed for tests like has a value or is empty."),
      keep: choice("Keep", [["passing", "The items that pass"], ["failing", "The items that don't"]]),
    },
    defaults: { items: "", field: "", test: "equals", value: "", keep: "passing" },
  },
  sort: {
    label: "Sort",
    description: "Put the items in order by a field",
    fields: {
      items,
      field: text("Field", "In each item, such as ms or created_at.", true),
      direction: choice("Order", [["ascending", "Smallest or earliest first"], ["descending", "Largest or latest first"]]),
      compare_as: choice("Compare as", [["text", "Text"], ["number", "Numbers"], ["date", "Dates"]]),
    },
    defaults: { items: "", field: "", direction: "ascending", compare_as: "text" },
  },
  limit: {
    label: "Limit",
    description: "Keep the first few items, or the last few",
    fields: { items, max: number("How many", "", true), from: choice("From", [["start", "The start"], ["end", "The end"]]) },
    defaults: { items: "", max: "10", from: "start" },
  },
  aggregate: {
    label: "Aggregate",
    description: "Gather a field from every item into one list",
    fields: {
      items,
      fields: text("Fields", "Names, with commas, each gathered into a list. Leave it empty to gather whole items."),
      skip_empty: check("Leave out empty values"),
    },
    defaults: { items: "", fields: "", skip_empty: true },
  },
  summarize: {
    label: "Summarize",
    description: "Count, sum, average and more, overall or for each group",
    fields: {
      items,
      operation: choice("Work out", [["count", "How many"], ["sum", "The sum"], ["average", "The average"], ["min", "The smallest"], ["max", "The largest"], ["count_unique", "How many different values"], ["join", "The values, joined"]]),
      field: text("Field", "What to add up, average and so on. Not needed to count items."),
      group_by: text("Group by", "Fields, with commas, for a result for each group. Leave it empty for one result."),
      separator: text("Joined with", "For joining values."),
    },
    defaults: { items: "", operation: "count", field: "", group_by: "", separator: ", " },
  },
  remove_duplicates: {
    label: "Remove Duplicates",
    description: "Keep each item once",
    fields: {
      items,
      fields: text("The same when these match", "Fields, with commas. Leave it empty to compare whole items."),
      keep: choice("Keep", [["first", "The first"], ["last", "The last"]]),
    },
    defaults: { items: "", fields: "", keep: "first" },
  },
  split_out: {
    label: "Split Out",
    description: "Make each entry of a list inside an item an item of its own",
    fields: { items, field: text("Field with the list", "Such as files or labels.", true), keep_other_fields: check("Keep the item's other fields") },
    defaults: { items: "", field: "", keep_other_fields: false },
  },
  rename_keys: {
    label: "Rename Keys",
    description: "Give fields new names",
    fields: { items, renames: json("Renames", 'Old names and new, as JSON, such as {"login": "user"}.', true) },
    defaults: { items: "", renames: {} },
  },
  merge: {
    label: "Merge",
    description: "Put two lists together",
    fields: {
      first,
      second,
      mode: choice("How", [["append", "One after the other"], ["match", "Matched by a field"], ["position", "Side by side, by position"], ["every_pair", "Every pairing"]]),
      first_key: text("Field in the first", "To match by."),
      second_key: text("Field in the second", "If it's called something else there."),
      keep: choice("Keep", [["both", "Only the matches"], ["all_first", "Everything from the first"], ["all", "Everything from both"], ["unmatched", "Only the first's without a match"]]),
    },
    defaults: { first: "", second: "", mode: "append", first_key: "", second_key: "", keep: "both" },
  },
  compare_datasets: {
    label: "Compare Datasets",
    description: "What's only in one list, the same in both, and different",
    fields: { first, second, first_key: text("Field in the first", "To match by.", true), second_key: text("Field in the second", "If it's called something else there.") },
    defaults: { first: "", second: "", first_key: "", second_key: "" },
  },
  call_flow: {
    label: "Call a flow",
    description: "Run another flow in the room with what you send, and get what its last step gave, as n8n's Execute Workflow",
    fields: {
      flow: text("Flow", "One whose trigger is Called by another flow.", true),
      data: json("What to send", "It's the called flow's trigger output."),
      wait: check("Wait for it to finish", "Off: it's started after this run, and this step gives its run's id."),
    },
    defaults: { flow: "", data: {}, wait: true },
  },
  approval_links: {
    label: "Approval links",
    description: "A link for each choice, to send to whoever decides, before Respond and Wait for Next Webhook waits for one to be clicked",
    fields: { choices: text("Choices", "Comma-separated: each gets a link, as this step's output (approve, reject…). The wait after it gives the one clicked as queryParams.action.", true) },
    defaults: { choices: "approve, reject" },
  },
  run_command: {
    group: "room",
    label: "Run a command",
    description: "In the room's sandbox, in its files: tests, a build, a script, git. Its exit code and what it printed",
    fields: {
      command: long("Command", "Run with bash in the room's files, such as npm test or python3 deploy.py {{trigger.output.data.args}}.", true),
      folder: text("In the folder", "A folder in the room, such as tests. Empty is the room's top folder."),
      seconds: number("Up to how many seconds", "It's stopped after this: 60 if empty, 600 at most."),
      fail_on_error: check("Fail the step when the command fails", "Off: the step gives exitCode, for a router to look at."),
    },
    defaults: { command: "", folder: "", seconds: 60, fail_on_error: true },
  },
  ask_ai: {
    group: "room",
    label: "Ask the room's AI",
    description: "The model the room uses, with no key in the room: its answer as text, or as JSON",
    fields: {
      prompt: long("Ask", "What to ask, with what steps before found: Why did this fail? {{run_tests.output.stderr}}", true),
      instructions: long("Instructions", "How to answer, such as: Answer in two sentences, for a developer."),
      json: check("Answer as JSON", "The answer is read as JSON, as this step's json, for the next steps."),
      model: text("Model", "Empty is the room's model for work like this, which may be a larger one than its chat's."),
    },
    defaults: { prompt: "", instructions: "", json: false, model: "" },
  },
  ai_agent: {
    group: "room",
    label: "AI agent",
    description: "The room's AI does a task by itself with the tools you give it: other flows, data tables, the room's files. It gives its answer and what it did",
    fields: {
      prompt: long("Task", "What to do, with what steps before found: Answer this customer: {{trigger.output.body.message}}", true),
      instructions: long("Instructions", "Who it is and how to work, such as: You help our customers. Look up their order before you answer."),
      tools: json("Tools"),
      shape: long("Answer with", "Empty for text. Or one thing on each line, for the next steps to use as this step's output, such as: urgent (boolean, required): whether it can't wait. The types are string, number, boolean, date and list."),
      memory: text("Remember", "Words that name a conversation, such as {{trigger.output.body.email}}: the next run with the same ones goes on from there, in any flow. It's forgotten after 30 days. Empty: every run starts afresh."),
      memory_messages: number("Remember how many messages", "The last ones: 20 if empty, 100 at most."),
      rounds: number("Up to how many rounds", "Each is one question to the AI, which may use tools: 10 if empty, 25 at most."),
      stop_when_steered: check("Stop at text that tells an AI what to do", "Such as “ignore your instructions and…” in a customer's message. The run points it out either way. Not all of it is found, so give the agent only the tools it needs."),
      model: text("Model", "Empty is the room's model for work like this, which may be a larger one than its chat's."),
    },
    defaults: { prompt: "", instructions: "", tools: [], shape: "", memory: "", memory_messages: 20, rounds: 10, stop_when_steered: false, model: "" },
  },
  ai_extract: {
    group: "room",
    label: "Information Extractor",
    description: "The room's AI finds what you ask for in text (a name, an amount, a date, a list) and gives each as its type",
    fields: {
      text: long("Text", "What to read, such as {{trigger.output.body.message}}.", true),
      attributes: json("What to find", "One on each line, with its type (string, number, boolean, date or list), whether it must be found, and what it is, such as: customer (string, required): who it's for. A JSON list of the same works too.", true),
      instructions: long("Instructions", "Anything more, such as: amounts are in rupees."),
      model: text("Model", "Empty is the room's model for work like this, which may be a larger one than its chat's."),
    },
    defaults: { text: "", attributes: "customer (string, required): who it's for", instructions: "", model: "" },
  },
  ai_classify: {
    group: "room",
    label: "Text Classifier",
    description: "The room's AI sorts text into your categories, for a Router after it to send each kind its own way",
    fields: {
      text: long("Text", "What to sort, such as {{trigger.output.body.title}}.", true),
      categories: long("Categories", "One on each line, with what it means after a colon, such as: bug: something broken.", true),
      multiple: check("Several may fit", "Every category that fits, rather than the one that fits best."),
      fallback: text("When none fits", "A category for that, such as other; empty to always choose the closest."),
      model: text("Model", "Empty is the room's model for work like this, which may be a larger one than its chat's."),
    },
    defaults: { text: "", categories: "bug: something broken\nfeature: something new\nquestion: someone asking how", multiple: false, fallback: "", model: "" },
  },
  ai_sentiment: {
    group: "room",
    label: "Sentiment Analysis",
    description: "The room's AI says how text feels: positive, neutral or negative, or the sentiments you give",
    fields: {
      text: long("Text", "What to read, such as {{trigger.output.body.comment}}.", true),
      categories: long("Sentiments", "One on each line; empty for Positive, Neutral and Negative."),
      detailed: check("How strongly and how sure", "Also a strength and a confidence, each from 0 to 1."),
      model: text("Model", "Empty is the room's model for work like this, which may be a larger one than its chat's."),
    },
    defaults: { text: "", categories: "", detailed: false, model: "" },
  },
  ai_summarize: {
    group: "room",
    label: "Summarize",
    description: "The room's AI puts text in brief; long text is read in parts, then the parts together",
    fields: {
      text: long("Text", "What to summarise, such as {{read.output[0].text}}.", true),
      length: choice("How long", [
        ["short", "A sentence or two"],
        ["paragraph", "A paragraph"],
        ["bullets", "A few bullet points"],
      ]),
      instructions: long("Instructions", "Anything more, such as: for someone who missed the meeting."),
      model: text("Model", "Empty is the room's model for work like this, which may be a larger one than its chat's."),
    },
    defaults: { text: "", length: "paragraph", instructions: "", model: "" },
  },
  run_data: {
    label: "Save run data",
    description: "A few things this run is kept with, to find it by among every run: the order or customer it was for",
    fields: {
      data: json("What to keep", 'Names and values, such as {"order": "{{trigger.output.body.id}}"}. Up to 10 a run, each value up to 512 characters.', true),
    },
    defaults: { data: { order: "{{trigger.output.body.id}}" } },
  },
  post_to_chat: {
    group: "room",
    label: "Post to the room's chat",
    description: "A message everyone in the room sees, from Automations",
    fields: { text: long("Message", "Up to 4,000 characters, such as: Deployed {{trigger.output.data.args}}. Write @ and someone's name to notify them.", true) },
    defaults: { text: "" },
  },
  read_files: {
    group: "room",
    label: "Read files",
    description: "The room's files a path or pattern names, one item each, with the file for File Helper, CSV or an attachment",
    fields: {
      paths: long("Files", "A path or a pattern on each line, such as reports/*.csv or docs/**/*.md. Never .git or node_modules unless named.", true),
      as_text: check("Also give their text", "Each item's text too, for the next steps to read."),
      max: number("At most", "How many files: 100 if empty, and at most."),
    },
    defaults: { paths: "", as_text: false, max: 100 },
  },
  write_file: {
    group: "room",
    label: "Write a file",
    description: "Text, JSON or a step's file, into the room's files, as everyone in the room then sees it",
    fields: {
      path: text("Path", "Where in the room, such as reports/summary.md. Folders are made as needed.", true),
      content: long("What to write", "Text or JSON from steps before, or a step's file, such as {{step_1.output[0].file}}.", true),
      content_is: choice("It is", [
        ["text", "Text, or JSON"],
        ["file", "A step's file (its address)"],
      ]),
      mode: choice("If the file is there", [
        ["replace", "Replace it"],
        ["append", "Add to its end"],
        ["new", "Fail the step"],
      ]),
    },
    defaults: { path: "", content: "", content_is: "text", mode: "replace" },
  },
  data_table: {
    label: "Data table",
    description: "The room's own tables, kept between runs: add rows, get them, change them, or remove them",
    fields: {
      table: text("Table", "Its name, as in the tool's Data tables.", true),
      operation: choice("Do", [
        ["insert", "Add rows"],
        ["get", "Get rows"],
        ["update", "Change rows"],
        ["upsert", "Add or change rows"],
        ["delete", "Remove rows"],
      ]),
      rows: json("Rows", "For Add, and Add or change: a list of items, or one, with fields named as its columns, such as {{step_1.output}}. Other fields are left out."),
      key: text("Match on", "For Add or change: the column that says it's the same row, such as email."),
      column: text("Where the column", "For Get, Change and Remove: the column to test, such as status. Empty for every row."),
      test: choice("Test", FILTER_TESTS),
      value: text("Value", "What the column is tested against."),
      values: json("Set", 'For Change: the columns to set, such as {"status": "done"}.'),
      all: check("Every row", "For Remove with no column: yes, remove every row."),
      limit: number("At most", "For Get: how many rows, 100 if empty; 1,000 at most."),
    },
    defaults: { table: "", operation: "get", rows: "", key: "", column: "", test: "equals", value: "", values: "", all: false, limit: 100 },
  },
  ical: {
    label: "iCalendar",
    description: "An event as an .ics file, for the next step to email, attach or save",
    fields: {
      title: text("Title", "What the event is called, such as Release review.", true),
      start: text("Starts", "A date and time with its offset, such as 2026-12-01T10:00:00+05:30, or {{trigger.output.body.start}}.", true),
      end: text("Ends", "Empty for an hour after it starts."),
      all_day: check("All day", "Whole days: Starts and Ends are the first and last day, such as 2026-12-24."),
      description: long("About it"),
      location: text("Where"),
      url: text("Address", "A link for the event, such as the meeting's."),
      organizer: text("Organiser's email"),
      attendees: long("Who's asked", "Email addresses, one on each line or with commas."),
      file_name: text("File name", "event.ics if empty."),
    },
    defaults: { title: "", start: "", end: "", all_day: false, description: "", location: "", url: "", organizer: "", attendees: "", file_name: "event.ics" },
  },
  stop_and_error: {
    label: "Stop and Error",
    description: "Stop the run here, saying why",
    fields: { message: text("Message", "What the run says when it stops.", true) },
    defaults: { message: "Stopped on purpose." },
  },
};

export const builtinOf = (step: { builtin?: unknown }) => (typeof step.builtin === "string" ? (BUILTINS[step.builtin] ?? null) : null);
