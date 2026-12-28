// node:test, run with tsx (see CLAUDE.md "Unit tests").
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { readLaunch, STARTER_LAUNCH } from "./launch";
import { addConfiguration, scriptAsJson, scriptConfigs } from "./npm-scripts";

const packageJson = JSON.stringify({
  scripts: {
    dev: "vite",
    predev: "node make.js",
    prepare: "husky",
    preview: "vite preview",
    postinstall: "node patch.js",
    "test:unit": "vitest",
    empty: " ",
    odd: 3,
  },
});
const [dev] = scriptConfigs(packageJson);
const context = { activePath: "src/a.ts" };
const added = (text: string) => {
  const place = addConfiguration(text, scriptAsJson(dev!));
  return place && text.slice(0, place.index) + place.insert + text.slice(place.index);
};

describe("scriptConfigs", () => {
  it("lists the scripts people start, not the ones npm runs around them", () => {
    assert.deepEqual(
      scriptConfigs(packageJson).map((c) => [c.name, c.runtimeExecutable, c.runtimeArgs]),
      [
        ["npm run dev", "npm", ["run-script", "dev"]],
        ["npm run preview", "npm", ["run-script", "preview"]],
        ["npm run test:unit", "npm", ["run-script", "test:unit"]],
      ],
    );
  });

  it("has none for a package.json without scripts, or being written", () => {
    for (const text of ["", "{", "null", "[]", '{"scripts": []}', '{"scripts": "dev"}', '{"name": "x"}'])
      assert.deepEqual(scriptConfigs(text), []);
  });
});

describe("addConfiguration", () => {
  it("adds one to the top of the list, which reads back as the same script", () => {
    const text = added(STARTER_LAUNCH)!;
    const { configs } = readLaunch(text, context);
    assert.equal(configs[0]!.name, "npm run dev");
    assert.deepEqual(configs[0]!.runtimeArgs, ["run-script", "dev"]);
    // Everything that was there still is, comments included.
    assert.ok(text.includes("// Debug configurations for the room's debugger"));
    assert.equal(configs.length, readLaunch(STARTER_LAUNCH, context).configs.length + 1);
  });

  it("fills an empty list, and isn't misled by comments and strings", () => {
    const empty = added('{\n  "configurations": []\n}\n')!;
    assert.deepEqual(JSON.parse(empty).configurations[0].runtimeExecutable, "npm");
    const tricky = added(
      '{\n  // "configurations": [ goes below\n  "note": "\\"configurations\\": [",\n  "configurations": [ // yours\n    { "name": "A", "type": "node", "request": "launch", "program": "a.js" }\n  ]\n}',
    )!;
    assert.deepEqual(
      readLaunch(tricky, context).configs.map((c) => c.name),
      ["npm run dev", "A"],
    );
  });

  it("leaves a file without a list alone", () => {
    for (const text of ["", "{}", '{"configurations": {}}', '// "configurations": []']) assert.equal(added(text), null);
  });
});
