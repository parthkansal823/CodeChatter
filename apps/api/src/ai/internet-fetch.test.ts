import { createServer, type RequestListener } from "node:http";
import { createServer as createSocketServer, type AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { AddressRefusedError, checkAddress, internetFetch, privateHosts } from "./internet-fetch.js";

const answers = (...addresses: string[]) => async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
const refused = (raw: string, resolve = answers("93.184.216.34"), hosts: string[] = []) => checkAddress(raw, hosts, resolve).then(() => null, (error: Error) => (error instanceof AddressRefusedError ? error.message : error));

describe("an address an organisation typed in", () => {
  it("connects to the public address that was checked", async () => {
    expect(await checkAddress("https://api.example.com/v1", [], answers("93.184.216.34"))).toEqual({ address: "93.184.216.34", family: 4 });
  });

  it("refuses ours: private, loopback, the cloud's metadata, and a name with one such answer", async () => {
    for (const address of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "192.168.1.1", "::1", "fd00::1"]) expect(await refused("https://api.example.com/v1", answers("93.184.216.34", address))).toMatch(/isn't on the public internet/);
    for (const host of ["localhost", "127.0.0.1", "[::1]", "10.1.2.3"]) expect(await refused(`https://${host}/v1`)).toMatch(/isn't on the public internet/);
  });

  it("needs https, so the key can't be read on the way", async () => {
    expect(await refused("http://api.example.com/v1")).toMatch(/has to start with https/);
  });

  it("lets through the hosts the server's owner named, and only those", async () => {
    const hosts = privateHosts(" litellm.internal, 10.0.0.5:8000 ,");
    expect(hosts).toEqual(["litellm.internal", "10.0.0.5:8000"]);
    expect(await checkAddress("http://litellm.internal:4000/v1", hosts)).toBeNull();
    expect(await checkAddress("http://10.0.0.5:8000/v1", hosts)).toBeNull();
    expect(await refused("https://10.0.0.5:9000/v1", undefined, hosts)).toMatch(/isn't on the public internet/);
  });
});

it("takes a named host with its usual port written out", async () => {
  expect(await checkAddress("https://litellm.internal/v1", ["litellm.internal:443"])).toBeNull();
  expect(await checkAddress("http://litellm.internal/v1", ["litellm.internal:80"])).toBeNull();
  await expect(checkAddress("http://litellm.internal/v1", ["litellm.internal:443"])).rejects.toThrow("https://");
});

describe("calling it", () => {
  let close = () => {};
  afterEach(() => close());
  async function server(answer: RequestListener) {
    const listening = createServer(answer);
    await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", resolve));
    close = () => void listening.close();
    const host = `127.0.0.1:${(listening.address() as AddressInfo).port}`;
    return { url: `http://${host}/v1/chat`, call: internetFetch([host]) };
  }

  it("sends the method, headers and body, and streams the answer", async () => {
    let seen: unknown;
    const { url, call } = await server((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk)).on("end", () => {
        seen = { method: req.method, authorization: req.headers.authorization, body };
        res.writeHead(200, { "content-type": "text/event-stream" }).write("one ");
        setTimeout(() => res.end("two"), 20);
      });
    });
    const answer = await call(url, { method: "POST", headers: { authorization: "Bearer k" }, body: '{"a":"é"}' });
    expect([answer.status, answer.headers.get("content-type"), await answer.text()]).toEqual([200, "text/event-stream", "one two"]);
    expect(seen).toEqual({ method: "POST", authorization: "Bearer k", body: '{"a":"é"}' });
  });

  it("doesn't follow a redirect, which would take the key along", async () => {
    const { url, call } = await server((_req, res) => res.writeHead(302, { location: "http://127.0.0.1:1/" }).end());
    expect((await call(url, { headers: { authorization: "Bearer k" } })).status).toBe(302);
  });

  it("refuses an answer that isn't HTTP, instead of failing where nobody can catch it", async () => {
    let raw = "";
    const listening = createSocketServer((socket) => void socket.on("error", () => {}).once("data", () => socket.end(raw, "latin1")));
    await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", resolve));
    close = () => void listening.close();
    const host = `127.0.0.1:${(listening.address() as AddressInfo).port}`;
    for (raw of ["HTTP/1.1 999 Odd\r\ncontent-length: 2\r\n\r\nhi", "HTTP/1.1 000 Odd\r\ncontent-length: 0\r\n\r\n", "HTTP/1.1 101 Switching\r\nupgrade: x\r\nconnection: upgrade\r\n\r\n"]) {
      await expect(internetFetch([host])(`http://${host}/v1`)).rejects.toThrow("wasn't one this server understands");
    }
    raw = "HTTP/1.1 200 caf\xe9\x01\r\ncontent-length: 2\r\n\r\nhi";
    expect(await (await internetFetch([host])(`http://${host}/v1`)).text()).toBe("hi");
  });

  it("hangs up on a server that goes on after an answer with no body, or goes silent", async () => {
    let closed = 0;
    const { url } = await server((req, res) => {
      res.on("close", () => (closed += 1));
      if (req.url!.endsWith("silent")) return void res.writeHead(200).write("begun");
      req.socket.write("HTTP/1.1 205 Reset\r\ntransfer-encoding: chunked\r\n\r\n5\r\nhello\r\n");
    });
    const call = internetFetch([new URL(url).host], undefined, 1000);
    expect((await call(url)).status).toBe(205);
    await expect.poll(() => closed).toBe(1);
    await expect((await call(`${url}/silent`)).text()).rejects.toThrow();
    await expect.poll(() => closed).toBe(2);
  });

  it("cuts off an answer that never ends", async () => {
    let closed = false;
    const { url, call } = await server((_req, res) => {
      const more = () => {
        while (!res.destroyed && res.write(Buffer.alloc(256 * 1024)));
      };
      res.writeHead(200).on("drain", more).on("close", () => (closed = true));
      more();
    });
    await expect((await call(url)).text()).rejects.toThrow("too long");
    await expect.poll(() => closed).toBe(true);
  });

  it("stops when it's told to, before the answer and during it", async () => {
    const { url, call } = await server((req, res) => (req.url!.endsWith("slow") ? undefined : res.writeHead(200).write("begun")));
    const before = new AbortController();
    setTimeout(() => before.abort(), 20);
    await expect(call(`${url}/slow`, { signal: before.signal })).rejects.toThrow();
    const during = new AbortController();
    const answer = await call(url, { signal: during.signal });
    setTimeout(() => during.abort(), 20);
    await expect(answer.text()).rejects.toThrow();
  });
});
