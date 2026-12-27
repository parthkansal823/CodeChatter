import { describe, expect, it } from "vitest";

import { addTools, commandFor, giveEnv, JAIL, judgeStepsFor, planFor } from "./plans.js";

describe("a program's .env", () => {
  const env = [
    { name: "TOKEN", value: "it's $HOME; rm -rf /" },
    { name: "OPENAI_API_KEY", value: "own" },
  ];

  it("is set as it's written, and leaves what's there already", () => {
    const { script } = planFor("app.py", { env })!;
    expect(script).toBe(`[ -n "\${TOKEN+x}" ] || export TOKEN='it'\\''s $HOME; rm -rf /'; export OPENAI_API_KEY='own'; ${planFor("app.py")!.script}`);
    expect(judgeStepsFor("app.py", { env })!.env).toBe(giveEnv(env));
    expect(judgeStepsFor("app.py", {})).not.toHaveProperty("env");
  });

  it("stays short enough to be a command", () => {
    expect(giveEnv([{ name: "A", value: "'".repeat(60_000) }, { name: "B", value: "b" }])).toBe(`[ -n "\${B+x}" ] || export B='b'; `);
  });
});

describe("run plans", () => {
  it("picks a command per language", () => {
    expect(planFor("main.py")?.display).toBe("python3 main.py");
    expect(planFor("src/server.js")?.display).toBe("node src/server.js");
    expect(planFor("two_sum.cpp")?.script).toContain("g++ -std=c++20");
    expect(planFor("Main.java")?.script).toBe('exec java "$1"');
    expect(planFor("README.md")).toBeNull();
  });

  it("passes the path as an argument, never inside the shell text", () => {
    const path = "weird; rm -rf ~ $(whoami).py";
    const plan = planFor(path)!;
    const cmd = commandFor(plan, path, "abc123");
    expect(cmd.slice(0, 3)).toEqual([JAIL, "sh", "-c"]);
    expect(cmd[3]).not.toContain(path);
    expect(cmd.at(-1)).toBe(path);
    // The shell's own number, which the program keeps: Stop ends it by that.
    expect(cmd[3]).toContain("echo $$ > /tmp/cc-run-abc123.pid;");
  });
});

describe("languages and commands the image doesn't have", () => {
  it("fetches a language's program first, and runs nothing if that fails", () => {
    const script = planFor("main.jl")!.script;
    expect(script).toContain("cc-tool");
    expect(script.indexOf("cc-tool")).toBeLessThan(script.indexOf('julia "$1"'));
    expect(script).toContain(" && ");
  });

  it("runs the room's own command, with the file only ever an argument", () => {
    const path = "a b; rm -rf ~.odin";
    const plan = planFor(path, { config: { run: { ".odin": "odin run {file} -file" } } })!;
    expect(plan.script).toContain('odin run "$1" -file');
    expect(plan.script).not.toContain(path);
  });

  it("puts the room's own command before what it would do itself, and {name} is the file without its ending", () => {
    const plan = planFor("main.c", { config: { run: { ".c": "clang {file} -o '{name}' && '{name}'" } } })!;
    expect(plan.script).toContain('clang "$1" -o "${1%.*}"');
    expect(plan.script).not.toContain("gcc");
  });

  it("follows a file's #! line", () => {
    const plan = planFor("deploy", { text: "#!/usr/bin/env python3 -u\nprint(1)\n" })!;
    expect(plan.display).toBe("python3 -u deploy");
    expect(plan.script).toContain(`'python3' '-u' "$1"`);
  });

  it("judges a room's own command as one, so its time limit covers all of it", () => {
    const steps = judgeStepsFor("main.foo", { config: { run: { ".foo": "foo build {file} && ./out" } } })!;
    expect(steps.run).toMatch(/^sh -c '.*' cc-judge "\$1"$/);
  });

  it("quotes the tools it's asked to add", () => {
    expect(addTools(["go=1.24", "a'b"])).toBe("cc-tool add 'go=1.24' 'a'\\''b'");
  });
});
