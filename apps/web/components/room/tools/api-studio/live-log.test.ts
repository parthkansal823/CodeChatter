import assert from "node:assert/strict";
import { test } from "node:test";

import { eventReader, filterLog, LiveLog, LOG_ENTRIES } from "./live-log";
import { withoutSecrets } from "./local-store";

test("an event stream's text becomes events as each one ends", () => {
  const log = new LiveLog();
  const read = eventReader(log);
  read('id: 1\nevent: price\ndata: {"n":');
  log.draw();
  assert.equal(log.snapshot().entries.length, 0);
  read('1}\n\ndata: héllo\n\n: a comment\n\n');
  log.draw();
  assert.deepEqual(log.snapshot().entries.map(({ kind, event, id, text, size }) => ({ kind, event, id, text, size })), [
    { kind: "in", event: "price", id: "1", text: '{"n":1}', size: 7 },
    // The id stays for the events after it, as in a browser.
    { kind: "in", event: "message", id: "1", text: "héllo", size: 6 },
  ]);
  assert.deepEqual(log.snapshot().totals, { in: 2, out: 0, bytesIn: 13, bytesOut: 0 });
});

test("the oldest go when there are too many or they're too big, and are counted; Clear starts again", () => {
  const log = new LiveLog();
  for (let i = 1; i <= LOG_ENTRIES + 5; i++) log.add({ kind: "in", text: String(i) });
  log.draw();
  assert.equal(log.snapshot().entries.length, LOG_ENTRIES);
  assert.equal(log.snapshot().entries[0]!.text, "6");
  assert.equal(log.snapshot().dropped, 5);
  assert.equal(log.snapshot().totals.in, LOG_ENTRIES + 5);
  log.clear();
  assert.deepEqual(log.snapshot(), { entries: [], dropped: 0, totals: { in: 0, out: 0, bytesIn: 0, bytesOut: 0 } });
  for (let i = 0; i < 7; i++) log.add({ kind: "in", text: "x".repeat(1024 * 1024) });
  log.draw();
  assert.equal(log.snapshot().entries.length, 5);
});

test("a burst is drawn once, not once for each message", async () => {
  const log = new LiveLog();
  let drawn = 0;
  log.subscribe(() => drawn++);
  for (let i = 0; i < 500; i++) log.add({ kind: "out", text: "x" });
  assert.equal(drawn, 0);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(drawn, 1);
  assert.equal(log.snapshot().entries.length, 500);
});

test("filtering looks at the text, the event's name and its id, and which way it went", () => {
  const log = new LiveLog();
  log.add({ kind: "out", text: "Subscribe BTC" });
  log.add({ kind: "in", text: "ok", event: "subscribed", id: "a7" });
  log.add({ kind: "note", text: "a note" });
  log.draw();
  const texts = (text: string, kind: "all" | "in" | "out" = "all") => filterLog(log.snapshot().entries, { text, kind }).map((entry) => entry.text);
  assert.deepEqual(texts(""), ["Subscribe BTC", "ok", "a note"]);
  assert.deepEqual(texts(" SUBSCRIBE"), ["Subscribe BTC", "ok"]);
  assert.deepEqual(texts("a7"), ["ok"]);
  assert.deepEqual(texts("", "out"), ["Subscribe BTC"]);
  assert.deepEqual(texts("subscribe", "in"), ["ok"]);
});

test("a secret's value goes back to its name before a message is shared", () => {
  const variable = (key: string, value: string, secret: boolean) => ({ id: key, key, value, secret, enabled: true });
  const env = { id: "e", name: "Env", order: 1, variables: [variable("host", "example.test", false), variable("token", "", true), variable("pin", "", true)] };
  const mine = { token: "s3cret-value", long: "s3cret-value-and-more", pin: "12", host: "mine.test" };
  assert.equal(withoutSecrets('{"auth":"s3cret-value","x":"s3cret-value-and-more","host":"example.test"}', env, mine), '{"auth":"{{token}}","x":"{{long}}","host":"example.test"}');
  // Too short to be told from ordinary text.
  assert.equal(withoutSecrets("12 apples", env, mine), "12 apples");
});
