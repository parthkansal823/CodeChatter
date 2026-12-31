import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";

import { passBothWays, passOn } from "./pass-on.js";

const MB = 1024 * 1024;
const servers: WebSocketServer[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    for (const client of server.clients) client.terminate();
    server.close();
  }
});

/** A connection from both ends: [who opened it, who took it]. */
async function connection(): Promise<[WebSocket, WebSocket]> {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  servers.push(server);
  await once(server, "listening");
  const opened = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const [taken] = (await once(server, "connection")) as [WebSocket];
  await once(opened, "open");
  return [opened, taken];
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("passing a program's output on to a browser", () => {
  it("waits for a browser that isn't reading, and loses nothing", async () => {
    const [browser, client] = await connection();
    const [upstream, runner] = await connection();
    let read = 0;
    browser.on("message", (data: Buffer) => (read += data.length));
    browser.pause();
    passOn(upstream, client);
    const most = 60 * MB;
    let sent = 0;
    // The runner sends as much as it can without piling up at its own end.
    const sending = setInterval(() => {
      while (sent < most && runner.bufferedAmount < MB) {
        runner.send(Buffer.alloc(64 * 1024, "y"));
        sent += 64 * 1024;
      }
    }, 1);
    await sleep(1200);
    expect(client.bufferedAmount).toBeLessThan(3 * MB);
    expect(sent).toBeLessThan(40 * MB);
    browser.resume();
    for (let i = 0; i < 200 && read < most; i++) await sleep(50);
    clearInterval(sending);
    expect(read).toBe(most);
  }, 20_000);

  it("passes text on as text, and bytes as bytes", async () => {
    const [browser, client] = await connection();
    const [upstream, runner] = await connection();
    passOn(upstream, client);
    const got: Array<[string, boolean]> = [];
    browser.on("message", (data: Buffer, binary) => got.push([data.toString(), binary]));
    runner.send("words");
    runner.send(Buffer.from("bytes"));
    for (let i = 0; i < 40 && got.length < 2; i++) await sleep(10);
    expect(got).toEqual([["words", false], ["bytes", true]]);
  });

  it("hears that the other end has gone while it's held back", async () => {
    const [browser, client] = await connection();
    const [upstream, runner] = await connection();
    browser.pause();
    passOn(upstream, client);
    for (let i = 0; i < 400; i++) runner.send(Buffer.alloc(64 * 1024));
    for (let i = 0; i < 100 && !upstream.isPaused; i++) await sleep(10);
    expect(upstream.isPaused).toBe(true);
    client.terminate();
    const closed = once(upstream, "close");
    upstream.close();
    await closed;
  }, 10_000);
});

describe("a browser and the runner, both ways", () => {
  it("keeps what's typed before the runner is there, and what comes after someone's rights are gone doesn't get through", async () => {
    const [browser, client] = await connection();
    const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    servers.push(server);
    await once(server, "listening");
    const upstream = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const got: string[] = [];
    server.on("connection", (runner) => {
      runner.on("message", (data) => got.push(data.toString()));
      runner.send("ready");
    });
    const heard = once(browser, "message");
    passBothWays(client, upstream);
    browser.send("typed at once");
    expect(String((await heard)[0])).toBe("ready");
    for (let i = 0; i < 40 && !got.length; i++) await sleep(10);
    expect(got).toEqual(["typed at once"]);
    client.close(4205, "Your access changed.");
    browser.send("typed after");
    await sleep(100);
    expect(got).toEqual(["typed at once"]);
  });
});
