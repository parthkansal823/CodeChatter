# Developing CodeChatter

How to run the code, find your way around it, change it and test it. Start with [the architecture](architecture.md) if you're new.

## Set up

You need Node 24, pnpm (the version in `package.json`) and Docker.

```sh
pnpm install
cp .env.example .env    # then set BETTER_AUTH_SECRET, DATA_KEY and SERVICE_SECRET, as the file shows
pnpm setup              # databases, migrations, test data, the sandbox image
pnpm dev                # http://localhost:8080
```

| Address | What |
|---|---|
| http://localhost:8080 | The app |
| http://localhost:8025 | Every email it sends (Mailpit) |

Two accounts come with it: `test1@codechatter.local`, who owns the rooms, and `test2@codechatter.local`, an editor. Both have the password `codechatter123`. Use the room "Team playground" to try things by hand. Leave "Automated tests" to the tests.

| Command | Does |
|---|---|
| `pnpm dev` | Every service, restarting when its code changes |
| `pnpm dev:stop` | Stops servers left behind |
| `pnpm infra:up`, `pnpm infra:down` | Postgres, Valkey, mail, files and calls |
| `pnpm db:generate`, `pnpm db:migrate` | Make a migration from the schema, and apply it |
| `pnpm sandbox:build` | The sandbox image |
| `pnpm sandbox:build:full` | The one with every language (several GB) |
| `pnpm sandbox:warm` | Stores the templates' packages, so new rooms start without downloading. What the first Android builds of the Android, React Native and Flutter templates need too, with `ANDROID_LICENCE=accepted` in front, once you've read and accepted [the SDK's licence](https://developer.android.com/studio/terms), and the whole Flutter SDK for the Flutter one |
| `pnpm ai:up`, `pnpm ai:pull <model>` | A free model on your own machine |
| `pnpm map` | Remakes the code map |

## Find your way

Read the [code map](code-map/README.md) before opening code: it lists every file, what it is and what it exports.

| To change | Look in |
|---|---|
| A room's screen or panel | `apps/web/components/room` |
| A tool beside the code | `apps/web/components/room/tools`, listed in `registry.ts` |
| An API route | The controller in `apps/api/src/<area>` |
| Who may do what | `packages/contracts/src/permissions.ts` |
| Something inside a sandbox | `apps/runner/src`, `sandbox/agent`, `sandbox/image` |
| A table | `packages/db/src/schema`, then `pnpm db:generate` |

`spikes/` holds early experiments. Don't build on them.

## How we write it

- **Share the shape.** What crosses between services is a zod schema in `packages/contracts`. Build it after a change: `pnpm --filter @codechatter/contracts build`.
- **Check rights on the server.** Use `RoomsService.require(roomId, userId, action)` in the API. `useRoom().can(action)` in the web app only hides what isn't allowed.
- **Live things are Yjs documents,** authorised by collab. Everything else is ordinary requests.
- **Start each file with a comment** that says what it is. The code map is made from those.
- **Design:** black, white and one orange (`--brand`). Colours come from the tokens in `app/globals.css`, never as hex in a component. Text is 13px, dense and in plain English.
- **Database changes** have to work on a database with real data in it.
- **A bigger decision** gets a record in [`adr/`](adr/).

## Test it

Three kinds of check, from quick to slow.

**1. Types and lint**

```sh
pnpm --filter @codechatter/web typecheck
pnpm --filter @codechatter/web exec eslint components/room/title-bar.tsx
```

**2. Unit tests**

```sh
pnpm --filter @codechatter/api test
```

The web app's and collab's `*.test.ts` files run with tsx: all of them in about ten seconds, or one, from another package, by its full path:

```sh
pnpm test:tsx
cd apps/runner && pnpm exec tsx --test /full/path/to/apps/web/lib/csp.test.ts
```

**3. End to end,** against the running dev stack, with real sandboxes, databases and a real browser (Playwright and Microsoft Edge):

```sh
node scripts/e2e-ci.mjs --list               # every suite
node scripts/e2e-ci.mjs editor databases     # some of them
```

Use this script even for one suite. It clears the sign-in limit between suites, tries a failed browser suite again, and keeps each log in `e2e-logs/`. **Don't edit `apps/` or `packages/` while it runs:** the servers restart and the suite fails for no good reason.

| You changed | Run |
|---|---|
| Runs, terminals, the sandbox | `runner`, `judge`, `isolation`, `network` |
| The editor or files | `editor`, `files`, `search`, `shortcuts` |
| Live documents or roles | `collab`, `checkpoints`, `room-people-access`, `room-members` |
| Organisations and policies | `org-members`, `org-rules`, `policies-access`, `policies`, `usage` |
| Signing in with a company's accounts | `api-sso`, `api-scim`, `sso` |
| Accounts | `account-security`, `api-wrong-passwords`, `account-data-rules`, `account-data`, `two-factor-replay` |
| Interviews | `interview-rules`, `interview-papers`, `interviews`, `interview-modes` |
| Automations | `automations-runner`, `automation-hooks`, `automations` |
| Pipelines | `pipelines-runner`, `pipeline-starts`, `pipelines` |
| What reaches an AI | `api-secret-shield`, `secret-shield`, `api-ai-tricks`, `ai-tricks` |
| Docs, and pages on the web | `docs`, `docs-blocks`, `docs-live-blocks`, `api-published`, `published` |
| Phone apps | `android-runner`, `react-native`, `android`, `api-app-links` |
| An API route | `api-route-access`, `api-room-rights`, `api-limits` |
| Any screen | `a11y`, `csp` |

Some suites aren't in that list, because they need more than the dev stack. Each says what it needs at the top of its file:

| Suites | Need |
|---|---|
| `languages`, `lakehouse`, `latex`, `kubernetes`, `kube` (`apps/runner/test`) | The full sandbox image, and `SANDBOX_IMAGE=codechatter-sandbox:full` |
| `egress`, `any-language`, `gradle` (`apps/runner/test`) | The internet |
| `android`, `react-native` (`apps/runner/test`), building the apps | `ANDROID_LICENCE=accepted`, from someone who has read [the SDK's licence](https://developer.android.com/studio/terms), and about 20 minutes each. Without it they check everything up to the licence |
| `rag`, `evals`, `automation-ai-steps` (`apps/runner/test`) | A real model |
| `github-import`, `source-control`, `pull-requests` (`apps/web/test`) | GitHub, which allows 60 requests an hour without a token |
| `templates` (`apps/web/test`) | Time: it starts every framework template. The AI ones are in `ai-templates`, which CI runs |

Run one by itself like this:

```sh
cd apps/runner && node --env-file=../../.env test/languages.e2e.mjs
cd apps/web && node test/templates.e2e.mjs
```

A new test uses the room `E2ETST` or makes its own, and removes what it made.

[Continuous integration](ci.md) says what runs on GitHub, and [testing and security checks](testing.md) has the scanners, attacks and load tests.

## Before you call it done

1. Types, lint, and the suites for what you changed pass.
2. A new feature has a test. A fixed bug has one that failed before.
3. `node scripts/check-docs.mjs` passes. It catches a setting missing from [Settings](configuration.md), and broken links.
4. The docs say what's true now: [the roadmap](roadmap.md), [what's left](pending.md), and [how it was built](roadmap-details.md).

## When something is stuck

- **Every page says 502:** the API didn't restart after a shared package was rebuilt. Save any file in `apps/api/src`.
- **Sign-in answers 429 in tests:** 10 sign-ins a minute is the limit. Use `scripts/e2e-ci.mjs`.
- **A room still has the old sandbox:** a running room keeps its image. Restart it from the Ports tab.
- **A port is in use:** `pnpm dev:stop`.
