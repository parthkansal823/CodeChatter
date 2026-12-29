/** What to make from a design, and where its file goes. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { componentName, pathFor, projectOf } from "./place";

const files = (all: Record<string, string>) => ({ paths: Object.keys(all), read: (path: string) => all[path] ?? "" });
const react = JSON.stringify({ dependencies: { react: "^19" } });

describe("projectOf", () => {
  it("goes by what the room's files say", () => {
    assert.deepEqual(projectOf(files({ "main.py": "" })), { target: "html", typescript: true, folder: "" });
    assert.deepEqual(projectOf(files({ "package.json": react, "src/App.jsx": "", "src/App.css": "" })), { target: "react", typescript: false, folder: "src/" });
    assert.deepEqual(projectOf(files({ "package.json": react, "tsconfig.json": "{}", "src/components/a.css": "" })), { target: "react", typescript: true, folder: "src/components/" });
    assert.deepEqual(projectOf(files({ "Card.jsx": "" })), { target: "react", typescript: false, folder: "" });
  });
  it("finds the part of a larger project that has React", () => {
    const all = files({ "package.json": '{"workspaces":["web"]}', "api/src/index.ts": "", "web/package.json": JSON.stringify({ devDependencies: { react: "19" } }), "web/app/page.tsx": "", "web/components/a.tsx": "" });
    assert.deepEqual(projectOf(all), { target: "react", typescript: true, folder: "web/components/" });
  });
  it("isn't put off by installed packages, or a package.json that can't be read", () => {
    assert.equal(projectOf(files({ "node_modules/x/package.json": react, "node_modules/x/a.tsx": "" })).target, "html");
    for (const broken of ["{", "null", "[]", '{"dependencies":"react"}']) assert.equal(projectOf(files({ "package.json": broken })).target, "html", broken);
  });
});

describe("names", () => {
  const plain = { target: "react" as const, typescript: true, folder: "src/" };
  const none = new Set<string>();
  it("makes a component's name from a frame's", () => {
    assert.equal(componentName("Login screen"), "LoginScreen");
    assert.equal(componentName("café: ménu / v2"), "CafeMenuV2");
    assert.equal(componentName("404 page"), "Design404Page");
    assert.equal(componentName("लॉगिन"), "Design");
    assert.equal(componentName("x".repeat(200)).length, 40);
  });
  it("makes a path that can't lead out of its folder", () => {
    assert.equal(pathFor("react", "../../etc/passwd", plain, none), "src/EtcPasswd.tsx");
    assert.equal(pathFor("react", "Card", { ...plain, typescript: false, folder: "" }, none), "Card.jsx");
    assert.equal(pathFor("html", "Login screen", plain, none), "login-screen.html");
    assert.equal(pathFor("html", "!!!", plain, none), "design.html");
  });
  it("never takes another file's name, whatever its capitals", () => {
    assert.equal(pathFor("react", "Card", plain, new Set(["src/card.tsx", "src/card2.tsx"])), "src/Card3.tsx");
    assert.equal(pathFor("html", "Card", plain, new Set(["card.html"])), "card-2.html");
  });
});
