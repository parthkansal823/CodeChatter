import { describe, expect, it } from "vitest";

import { baseName, formBoundary, multipartPieces, parseMultipartText, readSendFrame, sendFrameHead, sentTypeForName, type SentPart } from "./multipart.js";
import { emptyAuth, emptyBody, resolveRequest, type FormField, type RequestSpec } from "./request.js";
import type { HttpSendInput } from "./send.js";

const bytesOf = async (parts: SentPart[], boundary: string) => new Uint8Array(await new Blob(multipartPieces(parts, boundary)).arrayBuffer());
const spec = (form: FormField[], extra: Partial<RequestSpec> = {}): RequestSpec => ({ method: "POST", url: "https://x.dev/up", headers: [], auth: emptyAuth(), body: { ...emptyBody(), mode: "multipart", form }, ...extra });
const values: Record<string, string> = { who: "Ada", secret: "s3cret" };
const lookup = (name: string) => values[name];

describe("a multipart form", () => {
  it("becomes parts: variables filled in, rows that are off left out, files by where they are", () => {
    const { input, parts, missing, problems } = resolveRequest(
      spec([
        { key: "name", value: "{{who}}", enabled: true },
        { key: "off", value: "{{never}}", enabled: false },
        { key: "", value: "no name", enabled: true },
        { id: "r1", key: "photo", value: "", enabled: true, kind: "file", fileName: "cat.png" },
        { id: "r2", key: "data", value: "", enabled: true, kind: "file", fileName: "data/a.csv", fileId: "f1", contentType: "text/{{who}}" },
      ]),
      lookup,
    );
    expect(parts).toEqual([
      { name: "name", value: "Ada" },
      { name: "photo", file: { rowId: "r1", fileId: undefined, fileName: "cat.png" } },
      { name: "data", file: { rowId: "r2", fileId: "f1", fileName: "data/a.csv" }, contentType: "text/Ada" },
    ]);
    expect(input).toMatchObject({ body: null, headers: [] });
    expect([missing, problems]).toEqual([[], []]);
  });

  it("asks for a file that hasn't been chosen, unless its field is off", () => {
    const field: FormField = { key: "photo", value: "", enabled: true, kind: "file" };
    expect(resolveRequest(spec([field]), lookup).problems).toEqual(['Choose a file for "photo", or turn that field off.']);
    expect(resolveRequest(spec([{ ...field, enabled: false }]), lookup).problems).toEqual([]);
  });

  it("drops a multipart type typed by hand, whose boundary can't be right, and keeps any other", () => {
    const typed = (value: string) => resolveRequest(spec([], { headers: [{ key: "content-type", value, enabled: true }] }), lookup).input.headers;
    expect(typed("multipart/form-data; boundary=x")).toEqual([]);
    expect(typed("application/json")).toEqual([{ name: "content-type", value: "application/json" }]);
  });

  it("has no body for HEAD, and its files stay out of a URL-encoded form", () => {
    expect(resolveRequest(spec([{ key: "a", value: "1", enabled: true }], { method: "HEAD" }), lookup).parts).toBeNull();
    const both = spec([{ key: "a", value: "1", enabled: true }, { key: "f", value: "", enabled: true, kind: "file", fileName: "x" }]);
    expect(resolveRequest({ ...both, body: { ...both.body, mode: "form" } }, lookup).input.body).toBe("a=1");
  });

  it("is written byte for byte, and a real parser reads it back", async () => {
    const binary = new Uint8Array([0, 255, 13, 10, 45, 45, 1]);
    const boundary = formBoundary();
    const body = await bytesOf(
      [
        { name: "na\"me\r\nX: y", bytes: "two\r\nlines, é" },
        { name: "meta", bytes: '{"a":1}', contentType: "application/json\r\nX-Evil: 1" },
        { name: "pic", fileName: 'c"at\n.png', contentType: "image/png", bytes: new Blob([binary]) },
      ],
      boundary,
    );
    const text = new TextDecoder("latin1").decode(body);
    expect(text).toContain('name="na%22me%0D%0AX: y"\r\n\r\n');
    expect(text).not.toContain("\r\nX-Evil");
    const read = await new Response(body, { headers: { "content-type": `multipart/form-data; boundary=${boundary}` } }).formData();
    expect(read.get('na"me\r\nX: y')).toBe("two\r\nlines, é");
    const file = read.get("pic") as File;
    expect([file.type, new Uint8Array(await file.arrayBuffer())]).toEqual(["image/png", binary]);
  });

  it("has a boundary nobody could guess", () => {
    const some = new Set(Array.from({ length: 50 }, formBoundary));
    expect(some.size).toBe(50);
    expect([...some].every((one) => /^[-0-9A-Za-z]{30,70}$/.test(one))).toBe(true);
  });

  it("knows the types of text files too, and keeps only a path's last part", () => {
    expect(["a.csv", "b.JSON", "c.png", "d", "e.weird"].map(sentTypeForName)).toEqual(["text/csv", "application/json", "image/png", "application/octet-stream", "application/octet-stream"]);
    expect(["C:\\Users\\ada\\cat.png", "/home/ada/x/cat.png", "cat.png"].map(baseName)).toEqual(["cat.png", "cat.png", "cat.png"]);
  });
});

describe("parseMultipartText", () => {
  it("reads fields and their types, and files by name", () => {
    const body = '--b\r\nContent-Disposition: form-data; name="a"\r\n\r\n--not the end\r\n--b\r\nContent-Disposition: form-data; name="j"\r\nContent-Type: application/json\r\n\r\n{}\r\n--b\r\nContent-Disposition: form-data; name="f"; filename="C:\\\\x\\\\p.png"\r\nContent-Type: image/png\r\n\r\n\r\n--b--\r\n';
    expect(parseMultipartText(body, "multipart/form-data; boundary=b")).toEqual([
      { key: "a", value: "--not the end", enabled: true },
      { key: "j", value: "{}", enabled: true, contentType: "application/json" },
      { key: "f", value: "", enabled: true, kind: "file", fileName: "p.png" },
    ]);
  });
  it("leaves alone what isn't one", () => {
    expect(parseMultipartText("a=1", "multipart/form-data; boundary=b")).toBeNull();
    expect(parseMultipartText("--b\r\n", "multipart/form-data")).toBeNull();
  });
});

describe("the frame a body with bytes travels in", () => {
  const input: HttpSendInput = { method: "POST", url: "https://x.dev/é", headers: [{ name: "A", value: "b" }], body: null };
  it("gives back the request, and where the body starts", () => {
    const head = sendFrameHead(input);
    const whole = Buffer.concat([Buffer.from("xx"), head, Buffer.from([1, 2, 3])]).subarray(2);
    const read = readSendFrame(whole)!;
    expect(read.input).toEqual(input);
    expect([...whole.subarray(read.bodyAt)]).toEqual([1, 2, 3]);
  });
  it("refuses bytes that aren't one", () => {
    expect(readSendFrame(new Uint8Array([0, 0]))).toBeNull();
    expect(readSendFrame(new Uint8Array([0, 0, 0, 9, 123]))).toBeNull();
    expect(readSendFrame(new Uint8Array([255, 255, 255, 255, 1, 2]))).toBeNull();
    expect(readSendFrame(new Uint8Array([0, 0, 0, 1, 123]))).toBeNull();
  });
});
