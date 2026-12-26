import { describe, expect, it } from "vitest";

import { detectApps } from "./detect-app.js";
import { RoomConfig } from "./room-config.js";

const project = (files: Record<string, string>) => detectApps({ paths: Object.keys(files), read: (path) => files[path] ?? "" });
const one = (devcontainer: object | string, files: Record<string, string> = {}, path = ".devcontainer/devcontainer.json") => {
  const [app] = project({ ...files, [path]: typeof devcontainer === "string" ? devcontainer : JSON.stringify(devcontainer) });
  if (app) expect(RoomConfig.safeParse(app.config).error).toBeUndefined();
  return app;
};
const vite = JSON.stringify({ scripts: { dev: "vite" }, devDependencies: { vite: "7" } });

describe("a project's devcontainer.json", () => {
  it("says the versions, whatever way it names them", () => {
    const tools = (json: object, files?: Record<string, string>) => one(json, files)?.config.tools;
    expect(tools({ image: "mcr.microsoft.com/devcontainers/python:1-3.12-bookworm" })).toEqual(["python=3.12"]);
    expect(tools({ image: "mcr.microsoft.com/devcontainers/typescript-node:20" })).toEqual(["nodejs=20"]);
    expect(tools({ image: "node:22.4-slim@sha256:abc" })).toEqual(["nodejs=22.4"]);
    expect(tools({ image: "mcr.microsoft.com/devcontainers/rust:1-1-bullseye", postCreateCommand: "make" })).toBeUndefined();
    expect(tools({ image: "mcr.microsoft.com/devcontainers/base:ubuntu", features: { "ghcr.io/devcontainers/features/go:1": { version: "1.22" }, "ghcr.io/devcontainers/features/java:1": "17", "ghcr.io/devcontainers/features/dotnet:2": {}, "ghcr.io/devcontainers/features/python:1": { version: "latest" } } })).toEqual(["go=1.22", "openjdk=17", "dotnet-sdk"]);
    expect(tools({ build: { dockerfile: "Dockerfile", args: { VARIANT: "3.11" } } }, { ".devcontainer/Dockerfile": "# syntax=docker/dockerfile:1\nARG VARIANT=3.9\nFROM --platform=linux/amd64 mcr.microsoft.com/devcontainers/python:${VARIANT}\n" })).toEqual(["python=3.11"]);
  });

  it("goes over what the files suggest, and keeps the rest of it", () => {
    const app = one({ image: "node:20", postCreateCommand: "npm install && npm run db:seed", forwardPorts: [5173] }, { "package.json": vite });
    expect(app).toEqual({ name: "Vite", folder: "", because: ".devcontainer/devcontainer.json", config: { install: "npm install && npm run db:seed", installed: "node_modules", dev: "npm run dev", port: 5173, tools: ["nodejs=20"] } });
  });

  it("runs what else it does in the project's own Python", () => {
    const { config } = one({ postCreateCommand: "python -m pip install --user -r requirements.txt && python manage.py migrate", postAttachCommand: { server: "python manage.py runserver" } }, { "requirements.txt": "django", "manage.py": "" })!;
    expect(config.install).toBe("python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && . .venv/bin/activate && python manage.py migrate");
    expect(config.dev).toBe(".venv/bin/python manage.py runserver 0.0.0.0:8000");
  });

  it("goes somewhere else for one command only", () => {
    expect(one({ onCreateCommand: "cd web && npm run codegen", postCreateCommand: { a: "make", b: "cd /tmp && npm install --global --prefix /usr/local/npm x" } })?.config.install).toBe("(cd web && npm run codegen) && make");
  });

  it("installs Python packages the room's way, once", () => {
    const { config } = one({ postCreateCommand: "pip3 install --user -r requirements.txt" }, { "requirements.txt": "flask", "app.py": "app = Flask(__name__)" })!;
    expect(config.install).toBe("python3 -m venv .venv && .venv/bin/pip install -r requirements.txt");
    expect(config.dev).toContain(".venv/bin/flask");
  });

  it("starts what it starts on attaching, with its variables, on its port", () => {
    const app = one({ name: "Shop", containerEnv: { MODE: "dev mode", HOME_DIR: "${localEnv:HOME}", "bad-name": "x" }, postCreateCommand: ["make", "all of it"], postAttachCommand: { server: "python3 server.py" }, forwardPorts: ["localhost:9000", 5432, "db:3306"] });
    expect(app?.name).toBe("Shop");
    expect(app?.config).toEqual({ install: "export MODE='dev mode'; make 'all of it'", dev: "export MODE='dev mode'; python3 server.py", port: 9000, databases: ["postgres", "mysql"] });
  });

  it("finds its databases in the compose file", () => {
    const app = one({ dockerComposeFile: ["../compose.yml"], service: "app" }, { "compose.yml": "services:\n  db:\n    image: postgis/postgis:16\n  cache:\n    image: 'valkey/valkey:8'\n  # image: mongo\n" });
    expect(app?.config.databases).toEqual(["postgres", "redis"]);
    expect(app?.notes?.join(" ")).toContain("POSTGRES_URL");
  });

  it("says what a room doesn't do", () => {
    const app = one({ build: { dockerfile: "Dockerfile" }, features: { "ghcr.io/devcontainers/features/docker-in-docker:2": {} }, postCreateCommand: "sudo apt-get install -y graphviz", postStartCommand: "service cron start" }, { "package.json": vite });
    expect(app?.config.install).toBe("npm install");
    expect(app?.notes).toHaveLength(3);
    expect(app?.notes?.join(" ")).toMatch(/don't build Dockerfile.*don't run Docker.*administrator rights: "sudo apt-get install -y graphviz", "service cron start"/s);
  });

  it("is read with comments, and from each place it can be", () => {
    expect(one('{\n  // Node\n  "image": "node:20", /* old */\n}', {}, ".devcontainer.json")?.config.tools).toEqual(["nodejs=20"]);
    expect(one({ image: "node:18" }, {}, ".devcontainer/web/devcontainer.json")?.config.tools).toEqual(["nodejs=18"]);
  });

  it("changes nothing when it says nothing, or can't be read", () => {
    const plain = project({ "package.json": vite });
    expect(one("{ nope", { "package.json": vite })).toEqual(plain[0]);
    expect(one("[]")).toBeUndefined();
    expect(one({ customizations: { vscode: { extensions: ["a.b"] } } })).toBeUndefined();
    expect(one({ image: "node:20; rm -rf /", postCreateCommand: 5, forwardPorts: [0, 99999, "x"], features: "x", containerEnv: [] })).toBeUndefined();
  });

  it("keeps a command within room.json's limit", () => {
    const app = one({ containerEnv: { BIG: "x".repeat(995) }, postAttachCommand: "npm start" });
    expect(app?.config.dev).toBe("npm start");
  });
});
