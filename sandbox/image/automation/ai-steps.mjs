/**
 * n8n's AI chains as built-in steps, on the room's own AI (its gateway, so no key in the room): Information Extractor, Text Classifier, Sentiment
 * Analysis and Summarization. Each asks for JSON where it needs a shape, checks what comes back, and asks once more, saying what was wrong, before it
 * fails the step. The model is reached through `chat(messages)` (builtins.mjs gives the gateway's), so this file has no network of its own and its
 * tests use a stand-in.
 */

export const MOST_TEXT = 100_000;
/** How much text one summary reads at once; longer text is summarised in parts, then the parts together (n8n's map-reduce). */
export const CHUNK_CHARACTERS = 12_000;
const ATTRIBUTE_TYPES = ["string", "number", "boolean", "date", "list"];
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/;

/** The JSON in a model's answer: a fenced block, the whole answer, or the first object or list in it. */
export function jsonIn(text) {
  const answer = String(text ?? "").trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(answer);
  const candidates = [fenced?.[1], answer];
  const start = answer.search(/[[{]/);
  if (start >= 0) candidates.push(answer.slice(start, Math.max(answer.lastIndexOf("}"), answer.lastIndexOf("]")) + 1));
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // The next one.
    }
  }
  throw new Error("its answer isn't JSON.");
}

const textOf = (value, what = "Text") => {
  const text = typeof value === "string" ? value : value === undefined || value === null ? "" : JSON.stringify(value);
  if (!text.trim()) throw new Error(`${what} is empty: give it something to read, such as {{trigger.output.body.text}}.`);
  return text.slice(0, MOST_TEXT);
};

/** A list given as JSON, as a list, or as lines ("name: what it means", or "amount (number, required): what it means"). */
export function listOf(value) {
  if (Array.isArray(value)) return value;
  const text = String(value ?? "").trim();
  if (!text) return [];
  if (text.startsWith("[")) return JSON.parse(text);
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const at = line.indexOf(":");
    const said = at < 0 ? { name: line } : { name: line.slice(0, at).trim(), description: line.slice(at + 1).trim() };
    // Only words that mean something here: a category can be called "billing (old)".
    const [, name, words] = /^(.*\S)\s*\(([a-z, ]+)\)$/i.exec(said.name) ?? [];
    const marks = (words ?? "").toLowerCase().split(",").map((word) => word.trim());
    if (!name || !marks.every((word) => ATTRIBUTE_TYPES.includes(word) || word === "required" || word === "optional")) return said;
    return { ...said, name, type: marks.find((word) => ATTRIBUTE_TYPES.includes(word)), required: marks.includes("required") };
  });
}

/** Asks, reads JSON from the answer, checks it; once more if it's wrong, saying why. */
export async function askForJson(chat, messages, check) {
  let answer = await chat(messages);
  for (let attempt = 1; ; attempt++) {
    let value;
    let problem;
    try {
      value = jsonIn(answer.text);
      problem = check(value);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    if (!problem) return { value, answer };
    if (attempt === 2) throw new Error(`The AI's answer didn't fit, twice: ${problem}`);
    answer = await chat([...messages, { role: "assistant", content: answer.text }, { role: "user", content: `That isn't right: ${problem} Answer again, with the JSON only.` }]);
  }
}

/** An attribute's value as its type has it, or what's wrong with it. */
export function valueAs(attribute, value) {
  if (value === null || value === undefined || value === "") return { value: null };
  switch (attribute.type) {
    case "number": {
      const number = typeof value === "number" ? value : Number(String(value).replace(/,/g, ""));
      return Number.isFinite(number) ? { value: number } : { problem: `${attribute.name} should be a number.` };
    }
    case "boolean":
      if (typeof value === "boolean") return { value };
      if (/^(true|yes)$/i.test(String(value))) return { value: true };
      if (/^(false|no)$/i.test(String(value))) return { value: false };
      return { problem: `${attribute.name} should be true or false.` };
    case "date": {
      const at = new Date(String(value));
      return Number.isNaN(at.getTime()) ? { problem: `${attribute.name} should be a date, such as 2026-12-01.` } : { value: String(value).length <= 10 ? at.toISOString().slice(0, 10) : at.toISOString() };
    }
    case "list":
      return Array.isArray(value) ? { value: value.map((each) => (typeof each === "string" ? each : JSON.stringify(each))) } : { problem: `${attribute.name} should be a list.` };
    default:
      return { value: typeof value === "string" ? value : JSON.stringify(value) };
  }
}

/** The attributes to extract, checked: a name, a type (string, number, boolean, date, list), what it is, and whether it must be found. */
export function attributesOf(value) {
  const list = listOf(value);
  if (!list.length) throw new Error("Say what to extract: attributes, each with a name and what it is.");
  if (list.length > 50) throw new Error("Up to 50 attributes.");
  const seen = new Set();
  return list.map((each) => {
    const name = String(each?.name ?? "").trim();
    if (!NAME.test(name)) throw new Error(`${name || "An attribute"} isn't a name: letters, numbers and _, starting with a letter.`);
    if (seen.has(name)) throw new Error(`There are two attributes called ${name}.`);
    seen.add(name);
    const type = ATTRIBUTE_TYPES.includes(each?.type) ? each.type : "string";
    return { name, type, description: String(each?.description ?? "").slice(0, 500), required: each?.required === true || each?.required === "true" };
  });
}

/** Information Extractor: the attributes found in the text, each as its type has it; a required one not found fails the step. */
export async function extract(chat, inputs) {
  const text = textOf(inputs.text);
  const attributes = attributesOf(inputs.attributes);
  const shape = attributes.map((each) => `- ${each.name} (${each.type === "list" ? "a list of text" : each.type}${each.required ? ", required" : ", null if it isn't there"}): ${each.description || "as its name says"}`).join("\n");
  const messages = [
    { role: "system", content: `You extract information from text. Answer with one JSON object and nothing else, with exactly these keys:\n${shape}\nDates as YYYY-MM-DD, or ISO 8601 with a time. Never guess what the text doesn't say: use null.${inputs.instructions ? `\n\n${String(inputs.instructions).slice(0, 2000)}` : ""}` },
    { role: "user", content: text },
  ];
  let output = {};
  const { answer } = await askForJson(chat, messages, (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return "it should be one JSON object.";
    const read = {};
    for (const attribute of attributes) {
      const got = valueAs(attribute, value[attribute.name]);
      if ("problem" in got) return got.problem;
      if (attribute.required && got.value === null) return `${attribute.name} is required, and it's missing.`;
      read[attribute.name] = got.value;
    }
    output = read;
    return null;
  });
  return { output, model: answer.model ?? null };
}

/** Text Classifier: which of the categories the text is (several, when allowed), or the fallback when none fits. */
export async function classify(chat, inputs) {
  const text = textOf(inputs.text);
  const categories = listOf(inputs.categories).map((each) => ({ name: String(each?.name ?? each ?? "").trim(), description: String(each?.description ?? "").slice(0, 500) })).filter((each) => each.name);
  if (categories.length < 2) throw new Error("Give at least two categories, one on each line, such as: bug: something broken.");
  const several = inputs.multiple === true || inputs.multiple === "true";
  const fallback = String(inputs.fallback ?? "").trim();
  const names = categories.map((each) => each.name);
  const allowed = fallback ? [...names, fallback] : names;
  const messages = [
    {
      role: "system",
      content: `You sort text into categories. The categories:\n${categories.map((each) => `- ${each.name}${each.description ? `: ${each.description}` : ""}`).join("\n")}\n${fallback ? `If none fits, use "${fallback}".\n` : "Choose the closest one.\n"}Answer with JSON only: {"categories": [${several ? "every category that fits" : "exactly one category"}], "reason": "a short reason"}.`,
    },
    { role: "user", content: text },
  ];
  let chosen = [];
  let reason = "";
  const { answer } = await askForJson(chat, messages, (value) => {
    const list = Array.isArray(value?.categories) ? value.categories.map(String) : typeof value?.category === "string" ? [value.category] : null;
    if (!list || !list.length) return "it should say the categories, as a list.";
    const unknown = list.find((each) => !allowed.some((name) => name.toLowerCase() === each.toLowerCase()));
    if (unknown) return `${unknown} isn't one of the categories (${allowed.join(", ")}).`;
    if (!several && list.length > 1) return "exactly one category, please.";
    chosen = [...new Set(list.map((each) => allowed.find((name) => name.toLowerCase() === each.toLowerCase())))];
    reason = String(value.reason ?? "").slice(0, 500);
    return null;
  });
  return { category: chosen[0], categories: chosen, reason, model: answer.model ?? null };
}

/** Sentiment Analysis: one of the sentiments (Positive, Neutral, Negative unless others are given), and, when asked, how strongly and how sure. */
export async function sentiment(chat, inputs) {
  const text = textOf(inputs.text);
  const given = listOf(inputs.categories).map((each) => String(each?.name ?? each ?? "").trim()).filter(Boolean);
  const categories = given.length >= 2 ? given : ["Positive", "Neutral", "Negative"];
  const detailed = inputs.detailed === true || inputs.detailed === "true";
  const messages = [
    { role: "system", content: `You judge the sentiment of text: one of ${categories.join(", ")}. Answer with JSON only: {"sentiment": "..."${detailed ? ', "strength": a number from 0 to 1, "confidence": a number from 0 to 1' : ""}}.` },
    { role: "user", content: text },
  ];
  let result = {};
  const { answer } = await askForJson(chat, messages, (value) => {
    const found = categories.find((each) => each.toLowerCase() === String(value?.sentiment ?? "").toLowerCase());
    if (!found) return `the sentiment should be one of ${categories.join(", ")}.`;
    result = { sentiment: found };
    if (detailed) {
      for (const key of ["strength", "confidence"]) {
        const number = Number(value[key]);
        if (!Number.isFinite(number) || number < 0 || number > 1) return `${key} should be a number from 0 to 1.`;
        result[key] = number;
      }
    }
    return null;
  });
  return { ...result, model: answer.model ?? null };
}

/** Text split into parts of at most `size` characters, at paragraph ends where it can, else at line or sentence ends, else anywhere. */
export function chunksOf(text, size = CHUNK_CHARACTERS) {
  const parts = [];
  let rest = text;
  while (rest.length > size) {
    const window = rest.slice(0, size);
    const cut = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf("\n"), window.lastIndexOf(". ")) + 1;
    const at = cut > size / 2 ? cut : size;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at);
  }
  if (rest.trim()) parts.push(rest.trim());
  return parts;
}

const LENGTHS = { short: "in one or two sentences", paragraph: "in one paragraph", bullets: "as a few short bullet points, each starting with - " };

/** Summarization: the text in brief, as long as asked; longer text in parts, then the parts' summaries together. */
export async function summarize(chat, inputs) {
  const text = textOf(inputs.text);
  const how = LENGTHS[inputs.length] ?? LENGTHS.paragraph;
  const extra = inputs.instructions ? ` ${String(inputs.instructions).slice(0, 2000)}` : "";
  const once = async (body, what) => {
    const answer = await chat([
      { role: "system", content: `You summarise ${what} ${how}, keeping names, numbers and decisions. Answer with the summary only.${extra}` },
      { role: "user", content: body },
    ]);
    return { text: String(answer.text ?? "").trim(), model: answer.model ?? null };
  };
  const parts = chunksOf(text);
  if (parts.length === 1) {
    const done = await once(text, "text");
    return { summary: done.text, parts: 1, model: done.model };
  }
  const summaries = [];
  for (const part of parts) summaries.push((await once(part, "one part of a longer text")).text);
  const done = await once(summaries.map((each, at) => `Part ${at + 1}:\n${each}`).join("\n\n"), "the summaries of a text's parts, together,");
  return { summary: done.text, parts: parts.length, model: done.model };
}
