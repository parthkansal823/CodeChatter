import { describe, expect, it } from "vitest";

import { ANDROID_MEMORY_MB, LARGER_APP_MEMORY_MB, phoneAppMemory } from "./android.js";
import { detectApps, portIn } from "./detect-app.js";
import { RoomConfig } from "./room-config.js";

const project = (files: Record<string, string>) => detectApps({ paths: Object.keys(files), read: (path) => files[path] ?? "" });
const one = (files: Record<string, string>) => project(files)[0];
const pkg = (json: object) => JSON.stringify(json);

describe("detectApps", () => {
  it("reads JavaScript's frameworks, their scripts and lockfiles", () => {
    expect(one({ "package.json": pkg({ scripts: { dev: "next dev -p 4000" }, dependencies: { next: "16", react: "19" } }), "pnpm-lock.yaml": "" })).toEqual({
      name: "Next.js", folder: "", because: "package.json", config: { install: "npx --yes pnpm install", installed: "node_modules", dev: "npm run dev", port: 4000 },
    });
    expect(one({ "package.json": pkg({ scripts: { start: "node a.js" }, dependencies: { express: "5" } }) })?.config).toEqual({ install: "npm install", installed: "node_modules", dev: "npm run start" });
    expect(one({ "package.json": pkg({ main: "server.js" }), "server.js": "" })?.config).toEqual({ dev: "node --watch server.js" });
    expect(one({ "package.json": pkg({ scripts: { dev: "bun --hot index.ts" } }) })?.config.tools).toEqual(["bun"]);
  });

  it("shows an Expo app's web version, once it has what that needs", () => {
    const scripts = { start: "expo start", android: "expo start --android", web: "expo start --web" };
    expect(one({ "package.json": pkg({ scripts, dependencies: { expo: "58", "react-native-web": "0.21" } }) })).toMatchObject({ name: "Expo", config: { dev: "npm run web", port: 8081 } });
    expect(one({ "package.json": pkg({ scripts, dependencies: { expo: "58" } }) })?.config.dev).toBe("npm run start");
    expect(one({ "package.json": pkg({ scripts: { web: "node web.js", dev: "vite" }, dependencies: { vite: "7" } }) })?.config.dev).toBe("npm run dev");
  });

  it("reads Python's from the code, wherever its entry is", () => {
    expect(one({ "requirements.txt": "fastapi\npsycopg2-binary", "app/main.py": "app = FastAPI()" })).toMatchObject({
      name: "FastAPI", because: "app/main.py",
      config: { install: "python3 -m venv .venv && .venv/bin/pip install -r requirements.txt uvicorn", dev: ".venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload", port: 8000, databases: ["postgres"] },
    });
    expect(one({ "app.py": "import streamlit as st" })?.config).toMatchObject({ install: "python3 -m venv .venv && .venv/bin/pip install streamlit", port: 8501 });
    expect(one({ "manage.py": "", "requirements.txt": "django" })).toMatchObject({ name: "Django", config: { port: 8000 } });
  });

  it("builds an Android project from its top, however it names Android's plugin", () => {
    const parts = { "settings.gradle.kts": 'include(":app", ":data")', "app/build.gradle.kts": 'id("com.android.application")', "data/build.gradle": "id 'com.android.library'" };
    const config = { dev: "gradle assembleDebug" };
    expect(project({ ...parts, "build.gradle.kts": 'id("com.android.application") version "9.5.3" apply false' })).toMatchObject([{ name: "Android", folder: "", because: "build.gradle.kts", config }]);
    expect(project({ ...parts, "build.gradle.kts": "", "gradle/libs.versions.toml": 'agp = { id = "com.android.application" }' })).toMatchObject([{ name: "Android", folder: "", config }]);
    expect(one({ "mobile/build.gradle": "classpath 'com.android.tools.build:gradle:8.13.0'", "mobile/app/build.gradle": "" })).toMatchObject({ name: "Android", folder: "mobile", config: { dev: "cd 'mobile' && gradle assembleDebug" } });
    expect(one({ "build.gradle.kts": 'implementation("com.android.volley:volley:1.2.1")' })?.name).toBe("Gradle");
    // A server with its phone app beside it: two projects, each built its own way.
    const both = { "build.gradle.kts": 'id("org.springframework.boot")', "settings.gradle.kts": "", "phone/settings.gradle.kts": "", "phone/build.gradle.kts": 'id("com.android.application")' };
    expect(project(both).map((app) => [app.name, app.folder])).toEqual([["Spring Boot", ""], ["Android", "phone"]]);
  });

  it("shows a Flutter app's web version, and makes that first where there's none", () => {
    const app = { "pubspec.yaml": "name: water\ndependencies:\n  flutter:\n    sdk: flutter\nflutter:\n  uses-material-design: true\n", "lib/main.dart": "" };
    const phone = { "android/settings.gradle.kts": 'id("dev.flutter.flutter-plugin-loader")', "android/app/build.gradle.kts": 'id("com.android.application")' };
    const dev = "flutter run -d web-server --web-port 8080 --web-hostname 0.0.0.0 --no-web-resources-cdn";
    expect(one({ ...app, ...phone })).toMatchObject({ name: "Flutter", config: { install: "flutter create --platforms web .", dev, port: 8080 } });
    expect(one({ ...app, ...phone, "web/index.html": "" })?.config).toEqual({ install: "flutter pub get", installed: ".dart_tool/package_config.json", dev, port: 8080 });
    // Its Android side is a part of it, wherever the app is, and a package has nothing to start.
    const inside = Object.fromEntries(Object.entries({ ...app, ...phone, "web/index.html": "" }).map(([path, text]) => [`phone/${path}`, text]));
    expect(project(inside).map((each) => [each.name, each.folder])).toEqual([["Flutter", "phone"]]);
    expect(project({ "pubspec.yaml": app["pubspec.yaml"], "lib/ring.dart": "" })).toEqual([]);
  });

  it("knows how much memory a phone app takes", () => {
    const needs = (files: Record<string, string>) => phoneAppMemory({ paths: Object.keys(files), read: (path) => files[path] ?? "" });
    const android = { "android/build.gradle": "classpath('com.android.tools.build:gradle')" };
    expect(needs(android)).toBe(ANDROID_MEMORY_MB);
    expect(needs({ ...android, "package.json": pkg({ dependencies: { "react-native": "0.88.2" } }) })).toBe(LARGER_APP_MEMORY_MB);
    // Flutter takes as much to show an app at all, and more to build it for a phone. A Dart program has none of it.
    const flutter = { "phone/pubspec.yaml": "dependencies:\n  flutter:\n    sdk: flutter\n" };
    expect(needs(flutter)).toBe(ANDROID_MEMORY_MB);
    expect(needs({ ...flutter, "phone/android/app/build.gradle.kts": 'plugins { id("com.android.application") }' })).toBe(LARGER_APP_MEMORY_MB);
    expect(needs({ "pubspec.yaml": "name: x\nenvironment:\n  sdk: ^3.14.0\n" })).toBe(0);
    // Expo makes the android folder when it's asked for an app, and until then nothing here is Android's.
    expect(needs({ "package.json": pkg({ dependencies: { "react-native": "0.88.2" } }) })).toBe(0);
  });

  it("starts a Gradle project with the room's own gradle, in the folder its program is in", () => {
    expect(one({ "build.gradle.kts": "application" })?.config).toEqual({ install: "gradle classes", installed: "build", dev: "gradle run" });
    // What `gradle init` makes: settings at the top, the program in app.
    const made = one({ "settings.gradle.kts": "", gradlew: "", "gradle/wrapper/gradle-wrapper.properties": "", "app/build.gradle.kts": "application" });
    expect(made).toMatchObject({ name: "Gradle", folder: "app", config: { install: "(cd 'app' && gradle classes)", installed: "app/build", dev: "cd 'app' && gradle run" } });
  });

  it("takes Ruby's gems for installed only once the install has finished", () => {
    const { install, installed } = one({ Gemfile: "gem 'rails'" })!.config;
    expect(installed).toBe("vendor/installed");
    expect(install).toMatch(/&& bundle install && touch vendor\/installed$/);
  });

  it("keeps the room's PostgreSQL address from a Rails app on another database", () => {
    const dev = (gems: string) => one({ Gemfile: gems })!.config.dev;
    expect(dev('gem "rails"\ngem "pg", "~> 1.5"\n')).toBe("bundle exec rails server -b 0.0.0.0 -p 3000");
    for (const gems of ['gem "rails"\ngem "sqlite3"\n', 'gem "rails"\n# gem "pg"\ngem "sqlite3"\n']) expect(dev(gems)).toBe("env -u DATABASE_URL bundle exec rails server -b 0.0.0.0 -p 3000");
  });

  it("knows other languages, and names the tools the image doesn't have", () => {
    const cases: Array<[Record<string, string>, string, string[] | undefined]> = [
      [{ Gemfile: "gem 'rails'" }, "Ruby on Rails", undefined],
      [{ "mix.exs": "{:phoenix, \"~> 1.7\"}" }, "Phoenix", undefined],
      [{ "Api.csproj": '<Project Sdk="Microsoft.NET.Sdk.Web">' }, "ASP.NET Core", ["dotnet-sdk"]],
      [{ "go.mod": "", "cmd/api/main.go": "" }, "Go", undefined],
      [{ "Cargo.toml": "", "src/main.rs": "" }, "Rust", undefined],
      [{ "build.gradle.kts": "id(\"org.springframework.boot\")" }, "Spring Boot", undefined],
      [{ "gleam.toml": "" }, "Gleam", ["gleam", "erlang"]],
      [{ "build.zig": "" }, "Zig", ["zig"]],
      [{ "Project.toml": "", "server.jl": "" }, "Julia", ["julia"]],
      [{ "pubspec.yaml": "name: x", "bin/server.dart": "" }, "Dart", ["dart-sdk"]],
      [{ "public/index.php": "" }, "PHP", undefined],
      [{ artisan: "", "composer.json": "{}", "package.json": pkg({ scripts: { dev: "vite" }, devDependencies: { vite: "7" } }) }, "Laravel", undefined],
    ];
    for (const [files, name, tools] of cases) {
      const app = one(files);
      expect(app?.name).toBe(name);
      expect(app?.config.tools, name).toEqual(tools);
      expect(RoomConfig.safeParse(app?.config).success, name).toBe(true);
    }
  });

  it("falls back on what any project can say: a Procfile, a Makefile, a page", () => {
    expect(one({ Procfile: "worker: x\nweb: ./serve --port $PORT\n" })?.config).toEqual({ dev: "export PORT=8000; ./serve --port $PORT", port: 8000 });
    expect(one({ Makefile: "build:\n\tcc\nrun:\n\t./a\n" })?.config).toEqual({ dev: "make run" });
    expect(one({ "index.html": "" })?.name).toBe("Static site");
    expect(project({ "notes.md": "", "main.xyz": "" })).toEqual([]);
  });

  it("finds each app of a repository with several, and goes to its folder", () => {
    const apps = project({
      "README.md": "", "web app/package.json": pkg({ scripts: { dev: "vite" }, devDependencies: { vite: "7" } }), "web app/index.html": "",
      "server/requirements.txt": "flask", "server/app.py": "app = Flask(__name__)", "web app/node_modules/x/package.json": pkg({ scripts: { dev: "no" } }),
    });
    expect(apps.map((app) => [app.name, app.folder])).toEqual([["Flask", "server"], ["Vite", "web app"]]);
    expect(apps[1]!.config).toEqual({ install: "(cd 'web app' && npm install)", installed: "web app/node_modules", dev: "cd 'web app' && npm run dev", port: 5173 });
  });

  it("doesn't take a comment for a database, or a test for a Go program", () => {
    expect(one({ Gemfile: 'gem "rails"\n# gem "redis", ">= 4.0.1"\ngem "pg"\n' })?.config.databases).toEqual(["postgres"]);
    expect(one({ "go.mod": "", "server.go": "// A server\npackage main\n" })?.config.dev).toBe("go run .");
    expect(project({ "go.mod": "", "lib.go": "package lib", "x_test.go": "package main" })).toEqual([]);
  });

  it("survives files that aren't what their names say", () => {
    expect(project({ "package.json": "{ nope" })).toEqual([]);
    expect(project({ "package.json": "[1]", "go.mod": "" })).toEqual([]);
  });
});

describe("portIn", () => {
  it("finds the port a command names", () => {
    expect(["vite --port 4000", "next dev -p 3001", "PORT=5050 node a.js", "x --port=80", "serve 0.0.0.0:9000", "node a.js -p", "vite --port 99999"].map(portIn)).toEqual([4000, 3001, 5050, 80, 9000, undefined, undefined]);
  });
});
