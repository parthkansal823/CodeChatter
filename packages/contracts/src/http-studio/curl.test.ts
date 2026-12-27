import { describe, expect, it } from "vitest";

import { parseCurl, shellWords } from "./curl.js";

describe("shell words", () => {
  it("handles quotes, escapes and line continuations", () => {
    expect(shellWords(`curl 'a b' "c \\"d\\" $e" f\\ g \\\n  -H $'x\\ty'`)).toEqual(["curl", "a b", 'c "d" $e', "f g", "-H", "x\ty"]);
  });

  it("reads Windows cmd escaping", () => {
    expect(shellWords('curl ^"https://x.dev/?a=1^&b=2^" ^\n  -H ^"accept: */*^"')).toEqual(["curl", "https://x.dev/?a=1&b=2", "-H", "accept: */*"]);
  });

  it("rejects an unclosed quote", () => {
    expect(() => shellWords("curl 'oops")).toThrow(/isn't closed/);
  });
});

describe("cURL import", () => {
  it("imports a devtools-style command", () => {
    const req = parseCurl(`curl 'https://api.example.com/v1/items?limit=10' \\
      -H 'accept: application/json' \\
      -H 'authorization: Bearer secret-token' \\
      -H 'content-type: application/json' \\
      -H 'content-length: 99' \\
      --data-raw '{"name":"Ada","tags":["x"]}' \\
      --compressed`);
    expect(req.method).toBe("POST");
    expect(req.url).toBe("https://api.example.com/v1/items?limit=10");
    expect(req.headers).toEqual([
      { key: "accept", value: "application/json", enabled: true },
      { key: "content-type", value: "application/json", enabled: true },
    ]);
    expect(req.auth).toMatchObject({ type: "bearer", token: "secret-token" });
    expect(req.body.mode).toBe("json");
    expect(JSON.parse(req.body.text)).toEqual({ name: "Ada", tags: ["x"] });
    expect(req.warnings).toEqual([]);
  });

  it("reads methods, short clusters, basic auth and form data", () => {
    const req = parseCurl("curl -sSL -XPUT -u ada:s3cret:x https://x.dev/a -d 'a=1' -d 'b=two%20words'");
    expect(req.method).toBe("PUT");
    expect(req.auth).toMatchObject({ type: "basic", username: "ada", password: "s3cret:x" });
    expect(req.body.mode).toBe("form");
    expect(req.body.form).toEqual([
      { key: "a", value: "1", enabled: true },
      { key: "b", value: "two words", enabled: true },
    ]);
  });

  it("moves data into the query with -G and knows HEAD", () => {
    expect(parseCurl("curl -G https://x.dev/s --data-urlencode 'q=a b' -d page=2")).toMatchObject({ method: "GET", url: "https://x.dev/s?q=a%20b&page=2" });
    expect(parseCurl("curl -I example.com")).toMatchObject({ method: "HEAD", url: "http://example.com" });
  });

  it("recognises GraphQL and --json", () => {
    const gql = parseCurl(`curl https://x.dev/graphql --json '{"query":"query($id: ID!) { user(id: $id) { name } }","variables":{"id":"1"}}'`);
    expect(gql.body).toMatchObject({ mode: "graphql", query: "query($id: ID!) { user(id: $id) { name } }" });
    expect(JSON.parse(gql.body.variables)).toEqual({ id: "1" });
    expect(gql.headers.map((h) => h.key)).toEqual(["Content-Type", "Accept"]);
  });

  it("keeps plain text bodies and warns about what it can't carry over", () => {
    const req = parseCurl("curl https://x.dev -H 'Content-Type: text/plain' --data-binary 'hello world' -T a.png --frobnicate -o out.txt");
    expect(req.body).toMatchObject({ mode: "text", text: "hello world" });
    expect(req.warnings).toEqual(["Skipped -T a.png: a file as the whole body isn't supported. A file in a form is.", "Ignored --frobnicate."]);
  });

  it("reads multipart forms: files, types, quotes and several files at once", () => {
    const req = parseCurl(`curl https://x.dev/upload -H 'Content-Type: multipart/form-data' -F name=Ada -F 'photo=@pics/cat.png;type=image/png' -F 'docs=@"a,b.txt",c.txt' -F 'meta={"a":1};type=application/json' -F 'quoted="x;type=\\"y\\""' --form-string 'raw=@not-a-file;type=x'`);
    expect(req).toMatchObject({ method: "POST", headers: [], warnings: [] });
    expect(req.body.mode).toBe("multipart");
    expect(req.body.form).toEqual([
      { key: "name", value: "Ada", enabled: true },
      { key: "photo", value: "", enabled: true, kind: "file", fileName: "pics/cat.png", contentType: "image/png" },
      { key: "docs", value: "", enabled: true, kind: "file", fileName: "a,b.txt" },
      { key: "docs", value: "", enabled: true, kind: "file", fileName: "c.txt" },
      { key: "meta", value: '{"a":1}', enabled: true, contentType: "application/json" },
      { key: "quoted", value: 'x;type="y"', enabled: true },
      { key: "raw", value: "@not-a-file;type=x", enabled: true },
    ]);
  });

  it("says what of a form it left out", () => {
    const req = parseCurl("curl https://x.dev -F 'note=<note.txt' -F 'f=@a.png;filename=b.png' ");
    expect(req.body.form).toMatchObject([{ key: "note", value: "" }, { key: "f", kind: "file", fileName: "a.png" }]);
    expect(req.warnings).toEqual(["The field note takes its text from a file, which can't be read here. Paste the text in.", "Ignored filename= on the field f."]);
    expect(parseCurl("curl https://x.dev -d a=1 -F b=2")).toMatchObject({ body: { mode: "form", form: [{ key: "a", value: "1" }] }, warnings: [/one body/] });
  });

  it("reads a form copied from developer tools, whose files have a name and no bytes", () => {
    const req = parseCurl(
      `curl 'https://x.dev/up' -H 'content-type: multipart/form-data; boundary=----WebKitFormBoundaryabc' --data-raw $'------WebKitFormBoundaryabc\\r\\nContent-Disposition: form-data; name="title"\\r\\n\\r\\nTwo\\r\\nlines\\r\\n------WebKitFormBoundaryabc\\r\\nContent-Disposition: form-data; name="pic"; filename="cat.png"\\r\\nContent-Type: image/png\\r\\n\\r\\n\\r\\n------WebKitFormBoundaryabc--\\r\\n'`,
    );
    expect(req.headers).toEqual([]);
    expect(req.body).toMatchObject({ mode: "multipart", form: [{ key: "title", value: "Two\r\nlines", enabled: true }, { key: "pic", value: "", enabled: true, kind: "file", fileName: "cat.png" }] });
  });

  it("explains what's wrong with input that isn't a command", () => {
    expect(() => parseCurl("wget https://x.dev")).toThrow(/start with curl/);
    expect(() => parseCurl("curl -H 'a: b'")).toThrow(/no URL/);
    expect(() => parseCurl("curl https://x.dev -H")).toThrow(/needs a value/);
  });
});
