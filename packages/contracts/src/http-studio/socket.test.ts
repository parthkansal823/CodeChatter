import { describe, expect, it } from "vitest";

import { emptyAuth, type RequestAuth } from "./request.js";
import { closeCodeText, resolveSocket, SocketClientMessage, SocketConnectInput, socketHttpUrl, type SocketSpec } from "./socket.js";

const spec = (extra: Partial<SocketSpec>): SocketSpec => ({ url: "wss://x.dev/live", headers: [], auth: emptyAuth(), subprotocols: "", ...extra });
const auth = (extra: Partial<RequestAuth>): RequestAuth => ({ ...emptyAuth(), ...extra });
const lookup = (name: string) => ({ host: "localhost:3000", token: "t0p", proto: "chat.v2" })[name];

describe("a WebSocket request", () => {
  it("fills in its address, headers, credentials and subprotocols", () => {
    const { input, missing, problems } = resolveSocket(
      spec({ url: "ws://{{host}}/a?x=1", headers: [{ key: "X-A", value: "{{token}}", enabled: true }, { key: "Sec-WebSocket-Protocol", value: "typed, chat.v2", enabled: true }], auth: auth({ type: "bearer", token: "{{token}}" }), subprotocols: "graphql-ws, {{proto}} {{nope}}" }),
      lookup,
    );
    expect(input).toEqual({ type: "connect", url: "ws://localhost:3000/a?x=1", headers: [{ name: "X-A", value: "t0p" }, { name: "Authorization", value: "Bearer t0p" }], protocols: ["graphql-ws", "chat.v2", "{{nope}}", "typed"] });
    expect([missing, problems]).toEqual([["nope"], []]);
  });

  it("takes http addresses and bare hosts for what they mean here", () => {
    expect(["https://x.dev/a", "http://x.dev", "x.dev:81/b", "WSS://x.dev"].map((url) => resolveSocket(spec({ url }), lookup).input.url)).toEqual(["wss://x.dev/a", "ws://x.dev", "ws://x.dev:81/b", "WSS://x.dev"]);
  });

  it("is checked as the web address it is", () => {
    expect(["ws://127.0.0.1:1/", "WSS://x.dev/a", "http://x.dev", "file:///etc/passwd", "wsx://a"].map(socketHttpUrl)).toEqual(["http://127.0.0.1:1/", "https://x.dev/a", null, null, null]);
  });

  it("refuses subprotocols that aren't names, headers that would start a new line, and messages over the limit", () => {
    const connect = (extra: object) => SocketConnectInput.safeParse({ type: "connect", url: "ws://x", headers: [], protocols: [], ...extra }).success;
    expect([connect({}), connect({ protocols: ["a", "a"] }), connect({ protocols: ["a b"] }), connect({ protocols: ["a\r\nX: y"] }), connect({ headers: [{ name: "A", value: "b\r\nC: d" }] })]).toEqual([true, false, false, false, false]);
    expect(SocketClientMessage.safeParse({ type: "send", text: "x".repeat(1024 * 1024 + 1) }).success).toBe(false);
  });

  it("explains close codes", () => {
    expect(closeCodeText(1000)).toMatch(/normally/);
    expect(closeCodeText(4401)).toMatch(/own codes/);
    expect(closeCodeText(2999)).toMatch(/unusual/i);
  });
});
