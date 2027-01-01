// What the scanners find that's fine here, and why. scan.mjs fails on anything that isn't in this file, and on what's in it but gone from the code.

/** Problems in packages, by the id an advisory has. `where` is the list the package comes from. */
export const PACKAGES = [
  {
    id: "CVE-2026-92786",
    where: ["sandbox/image/automl-requirements.txt"],
    why: "a made-up LightGBM model file can write outside its memory when it's explained (no fixed version yet). It's opened in the room's own sandbox, by people who can run any code there anyway",
  },
  {
    id: "GHSA-mrhx-c7xc-m3w5",
    where: ["sandbox/image/automation/package-lock.json"],
    why: "Zod can run out of memory on a very long list. It's in the automation engine, whose steps run in the room's own sandbox under its memory limit",
  },
];

/** Rules that say nothing useful about this code. */
export const CODE_RULES_OFF = [
  { rule: "javascript.lang.security.detect-insecure-websocket.detect-insecure-websocket", why: "ws:// is between our own services, inside the server's private network, or is what a person types" },
  { rule: "python.lang.compatibility.python36.python36-compatibility-Popen1", why: "the sandbox has Python 3.13" },
  { rule: "python.lang.compatibility.python36.python36-compatibility-Popen2", why: "the sandbox has Python 3.13" },
];

const TESTS = /\.test\.(?:ts|mjs)$|\/test\//;
const onTheirOwnMachine = "it runs in the browser of whoever wrote the pattern, and holds up nobody else";

/** One finding each, or one kind in one place. `line` is part of the line it's on, so a new one in the same file is still found. */
export const CODE = [
  { rule: "react-insecure-request", path: "scripts/security/running-app.mjs", line: "${OWN}/api/healthz", why: "a test's own server, on this computer" },
  // Regular expressions put together while running: what matters is who writes them, and whose time they take.
  { rule: "detect-non-literal-regexp", path: "apps/api/src/admin/admin-health.service.ts", line: "${escaped}", why: "the name of one of our own metrics, escaped" },
  { rule: "detect-non-literal-regexp", path: "apps/runner/src/kube-sandbox.ts", line: "const field = (name: string)", why: "names written there" },
  { rule: "detect-non-literal-regexp", path: "apps/runner/src/runtime.ts", line: "const kb = (name: string)", why: "names written there" },
  { rule: "detect-non-literal-regexp", path: "packages/contracts/src/chat-unread.ts", line: "escaped.join", why: "people's names, escaped, with nothing that repeats" },
  { rule: "detect-non-literal-regexp", path: "packages/contracts/src/secrets.ts", line: "rule.pattern.source", why: "our own rules" },
  { rule: "detect-non-literal-regexp", path: "packages/contracts/src/steering.ts", line: "pattern, notFor", why: "our own patterns, each with a longest length; steering.test.ts times them on long texts" },
  { rule: "detect-non-literal-regexp", path: "packages/contracts/src/http-studio/checks.ts", line: "new RegExp(", why: `API Studio's checks: ${onTheirOwnMachine}` },
  { rule: "detect-non-literal-regexp", path: "packages/contracts/src/http-studio/multipart.ts", line: "new RegExp(", why: "the boundary escaped, and names written there" },
  { rule: "detect-non-literal-regexp", path: "packages/workspace-model/src/docs/images.ts", line: "${name}", why: "names written there" },
  { rule: "detect-non-literal-regexp", path: "packages/workspace-model/src/docs/maths.ts", line: "${ticks}", why: "nothing but backticks" },
  { rule: "detect-non-literal-regexp", path: "apps/web/components/room/browser/source-map.ts", line: "escape(", why: "what was clicked, escaped" },
  { rule: "detect-non-literal-regexp", path: "apps/web/components/room/search/search.ts", why: `Search: ${onTheirOwnMachine}` },
  { rule: "detect-non-literal-regexp", path: "apps/web/components/room/source-control/left-out.ts", line: "${source}", why: "the room's .gitignore, read in the browser of whoever commits" },
  { rule: "detect-non-literal-regexp", path: "apps/web/components/room/tools/docs/mentions.ts", line: "escape(needle)", why: "escaped" },
  { rule: "detect-non-literal-regexp", path: "apps/web/lib/preview/build-document.ts", line: "</${tag}", why: "script or style, as the type says" },
  { rule: "detect-non-literal-regexp", path: /^sandbox\/image\/automation\/(?:builtins|files)\.mjs$/, why: "a flow's own pattern, in the room's sandbox, where a step has a time limit" },
  { rule: "detect-non-literal-regexp", path: TESTS, why: "a test's own" },

  // Keys that aren't.
  { rule: "hardcoded-hmac-key", path: TESTS, why: "made up, to check a signature" },
  { rule: "detected-jwt-token", path: TESTS, why: "made up, to check that it's hidden" },
  { rule: "detected-aws-access-key-id-value", path: "apps/web/components/room/tools/automations/examples.ts", line: "BCDEFGHIJKLMNOP", why: "the alphabet, for the example that looks for such keys" },

  // Pages and messages.
  { rule: "unknown-value-with-script-tag", path: TESTS, why: "a script in what's imported, to check that it stays text" },
  { rule: "react-dangerouslysetinnerhtml", path: "apps/web/components/maths/maths.tsx", why: "KaTeX's own drawing: a formula can't put HTML, a link or a picture in it (draw-maths.test.ts)" },
  { rule: "wildcard-postmessage-configuration", path: /^apps\/web\/components\/room\/(?:browser\/lighthouse-panel|web-preview|tools\/api-studio\/script-sandbox)\.tsx?$/, why: "to a sandboxed frame of our own, which has no origin to name" },
  { rule: "cors-misconfiguration", path: "apps/api/src/mock-server/mock-server.ts", line: "origin ?? \"*\"", why: "a room's mock server is for any page that has its address; it reads no cookie, and its answer is the same for everyone" },
  { rule: "direct-response-write", path: "apps/api/src/scim/scim.controller.ts", line: "response.send(body)", sometimes: true, why: "the directory's JSON, sent as JSON" },

  // Objects.
  { rule: "prototype-pollution-loop", path: /^(?:apps\/web\/components\/room\/tools\/automations\/expressions\.ts|packages\/contracts\/src\/http-studio\/checks\.ts)$/, why: "it only reads" },
  { rule: "prototype-pollution-loop", path: "sandbox/image/automation/builtins.mjs", why: "one only reads, and the one that writes refuses the names that matter" },
  { rule: "insecure-object-assign", path: "apps/web/components/room/tools/automations/model.ts", line: "Object.assign(step", why: "a step the editor made itself" },
  { rule: "insecure-object-assign", path: "apps/web/public/cc.mjs", line: "new Problem(", why: "an error, on the machine of whoever runs cc" },
  { rule: "insecure-object-assign", path: "sandbox/image/automation/host.mjs", sometimes: true, why: "a run's own record" },

  // SQL in the sandbox: DuckDB over the room's files, for people who can run any code there. Names are quoted all the same.
  { rule: "formatted-sql-query", path: /^sandbox\/image\/(?:flow|lakehouse_info|summarize_data)\.py$/, why: "names in the room's own data, quoted" },
  { rule: "sqlalchemy-execute-raw-query", path: /^sandbox\/image\/(?:flow|lakehouse_info|summarize_data)\.py$/, why: "names in the room's own data, quoted; there's no SQLAlchemy in it" },
  { rule: "insecure-hash-algorithm-sha1", path: "sandbox/image/android.py", line: "usedforsecurity=False", why: "how Google's own tools name the licence somebody accepted; it protects nothing" },
  { rule: "dynamic-urllib-use-detected", path: "sandbox/image/codebase_search.py", line: "urlopen(request", why: "the AI gateway's address, from the sandbox's own settings" },
  { rule: "insecure-file-permissions", path: "sandbox/image/gradle", line: 'os.path.join(inside, "bin", "gradle"), 0o700', why: "Gradle's own program, for the room's user alone, who has to be able to run it" },
  { rule: "dangerous-os-exec-tainted-env-args", path: "sandbox/image/gradle", line: 'os.execve(os.path.join(inside, "bin", "gradle")', why: "a command in the person's own terminal, run as them with their own words: nothing it can do that they can't" },
  { rule: "tarfile-extractall-traversal", path: "sandbox/image/flutter", line: "with tarfile.open(fileobj=download", why: "unpacked with Python's \"data\" filter, which refuses anything outside the folder, and used only once its SHA-256 is the one Google published" },
  { rule: "dangerous-subprocess-use-tainted-env-args", path: "sandbox/image/flutter", line: "subprocess.run([GRADLE,", why: "the room's own gradle command, with fixed words, run as the person who typed it" },
  { rule: "dangerous-subprocess-use-tainted-env-args", path: "sandbox/image/flutter", line: "subprocess.run(step,", why: "the room's own gradle and the SDK's own flutter, with fixed words, run as the person who typed the command" },
  { rule: "dangerous-os-exec-tainted-env-args", path: "sandbox/image/flutter", line: 'os.execve(command, ["flutter"', why: "a command in the person's own terminal, run as them with their own words: nothing it can do that they can't" },
  { rule: "missing-user-entrypoint", path: "sandbox/image/Dockerfile", why: "the container's own program sets up each room's user; what people run never runs as root (ADR 0002)" },
];

/** What ZAP says about the running app (running-app.mjs): its rule's number, where (`at`, as "GET /path") and what it said, when only that is accepted. */
export const APP = [
  { rule: "10055", what: /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/, why: "The policy itself (ADR 0010). Styles are 'unsafe-inline' because Monaco and xterm set them as they run; 'unsafe-eval' is the dev server's only, and lib/csp.test.ts holds production to that; pictures may come from any https address." },
  { rule: "10202", why: "A page's form is sent by its script, to the API, which refuses what another website sends (session.guard.ts), and the session's cookie doesn't go with it (SameSite). Sent by the browser itself, a form only gets its page again." },
  { rule: "10038", at: /\/sw\.js$/, why: "A service worker's script, not a page." },
  { rule: "10044", at: /^GET \/(?:join-organisation|orgs\/new|interviews\/new)$/, why: "Next sends the page's empty frame with a redirect. It has nothing of anyone's in it." },
  { rule: "2", at: /\/api\/auth\/get-session$/, why: "Where this session was signed in from, told to the person it belongs to." },
  { rule: "40014", what: /Content-Type is not HTML/, why: "Text people wrote, given back as JSON. The pages show it as text (React), and the security policy is behind that." },
];
