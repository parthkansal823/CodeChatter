import { verifyServiceToken } from "@codechatter/auth/service-token";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { StoredFiles } from "./stored-files.js";

const secret = "a secret that is long enough for a test";
const SHA = "ab".repeat(32);
let close = () => {};
afterEach(() => close());

/** An API that gives these answers in turn, then the last one again. */
async function api(...answers: Array<[status: number, body?: Buffer]>) {
  const asked: Array<{ method?: string; path?: string; sub?: string; type?: string; body: Buffer }> = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const sub = verifyServiceToken(secret, (req.headers.authorization ?? "").replace("Bearer ", ""), "api")?.sub;
      asked.push({ method: req.method, path: req.url, sub, type: req.headers["x-file-type"] as string | undefined, body: Buffer.concat(chunks) });
      const [status, body] = answers[Math.min(asked.length, answers.length) - 1]!;
      res.writeHead(status).end(body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  close = () => void server.close();
  return { asked, files: new StoredFiles({ apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, secret }, "AAAAAA", [1, 1]) };
}

describe("a room's binary files, from the API", () => {
  it("reads one with a token for that room's files", async () => {
    const { asked, files } = await api([200, Buffer.from([0, 1, 255])]);
    expect(await files.get(SHA)).toEqual(Buffer.from([0, 1, 255]));
    expect(asked).toEqual([{ method: "GET", path: `/api/internal/rooms/AAAAAA/files/${SHA}`, sub: "files:AAAAAA", type: undefined, body: Buffer.alloc(0) }]);
  });

  it("tells one that's missing from a server that keeps none", async () => {
    expect(await (await api([404])).files.get(SHA)).toBeNull();
    close();
    const none = await api([501]);
    expect(await none.files.get(SHA)).toBe("not kept");
    expect(await none.files.put({ sha256: SHA, size: 1, type: "image/png" }, Buffer.from("a"))).toBe(false);
  });

  it("sends one with its type", async () => {
    const { asked, files } = await api([204]);
    expect(await files.put({ sha256: SHA, size: 3, type: "image/png" }, Buffer.from("abc"))).toBe(true);
    expect(asked).toMatchObject([{ method: "PUT", type: "image/png", body: Buffer.from("abc") }]);
  });

  it("asks again while the API is starting, and not when it's refused", async () => {
    const starting = await api([502], [503], [200, Buffer.from("here")]);
    expect(await starting.files.get(SHA)).toEqual(Buffer.from("here"));
    close();
    const down = await api([500]);
    await expect(down.files.get(SHA)).rejects.toThrow("answered 500");
    expect(down.asked).toHaveLength(3);
    close();
    const refused = await api([401]);
    await expect(refused.files.get(SHA)).rejects.toThrow("answered 401");
    expect(refused.asked).toHaveLength(1);
  });

  it("asks for eight at a time", async () => {
    const { asked, files } = await api([200, Buffer.from("x")]);
    expect((await Promise.all(Array.from({ length: 30 }, () => files.get(SHA)))).every(Buffer.isBuffer)).toBe(true);
    expect(asked).toHaveLength(30);
  });
});
