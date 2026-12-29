import assert from "node:assert/strict";
import { test } from "node:test";

import { safeReturnTo } from "./safe-return";

const HERE = "http://localhost:8080";

test("a page of this site is kept, with its query and fragment", () => {
  for (const page of ["/dashboard", "/rooms/ABC123?file=src%2Fa.py&line=3#top", "/invite/abc", "/new?repo=https://github.com/a/b"]) assert.equal(safeReturnTo(page), page);
});

test("nothing leads to another site, however a browser reads it", () => {
  // A browser drops tabs and line breaks from an address, and takes "\\" for "/".
  const tricks = [
    "https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "evil.example",
    "/\t/evil.example", "/\n/evil.example", "/\r\\evil.example", "/\t\\evil.example", "\t//evil.example", "/./\\evil.example", "/.//evil.example", "/x/..//evil.example",
  ];
  for (const said of tricks) assert.equal(new URL(safeReturnTo(said), HERE).origin, HERE, JSON.stringify(said));
  // Nor when it's put in an address again, as the sign-up link is.
  for (const said of tricks) assert.equal(new URL(safeReturnTo(safeReturnTo(said)), HERE).origin, HERE, JSON.stringify(said));
});

test("without one, it's the dashboard", () => {
  assert.equal(safeReturnTo(undefined), "/dashboard");
  assert.equal(safeReturnTo(""), "/dashboard");
  assert.equal(safeReturnTo("//evil.example", "/rooms"), "/rooms");
});
