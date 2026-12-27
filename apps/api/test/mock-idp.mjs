// A small identity provider for the single sign-on suites: OpenID Connect with real signed ID tokens, on a port of its own, that checks what a real one
// does (the client's secret, the redirect address, PKCE, a code used once). And a DNS server that answers for TXT records only.
import { createHash, createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import { createSocket } from "node:dgram";
import { createServer } from "node:http";

const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

/**
 * `people`: who can sign in, by the `sub` they have here, as the claims they come with. `next` is who signs in without being asked; with it null the
 * provider shows a page to choose from, for a browser. `wrong` spoils one part of the answer, to see that it's refused.
 */
export async function startIdp({ clientId = "codechatter", clientSecret = randomBytes(16).toString("hex"), people = {}, port = 0 } = {}) {
  const make = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
  const key = make();
  const stranger = make();
  const idp = { clientId, clientSecret, people, next: null, wrong: null, asked: [], codes: new Map(), describe: {} };
  const sign = (claims) => {
    const head = `${b64({ alg: "RS256", kid: "one", typ: "JWT" })}.${b64(claims)}`;
    return `${head}.${createSign("RSA-SHA256").update(head).sign((idp.wrong === "signature" ? stranger : key).privateKey, "base64url")}`;
  };
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk)).on("end", () => {
      const url = new URL(request.url, idp.issuer);
      idp.asked.push(url.pathname);
      const json = (status, body) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (url.pathname === "/.well-known/openid-configuration") {
        const at = (path) => `${idp.issuer}${path}`;
        return json(200, { issuer: idp.issuer, authorization_endpoint: at("/authorize"), token_endpoint: at("/token"), userinfo_endpoint: at("/userinfo"), jwks_uri: at("/keys"), response_types_supported: ["code"], token_endpoint_auth_methods_supported: ["client_secret_basic"], ...idp.describe });
      }
      if (url.pathname === "/keys") return json(200, { keys: [{ ...key.publicKey.export({ format: "jwk" }), kid: "one", use: "sig", alg: "RS256" }] });
      if (url.pathname === "/authorize") {
        const asked = Object.fromEntries(url.searchParams);
        const who = asked.who ?? idp.next;
        if (!who) {
          const links = Object.entries(idp.people).map(([sub, person]) => `<li><a href="${url.pathname}?${new URLSearchParams({ ...asked, who: sub })}">${person.name}</a></li>`).join("");
          return response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Example ID</title><h1>Example ID</h1><p>${asked.login_hint ?? ""}</p><ul>${links}</ul>`);
        }
        const back = new URL(asked.redirect_uri);
        if (idp.wrong === "denied") back.search = String(new URLSearchParams({ error: "access_denied", state: asked.state }));
        else {
          const code = randomBytes(12).toString("hex");
          idp.codes.set(code, { who, asked });
          back.search = String(new URLSearchParams({ code, state: asked.state }));
        }
        return response.writeHead(302, { location: back.href }).end();
      }
      if (url.pathname === "/token") {
        const body = new URLSearchParams(raw);
        const [id, secret] = Buffer.from((request.headers.authorization ?? "").replace(/^Basic /, ""), "base64").toString().split(":").map(decodeURIComponent);
        const code = idp.codes.get(body.get("code"));
        idp.codes.delete(body.get("code"));
        const proof = createHash("sha256").update(body.get("code_verifier") ?? "").digest("base64url");
        if (id !== idp.clientId || secret !== idp.clientSecret) return json(401, { error: "invalid_client" });
        if (!code || code.asked.redirect_uri !== body.get("redirect_uri") || code.asked.code_challenge !== proof || code.asked.code_challenge_method !== "S256") return json(400, { error: "invalid_grant" });
        const now = Math.floor(Date.now() / 1000);
        const claims = { iss: idp.wrong === "issuer" ? "https://elsewhere.example" : idp.issuer, aud: idp.wrong === "audience" ? "another-app" : idp.clientId, sub: code.who, iat: now, exp: idp.wrong === "expired" ? now - 3600 : now + 300, ...idp.people[code.who] };
        return json(200, { access_token: `at-${code.who}`, refresh_token: "rt-never-kept", id_token: sign(claims), token_type: "Bearer", expires_in: 300, scope: "openid email profile" });
      }
      if (url.pathname === "/userinfo") {
        const sub = (request.headers.authorization ?? "").replace("Bearer at-", "");
        return idp.people[sub] ? json(200, { sub: idp.wrong === "subject" ? "someone-else" : sub, ...idp.people[sub] }) : json(401, {});
      }
      response.writeHead(404).end();
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  idp.host = `127.0.0.1:${server.address().port}`;
  idp.issuer = `http://${idp.host}`;
  idp.close = () => server.close();
  return idp;
}

/** `records`: a name to its TXT values. Every other name isn't there. */
export async function startDns(records = {}) {
  const socket = createSocket("udp4");
  socket.on("message", (message, from) => {
    const labels = [];
    let at = 12;
    for (; message[at]; at += message[at] + 1) labels.push(message.subarray(at + 1, at + 1 + message[at]).toString());
    const question = message.subarray(12, at + 5);
    const values = message.readUInt16BE(at + 1) === 16 ? (records[labels.join(".").toLowerCase()] ?? []) : [];
    const head = Buffer.alloc(12);
    message.copy(head, 0, 0, 2);
    head.writeUInt16BE(values.length ? 0x8180 : 0x8183, 2);
    head.writeUInt16BE(1, 4);
    head.writeUInt16BE(values.length, 6);
    const answers = values.map((value) => {
      // In pieces of 30, as a long one comes in pieces of 255.
      const pieces = value.match(/.{1,30}/g).map((piece) => Buffer.concat([Buffer.from([piece.length]), Buffer.from(piece)]));
      const data = Buffer.concat(pieces);
      const start = Buffer.from([0xc0, 12, 0, 16, 0, 1, 0, 0, 0, 1, 0, 0]);
      start.writeUInt16BE(data.length, 10);
      return Buffer.concat([start, data]);
    });
    socket.send(Buffer.concat([head, question, ...answers]), from.port, from.address);
  });
  await new Promise((resolve) => socket.bind(0, "127.0.0.1", resolve));
  return { records, address: `127.0.0.1:${socket.address().port}`, close: () => socket.close() };
}
