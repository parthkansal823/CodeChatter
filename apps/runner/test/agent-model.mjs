// The model behind the AI agent step's tests (automation-agent.e2e.mjs here, and the browser's): a stand-in on Ollama's port, so the API has to be set to
// Ollama and Ollama not running. A task with "TASK SOMETHING" in it plays plans.SOMETHING(results, tools): `results` is what its tools have given so far,
// `tools` the names it's offered; it gives { use: [[tool, input], …] } or { say }. It remembers what it was asked.
import { createServer } from "node:http";

/** What it says it has: the models this server is set up for, the one for automations among them. */
const MODELS = [process.env.AI_MODEL, process.env.AI_TASK_MODEL].filter(Boolean);

export async function startAgentModel(plans) {
  const asked = [];
  const model = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (!req.url.endsWith("/chat/completions")) return res.end(JSON.stringify({ models: MODELS.map((name) => ({ name, model: name })) }));
      const { messages, model: name, tools = [], stream } = JSON.parse(body);
      const last = messages.findLastIndex((message) => message.role === "user" && /TASK [A-Z]+/.test(String(message.content)));
      const word = /TASK ([A-Z]+)/.exec(String(messages[last]?.content))?.[1];
      asked.push({ word, name, messages, tools, all: body });
      const results = messages.slice(last + 1).filter((message) => message.role === "tool").map((message) => String(message.content));
      const offered = tools.map((tool) => tool.function.name);
      const { use = [], say = "" } = plans[word]?.(results, offered) ?? { say: "Nothing to do." };
      const calls = use.map(([tool, input], at) => ({ index: at, id: `call-${results.length}-${at}`, type: "function", function: { name: tool, arguments: typeof input === "string" ? input : JSON.stringify(input) } }));
      const message = { role: "assistant", content: say, ...(calls.length > 0 && { tool_calls: calls }) };
      const finish_reason = calls.length > 0 ? "tool_calls" : "stop";
      const usage = { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 };
      if (!stream) return res.end(JSON.stringify({ id: "1", object: "chat.completion", model: name, choices: [{ index: 0, message, finish_reason }], usage }));
      res.setHeader("content-type", "text/event-stream");
      for (const value of [{ choices: [{ index: 0, delta: message, finish_reason }] }, { choices: [], usage }]) res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: name, ...value })}\n\n`);
      return res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve, reject) => {
    model.once("error", () => reject(new Error("Something is on port 11434 (Ollama?). This test puts its own model there: stop it first.")));
    model.listen(11434, resolve);
  });
  return {
    asked,
    close: () => {
      model.close();
      model.closeAllConnections();
    },
  };
}
