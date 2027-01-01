/**
 * How a project starts, worked out from its own files: what installs it, its dev command, its port and the databases it talks to.
 * The Dev server tab offers these for a room with no room.json yet; the person sees and can change the command before anything runs.
 * It's a head start, not a list of what works: any command does.
 */
import { isAndroid, isFlutterPubspec } from "./android.js";
import type { DatabaseKind } from "./databases.js";
import { DEVCONTAINER_PATHS, readDevcontainer, withDevcontainer } from "./devcontainer.js";
import type { RoomConfig } from "./room-config.js";

export type DetectedApp = {
  /** What it is, for people: "Next.js", "Django", "Rust". */
  name: string;
  /** The folder it's in, "" for the room's top. */
  folder: string;
  /** The file that says so. */
  because: string;
  config: RoomConfig;
  /** What the project asks for that a room does another way, or doesn't do. For the person to read. */
  notes?: string[];
};

/** A project's files: every path, and a text file's content. */
export type ProjectFiles = { paths: readonly string[]; read: (path: string) => string };

type Found = { name: string; because: string; config: RoomConfig };
type Folder = { has: (name: string) => boolean; read: (name: string) => string; names: readonly string[] };

const VENV = "python3 -m venv .venv && .venv/bin/pip install";
const IGNORED = /(?:^|\/)(?:node_modules|vendor|target|dist|build|out|\.[^/]+|__pycache__|test|tests|examples?|docs)\//;

/** JavaScript's frameworks by the package that makes them, the most telling first, with the port each picks by itself. */
const JS: Array<[dependency: string, name: string, port?: number]> = [
  ["next", "Next.js", 3000], ["nuxt", "Nuxt", 3000], ["@sveltejs/kit", "SvelteKit", 5173], ["astro", "Astro", 4321], ["@remix-run/dev", "Remix"], ["@react-router/dev", "React Router", 5173],
  ["@angular/cli", "Angular", 4200], ["gatsby", "Gatsby", 8000], ["@docusaurus/core", "Docusaurus", 3000], ["vitepress", "VitePress", 5173], ["@11ty/eleventy", "Eleventy", 8080],
  ["@nestjs/core", "NestJS", 3000], ["expo", "Expo", 8081], ["react-scripts", "Create React App", 3000], ["@vue/cli-service", "Vue CLI", 8080], ["ember-cli", "Ember", 4200],
  ["@storybook/cli", "Storybook", 6006], ["@builder.io/qwik", "Qwik", 5173], ["vite", "Vite", 5173], ["parcel", "Parcel", 1234], ["webpack-dev-server", "webpack", 8080],
  ["fastify", "Fastify"], ["hono", "Hono"], ["koa", "Koa"], ["@hapi/hapi", "hapi"], ["@adonisjs/core", "AdonisJS", 3333], ["express", "Express"],
];

/** Python's, by package. `run` is what starts one whose entry file is `module` (main, app …). */
const PYTHON: Array<[dependency: string, name: string, port: number, uses: RegExp, run: (module: string, file: string) => string]> = [
  ["streamlit", "Streamlit", 8501, /import streamlit/, (_, file) => `.venv/bin/streamlit run ${file} --server.address 0.0.0.0 --server.port 8501 --server.headless true`],
  ["fastapi", "FastAPI", 8000, /\bFastAPI\(/, (module) => `.venv/bin/uvicorn ${module}:app --host 0.0.0.0 --port 8000 --reload`],
  ["flask", "Flask", 5000, /\bFlask\(/, (module) => `.venv/bin/flask --app ${module} run --host 0.0.0.0 --port 5000 --debug`],
  ["litestar", "Litestar", 8000, /\bLitestar\(/, (module) => `.venv/bin/litestar --app ${module}:app run --host 0.0.0.0 --port 8000 --reload`],
  ["starlette", "Starlette", 8000, /\bStarlette\(/, (module) => `.venv/bin/uvicorn ${module}:app --host 0.0.0.0 --port 8000 --reload`],
  ["gradio", "Gradio", 7860, /import gradio/, (_, file) => `GRADIO_SERVER_NAME=0.0.0.0 .venv/bin/python -u ${file}`],
  ["dash", "Dash", 8050, /import dash|from dash/, (_, file) => `HOST=0.0.0.0 .venv/bin/python -u ${file}`],
  ["nicegui", "NiceGUI", 8080, /from nicegui/, (_, file) => `.venv/bin/python -u ${file}`],
];

/** What a dependency list says about the databases a project talks to. */
const DATABASE_SIGNS: Array<[DatabaseKind, RegExp]> = [
  ["postgres", /(?:^|["'\s])(?:pg|postgres|psycopg2?(?:-binary)?|asyncpg|postgrex|pgx)(?:["'\s\]=<>~,;[@]|$)|jackc\/pgx|lib\/pq|org\.postgresql|Npgsql/i],
  ["mongo", /(?:^|["'\s])(?:mongodb|mongoose|pymongo|motor|mongoid|mongodb_driver)(?:["'\s\]=<>~,;[@]|$)|mongo-driver/i],
  ["mysql", /(?:^|["'\s])(?:mysql2?|mysqlclient|pymysql|aiomysql|myxql)(?:["'\s\]=<>~,;[@]|$)|go-sql-driver\/mysql|mysql-connector/i],
  ["redis", /(?:^|["'\s])(?:ioredis|redis|bullmq|celery\[redis\]|sidekiq|redix)(?:["'\s\]=<>~,;[@]|$)|go-redis/i],
];

function parse(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
const textMap = (value: unknown) => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});

/** A port a command names itself: --port 4000, -p 4000, PORT=4000, 0.0.0.0:4000. */
export function portIn(command: string): number | undefined {
  const found = /(?:--port[=\s]+|\s-p[=\s]*|\bPORT=|(?:0\.0\.0\.0|localhost|127\.0\.0\.1):)(\d{2,5})\b/.exec(command);
  const port = found ? Number(found[1]) : NaN;
  return port >= 1 && port <= 65535 ? port : undefined;
}

function javascript(folder: Folder): Found | null {
  if (!folder.has("package.json")) return null;
  const json = parse(folder.read("package.json"));
  const dependencies = { ...textMap(json.dependencies), ...textMap(json.devDependencies) };
  const scripts = textMap(json.scripts);
  // A phone app's "start" waits for a phone, which can't reach the room. Its "web" is the one the preview shows, once it has what that needs.
  const forWeb = Object.hasOwn(dependencies, "expo") && Object.hasOwn(dependencies, "react-native-web") ? ["web"] : [];
  const script = [...forWeb, "dev", "develop", "start:dev", "serve", "start"].find((name) => typeof scripts[name] === "string");
  const framework = JS.find(([dependency]) => Object.hasOwn(dependencies, dependency));
  const entry = [typeof json.main === "string" ? json.main : "", "server.js", "index.js", "app.js", "src/index.js", "src/server.js"].find((name) => name && folder.has(name));
  if (!script && !entry) return null;
  // Not in the image, but one npx away. npm runs any of their scripts.
  const manager = folder.has("pnpm-lock.yaml") ? "npx --yes pnpm" : folder.has("yarn.lock") ? "npx --yes yarn" : folder.has("bun.lock") || folder.has("bun.lockb") ? "npx --yes bun" : "npm";
  const command = script ? String(scripts[script]) : "";
  const port = portIn(command) ?? framework?.[2];
  return {
    name: framework?.[1] ?? "Node.js",
    because: "package.json",
    config: {
      ...(Object.keys(dependencies).length > 0 && { install: `${manager} install`, installed: "node_modules" }),
      dev: script ? `npm run ${script}` : `node --watch ${entry}`,
      ...(port && { port }),
      ...(/\bbun\b/.test(command) && { tools: ["bun"] }),
      ...(/\bdeno\b/.test(command) && { tools: ["deno"] }),
    },
  };
}

function python(folder: Folder): Found | null {
  const manifest = ["requirements.txt", "pyproject.toml", "setup.py", "Pipfile"].find(folder.has);
  const files = ["main.py", "app.py", "server.py", "wsgi.py", "asgi.py", "run.py", "streamlit_app.py", "app/main.py", "src/main.py", "app/__init__.py"].filter(folder.has);
  const listed = manifest ? folder.read(manifest).toLowerCase() : "";
  const install = manifest === "requirements.txt" ? `${VENV} -r requirements.txt` : manifest === "Pipfile" ? `${VENV} pipenv && .venv/bin/pipenv install` : manifest ? `${VENV} -e .` : null;
  if (folder.has("manage.py")) {
    return { name: "Django", because: "manage.py", config: { install: install ?? `${VENV} django`, installed: ".venv", dev: ".venv/bin/python manage.py runserver 0.0.0.0:8000", port: 8000 } };
  }
  for (const [dependency, name, port, uses, run] of PYTHON) {
    const file = files.find((each) => uses.test(folder.read(each)));
    if (!file) continue;
    // uvicorn isn't one of FastAPI's own dependencies.
    const server = /uvicorn/.test(run("", "")) && !listed.includes("uvicorn") && !listed.includes("fastapi[") ? " uvicorn" : "";
    const module = file.replace(/(?:\/__init__)?\.py$/, "").replaceAll("/", ".");
    return { name, because: file, config: { install: install ? `${install}${server}` : `${VENV} ${dependency}${server}`, installed: ".venv", dev: run(module, file), port } };
  }
  if (folder.has("mkdocs.yml")) return { name: "MkDocs", because: "mkdocs.yml", config: { install: install ?? `${VENV} mkdocs mkdocs-material`, installed: ".venv", dev: ".venv/bin/mkdocs serve -a 0.0.0.0:8000", port: 8000 } };
  if (manifest && files[0]) return { name: "Python", because: manifest, config: { ...(install && { install, installed: ".venv" }), dev: `.venv/bin/python -u ${files[0]}` } };
  return null;
}

/** A Go program whose file isn't called main.go. */
const mainInGo = (folder: Folder) => folder.names.some((name) => /^[^/]+(?<!_test)\.go$/.test(name) && /^package main\b/m.test(folder.read(name)));

/** Everything told apart by one file. A tool is named for what the full image doesn't have either. */
const isFlutter = (folder: Folder) => isFlutterPubspec(folder.read("pubspec.yaml"));

/** A Flutter app, shown as its web version with the room's own flutter command. A package of widgets has nothing to start. */
function flutter(folder: Folder): Found | null {
  if (!folder.has("lib/main.dart")) return null;
  // An app made for phones alone has no web folder, and Flutter doesn't show it in a browser until it does.
  const install = folder.has("web/index.html") ? "flutter pub get" : "flutter create --platforms web .";
  return { name: "Flutter", because: "pubspec.yaml", config: { install, installed: ".dart_tool/package_config.json", dev: "flutter run -d web-server --web-port 8080 --web-hostname 0.0.0.0 --no-web-resources-cdn", port: 8080 } };
}

const BY_FILE: Array<(folder: Folder) => Found | null> = [
  (f) => (f.has("artisan") ? { name: "Laravel", because: "artisan", config: { install: "composer install", installed: "vendor", dev: "php artisan serve --host=0.0.0.0 --port=8000", port: 8000 } } : null),
  (f) => {
    if (!f.has("Gemfile")) return null;
    const gems = f.read("Gemfile");
    // vendor/bundle is there from the install's first gem, so what says it finished is a file of its own.
    const bundle = { install: "(command -v bundle >/dev/null || gem install --user-install bundler) && bundle config set --local path vendor/bundle && bundle install && touch vendor/installed", installed: "vendor/installed" };
    // Rails takes DATABASE_URL over its database.yml, and a room's is its PostgreSQL's: an app on another database must not see it.
    const postgres = /^\s*gem\s+['"]pg['"]/m.test(gems);
    if (/['"]rails['"]/.test(gems)) return { name: "Ruby on Rails", because: "Gemfile", config: { ...bundle, dev: `${postgres ? "" : "env -u DATABASE_URL "}bundle exec rails server -b 0.0.0.0 -p 3000`, port: 3000 } };
    if (/['"]jekyll['"]/.test(gems)) return { name: "Jekyll", because: "Gemfile", config: { ...bundle, dev: "bundle exec jekyll serve --host 0.0.0.0 --port 4000", port: 4000 } };
    if (f.has("config.ru")) return { name: /sinatra/.test(gems) ? "Sinatra" : "Rack", because: "config.ru", config: { ...bundle, dev: "bundle exec rackup -o 0.0.0.0 -p 9292", port: 9292 } };
    const main = ["app.rb", "main.rb", "server.rb"].find(f.has);
    return main ? { name: /sinatra/.test(gems) ? "Sinatra" : "Ruby", because: "Gemfile", config: { ...bundle, dev: `bundle exec ruby ${main}${/sinatra/.test(gems) ? " -o 0.0.0.0 -p 4567" : ""}`, ...(/sinatra/.test(gems) && { port: 4567 }) } } : null;
  },
  (f) => {
    if (!f.has("mix.exs")) return null;
    // Its packages go under vendor, which stays in the sandbox, with a link where Mix and Phoenix look for them.
    const phoenix = /:phoenix\b/.test(f.read("mix.exs"));
    return { name: phoenix ? "Phoenix" : "Elixir", because: "mix.exs", config: { install: "mix local.hex --force && mix local.rebar --force && mkdir -p vendor/deps && ln -sfn vendor/deps deps && mix deps.get", installed: "vendor/deps", dev: phoenix ? "mix phx.server" : "mix run --no-halt", ...(phoenix && { port: 4000 }) } };
  },
  (f) => {
    if (!f.has("pom.xml")) return null;
    const pom = f.read("pom.xml");
    const maven = { install: "mvn -B compile", installed: "target" };
    if (/spring-boot/.test(pom)) return { name: "Spring Boot", because: "pom.xml", config: { ...maven, dev: "mvn -B spring-boot:run", port: 8080 } };
    if (/quarkus/.test(pom)) return { name: "Quarkus", because: "pom.xml", config: { ...maven, dev: "mvn -B quarkus:dev -Dquarkus.http.host=0.0.0.0", port: 8080 } };
    return { name: "Java (Maven)", because: "pom.xml", config: { ...maven, dev: "mvn -B compile exec:java" } };
  },
  (f) => {
    const file = ["build.gradle.kts", "build.gradle"].find(f.has);
    if (!file) return null;
    const build = f.read(file);
    // Built, not served: what it makes is an app for a phone. Its parts are built from the project's own folder.
    if (isAndroid({ paths: f.names, read: f.read })) return { name: "Android", because: file, config: { dev: "gradle assembleDebug" } };
    const spring = /springframework\.boot/.test(build);
    const ktor = /ktor/.test(build);
    return { name: spring ? "Spring Boot" : ktor ? "Ktor" : "Gradle", because: file, config: { install: "gradle classes", installed: "build", dev: `gradle ${spring ? "bootRun" : "run"}`, ...((spring || ktor) && { port: 8080 }) } };
  },
  (f) => {
    const project = f.names.find((name) => /^[^/]+\.(?:cs|fs|vb)proj$/.test(name));
    if (!project) return null;
    const web = /Microsoft\.NET\.Sdk\.(?:Web|BlazorWebAssembly)/.test(f.read(project));
    return { name: web ? "ASP.NET Core" : ".NET", because: project, config: { tools: ["dotnet-sdk"], dev: `DOTNET_CLI_TELEMETRY_OPTOUT=1 dotnet ${web ? "watch run --artifacts-path build --non-interactive --urls http://0.0.0.0:5000" : "run --artifacts-path build"}`, ...(web && { port: 5000 }) } };
  },
  (f) => (f.has("go.mod") && (f.has("main.go") || mainInGo(f) || f.names.some((name) => /^cmd\/[^/]+\/main\.go$/.test(name))) ? { name: "Go", because: "go.mod", config: { install: "go mod download", dev: `go run ${f.has("main.go") || mainInGo(f) ? "." : `./${f.names.find((name) => /^cmd\/[^/]+\/main\.go$/.test(name))!.replace(/\/main\.go$/, "")}`}` } } : null),
  (f) => (f.has("Cargo.toml") && (f.has("src/main.rs") || /\[\[bin\]\]/.test(f.read("Cargo.toml"))) ? { name: "Rust", because: "Cargo.toml", config: { install: "cargo fetch", installed: "target", dev: "cargo run" } } : null),
  (f) => {
    const file = ["deno.json", "deno.jsonc"].find(f.has);
    if (!file) return null;
    const task = /"(dev|start)"\s*:/.exec(f.read(file))?.[1];
    const main = ["main.ts", "mod.ts", "main.js", "server.ts"].find(f.has);
    return task || main ? { name: "Deno", because: file, config: { tools: ["deno"], dev: task ? `deno task ${task}` : `deno run --watch --allow-all ${main}` } } : null;
  },
  (f) => (isFlutter(f) ? flutter(f) : null),
  (f) => (f.has("pubspec.yaml") && !isFlutter(f) ? { name: "Dart", because: "pubspec.yaml", config: { tools: ["dart-sdk"], install: "dart pub get", installed: ".dart_tool", dev: f.has("bin/server.dart") ? "dart run bin/server.dart" : "dart run" } } : null),
  (f) => (f.has("gleam.toml") ? { name: "Gleam", because: "gleam.toml", config: { tools: ["gleam", "erlang"], dev: "gleam run" } } : null),
  (f) => (f.has("build.zig") ? { name: "Zig", because: "build.zig", config: { tools: ["zig"], dev: "zig build run" } } : null),
  (f) => (f.has("build.sbt") ? { name: "Scala (sbt)", because: "build.sbt", config: { tools: ["sbt"], dev: "sbt run" } } : null),
  (f) => {
    const main = ["app.jl", "server.jl", "main.jl", "src/main.jl"].find(f.has);
    return f.has("Project.toml") && main ? { name: "Julia", because: "Project.toml", config: { tools: ["julia"], install: "julia --project -e 'using Pkg; Pkg.instantiate()'", installed: "Manifest.toml", dev: `julia --project ${main}` } } : null;
  },
  (f) => (f.has("shard.yml") && f.names.some((name) => /^src\/[^/]+\.cr$/.test(name)) ? { name: "Crystal", because: "shard.yml", config: { dev: `crystal run ${f.names.find((name) => /^src\/[^/]+\.cr$/.test(name))}` } } : null),
  (f) => (f.has("app.R") && /shiny/.test(f.read("app.R")) ? { name: "Shiny", because: "app.R", config: { tools: ["r-shiny", "r-base"], dev: "Rscript -e 'shiny::runApp(\".\", host=\"0.0.0.0\", port=3838)'", port: 3838 } } : null),
  (f) => {
    const file = ["hugo.toml", "hugo.yaml", "hugo.json"].find(f.has) ?? (f.has("config.toml") && f.names.some((name) => name.startsWith("content/")) ? "config.toml" : undefined);
    return file ? { name: "Hugo", because: file, config: { tools: ["hugo"], dev: "hugo server --bind 0.0.0.0 --port 1313", port: 1313 } } : null;
  },
  (f) => {
    const root = ["index.php", "public/index.php"].find(f.has);
    return root ? { name: "PHP", because: root, config: { ...(f.has("composer.json") && { install: "composer install", installed: "vendor" }), dev: `php -S 0.0.0.0:8000${root === "public/index.php" ? " -t public" : ""}`, port: 8000 } } : null;
  },
];

/** What a project says itself, whatever it's written in: a Procfile's web line, or a Makefile's dev target. */
function generic(folder: Folder): Found | null {
  const web = folder.has("Procfile") ? /^web:\s*(.+)$/m.exec(folder.read("Procfile"))?.[1]?.trim() : undefined;
  if (web) return { name: "Procfile", because: "Procfile", config: { dev: `export PORT=8000; ${web}`.slice(0, 1000), port: 8000 } };
  const target = folder.has("Makefile") ? /^(dev|serve|start|run):/m.exec(folder.read("Makefile"))?.[1] : undefined;
  if (target) return { name: "Makefile", because: "Makefile", config: { dev: `make ${target}` } };
  if (folder.has("index.html")) return { name: "Static site", because: "index.html", config: { dev: "python3 -m http.server 8000", port: 8000 } };
  return null;
}

function databasesOf(folder: Folder): DatabaseKind[] {
  const text = ["package.json", "requirements.txt", "pyproject.toml", "Gemfile", "go.mod", "mix.exs", "pom.xml", "build.gradle", "build.gradle.kts", "Cargo.toml"].filter(folder.has).map((name) => folder.read(name)).join("\n").replace(/^\s*(?:#|\/\/).*$/gm, ""); // a new Rails app lists Redis in a comment
  return DATABASE_SIGNS.filter(([, sign]) => sign.test(text)).map(([kind]) => kind);
}

/** The same settings for an app in a folder of the room: its commands go there first, and what it installs is there. */
function inFolder(config: RoomConfig, folder: string): RoomConfig {
  if (!folder) return config;
  const at = `cd '${folder.replaceAll("'", `'\\''`)}' && `;
  // In brackets, so the dev command after an install starts from the room's top again.
  return { ...config, ...(config.install && { install: `(${at}${config.install})` }), ...(config.installed && { installed: `${folder}/${config.installed}` }), ...(config.dev && { dev: `${at}${config.dev}` }) };
}

/** Every app found, the shallowest first; at most one a folder. */
export function detectApps(files: ProjectFiles, most = 6): DetectedApp[] {
  const paths = files.paths.filter((path) => !IGNORED.test(path));
  const all = new Set(paths);
  const folders = [...new Set(["", ...paths.flatMap((path) => { const parts = path.split("/").slice(0, -1); return parts.slice(0, 2).map((_, index) => parts.slice(0, index + 1).join("/")); })])];
  folders.sort((a, b) => (a ? a.split("/").length : 0) - (b ? b.split("/").length : 0) || a.localeCompare(b));
  const found: DetectedApp[] = [];
  for (const name of folders) {
    if (found.length >= most) break;
    // A page or a script inside an app already found is a part of it, not another.
    const inside = found.some((app) => app.folder === "" || name.startsWith(`${app.folder}/`));
    const at = (file: string) => (name ? `${name}/${file}` : file);
    const folder: Folder = { has: (file) => all.has(at(file)), read: (file) => (all.has(at(file)) ? files.read(at(file)) : ""), names: name ? paths.filter((path) => path.startsWith(`${name}/`)).map((path) => path.slice(name.length + 1)) : paths };
    const app = BY_FILE.slice(0, 2).map((one) => one(folder)).find(Boolean) ?? python(folder) ?? BY_FILE.slice(2, 3)[0]!(folder) ?? javascript(folder) ?? BY_FILE.slice(3).map((one) => one(folder)).find(Boolean) ?? (inside ? null : generic(folder));
    if (!app) continue;
    // An Android project's folders are its parts, built from its top, unless one has settings of its own.
    if (app.name === "Android" && inside && !folder.has("settings.gradle") && !folder.has("settings.gradle.kts")) continue;
    // Nor is a Flutter app's Android side an app of its own: `flutter build apk` builds it.
    if (app.name === "Android" && found.some((each) => each.name === "Flutter" && name === (each.folder ? `${each.folder}/android` : "android"))) continue;
    const databases = databasesOf(folder);
    found.push({ name: app.name, folder: name, because: at(app.because), config: { ...inFolder(app.config, name), ...(databases.length > 0 && { databases }) } });
  }
  // The project's own word for its versions, installs and ports (devcontainer.json) goes over what its files suggest.
  const path = DEVCONTAINER_PATHS.find((each) => files.paths.includes(each)) ?? files.paths.find((each) => /^\.devcontainer\/[^/]+\/devcontainer\.json$/.test(each));
  const container = path ? readDevcontainer(path, (each) => (files.paths.includes(each) ? files.read(each) : "")) : null;
  if (!path || !container) return found;
  const top = found[0]?.folder === "" ? found[0] : null;
  const { config, notes } = withDevcontainer(top?.config ?? {}, container);
  if (!top && Object.keys(config).length === 0) return found;
  const app: DetectedApp = { name: top?.name ?? container.name ?? "Dev container", folder: "", because: path, config, ...(notes.length > 0 && { notes }) };
  return [app, ...found.slice(top ? 1 : 0)].slice(0, most);
}
