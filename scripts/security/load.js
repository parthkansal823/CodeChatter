// What k6 does to the API (running-app.mjs load): many people at once, in one throwaway room. `readers` say how fast it stays; the rest all want the
// same thing at the same moment, and running-app.mjs counts what's there afterwards: that's where two at once would show.
import { check } from "k6";
import http from "k6/http";
import { Counter } from "k6/metrics";

const { API, ROOM, COOKIE, TOKEN, ORIGIN, MARK } = __ENV;
const person = { headers: { Cookie: COOKIE, Origin: ORIGIN, "Content-Type": "application/json" } };
const agent = { headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" } };
const done = new Counter("done");
const refused = new Counter("refused");
const broke = new Counter("broke");

const atOnce = (exec, vus, iterations, startTime) => ({ executor: "per-vu-iterations", exec, vus, iterations, startTime, maxDuration: "40s" });
export const options = {
  scenarios: {
    readers: { executor: "constant-vus", exec: "readers", vus: 40, duration: "12s" },
    chatters: atOnce("chatters", 10, 20, "13s"),
    counters: atOnce("counters", 8, 5, "13s"),
    agents: atOnce("agents", 30, 1, "13s"),
    variables: atOnce("variables", 30, 1, "13s"),
    triggers: atOnce("triggers", 12, 1, "13s"),
  },
  thresholds: { "http_req_duration{scenario:readers}": ["p(95)<1500"], "http_req_failed{scenario:readers}": ["rate==0"], broke: ["count==0"] },
};

/** What came of a request that may be refused because someone was first: never the server's own error. */
function note(answer, what) {
  if (answer.status >= 200 && answer.status < 300) done.add(1, { what });
  else if (answer.status === 409) refused.add(1, { what });
  else {
    broke.add(1, { what });
    console.error(`${what}: ${answer.status} ${String(answer.body).slice(0, 200)}`);
  }
  return answer;
}

const PAGES = [`/api/rooms/${ROOM}`, `/api/rooms/${ROOM}/messages`, `/api/rooms/${ROOM}/messages/search?q=hello`, "/api/rooms", "/api/me/notifications", "/api/rooms/explore?q=team"];
export function readers() {
  const answer = http.get(`${API}${PAGES[(__VU + __ITER) % PAGES.length]}`, { ...person, tags: { name: "read" } });
  if (!check(answer, { "a page's data came": (it) => it.status === 200 })) console.error(`read: ${answer.status} ${String(answer.body).slice(0, 200)}`);
}

/** Every message once. */
export const chatters = () => note(http.post(`${API}/api/v1/rooms/${ROOM}/messages`, JSON.stringify({ text: `${MARK} ${__VU}-${__ITER}` }), agent), "chat");

/** A number in a file, one more each time. A change says which version it was made on, so nobody's is written over. */
export function counters() {
  const file = `${API}/api/v1/rooms/${ROOM}/files`;
  for (let tries = 0; tries < 200; tries += 1) {
    const [now] = http.post(`${file}/read`, JSON.stringify({ paths: ["count.txt"] }), agent).json("files");
    const answer = http.post(`${file}/change`, JSON.stringify({ write: [{ path: "count.txt", content: String(Number(now.content) + 1), was: now.version }] }), agent);
    if (answer.status !== 409) return void note(answer, "count");
  }
  broke.add(1, { what: "count" });
}

/** Thirty agents for one person, who may have twenty. */
export const agents = () => note(http.post(`${API}/api/me/agents`, JSON.stringify({ name: MARK, access: "read", rooms: [ROOM], days: 7 }), person), "agent");

/** Thirty variables, all kept in the same place. */
export const variables = () => note(http.put(`${API}/api/rooms/${ROOM}/automations/variables/V${__VU}`, JSON.stringify({ value: String(__VU) }), person), "variable");

/** The same flow turned on by twelve people. */
export const triggers = () => note(http.post(`${API}/api/rooms/${ROOM}/automations/triggers`, JSON.stringify({ kind: "webhook", flowId: "flow_load", path: "automations/load.flow.json", respond: "now" }), person), "trigger");

export function handleSummary({ metrics }) {
  const read = metrics["http_req_duration{scenario:readers}"].values;
  const all = metrics.http_reqs.values;
  const total = (name) => (metrics[name] ? metrics[name].values.count : 0);
  return { stdout: `K6 ${JSON.stringify({ requests: all.count, reads: { middle: Math.round(read.med), p95: Math.round(read["p(95)"]), slowest: Math.round(read.max) }, done: total("done"), refused: total("refused"), broke: total("broke") })}\n` };
}
