// The model behind Werk's tests (werk.e2e.mjs here, and the browser's): a stand-in on Ollama's port, so the API has to be set to Ollama and
// Ollama not running. A task with "TASK SOMETHING" in it plays plans.SOMETHING: the scripts it has Werk run, one after another, then what it
// says. It remembers what it was asked.
import { createServer } from "node:http";

/** `plans`: { NAME: { steps: [[title, script]], say } }. A task with FAILING in it is refused. */
export async function startWerkModel(plans) {
  const asked = [];
  const model = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (!req.url.endsWith("/chat/completions")) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ models: [] }));
      }
      const { messages, model: name } = JSON.parse(body);
      const words = JSON.stringify(messages.findLast((message) => message.role === "user")?.content ?? "");
      const all = JSON.stringify(messages);
      asked.push({ name, all });
      // The last one named: the tasks before it are told again as context.
      const word = [...words.matchAll(/TASK ([A-Z]+)/g)].at(-1)?.[1];
      if (word === "FAILING") {
        res.writeHead(400, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "This model can't do that." } }));
      }
      const plan = plans[word] ?? { steps: [], say: "Nothing to do." };
      const done = messages.filter((message) => message.role === "tool").length;
      const step = plan.steps[done];
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (value) => res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: name, ...value })}\n\n`);
      if (step) {
        chunk({ choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call-${done}`, type: "function", function: { name: "run_script", arguments: JSON.stringify({ title: step[0], code: step[1] }) } }] }, finish_reason: null }] });
        chunk({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
      } else {
        chunk({ choices: [{ index: 0, delta: { role: "assistant", content: plan.say }, finish_reason: null }] });
        chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
      }
      chunk({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 } });
      res.end("data: [DONE]\n\n");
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
