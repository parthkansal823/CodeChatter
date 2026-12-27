import assert from "node:assert/strict";
import { test } from "node:test";

import { domainOf, ssoPage, ssoProblem } from "./sso";

test("a code is said in words, and nothing from the address is repeated", () => {
  assert.equal(ssoProblem(undefined), null);
  assert.match(ssoProblem("SSO_WRONG_DOMAIN")!, /work account/);
  assert.equal(ssoProblem("<img src=x>"), "Couldn't sign you in. Try again.");
  assert.equal(ssoProblem("state_mismatch"), ssoProblem("INVALID_STATE"));
});

test("the way to a domain's sign-in keeps where someone was going", () => {
  assert.equal(domainOf(" Ravi@Acme.com "), "acme.com");
  assert.equal(ssoPage("acme.com", "/dashboard"), "/sign-in?sso=acme.com");
  assert.equal(ssoPage("acme.com", "/invite/1"), "/sign-in?sso=acme.com&returnTo=%2Finvite%2F1");
});
