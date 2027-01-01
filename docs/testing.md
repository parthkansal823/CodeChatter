# Testing and security checks

What checks CodeChatter, what each check is for, and how to run it. [ci.md](ci.md) has what runs on GitHub and when.

Everything runs in containers or from the lockfile, so nothing has to be installed. "Dev stack" means `pnpm infra:up` and `pnpm dev`.

## At a glance

| What | Tool | Command | Needs | On GitHub |
|---|---|---|---|---|
| Pieces by themselves | Vitest, `node:test` | `pnpm test`, and `pnpm test:tsx` for the web app and collab | – | every push |
| Inputs nobody thought of | fast-check | part of `pnpm test` (`made-up.test.ts`) | – | every push |
| The same, for the sandbox's Python | Hypothesis | `pnpm test:python` | the sandbox image | every push |
| The API's queries on a real database | Testcontainers | `pnpm test:containers` | Docker | every push |
| People's ways through the app | Playwright, with Edge | `node scripts/e2e-ci.mjs [names]` | dev stack | every push |
| Secrets in the code and in every old commit | Gitleaks | `pnpm security secrets` | Docker | every push |
| Known problems in packages | OSV-Scanner, `pnpm audit` | `pnpm security packages` | Docker | every push |
| The same, for the sandbox's Python packages | pip-audit | `pnpm security python` | Docker | every push |
| Unsafe code | Semgrep | `pnpm security code` | Docker | every push |
| Images and lockfiles | Trivy | [ci.md](ci.md#run-the-checks-locally) | Trivy | every push |
| The REST API against its own description | Schemathesis | `pnpm security:app api` | dev stack | every push |
| Every page: headers, cookies, leaks | OWASP ZAP, only looking | `pnpm security:app web` | dev stack | every push |
| Injections in what people send | OWASP ZAP, attacking | `pnpm security:app attack` | dev stack | every push |
| Files, output and chat that tell the AI what to do | A stand-in model that obeys them (`ai-tricks` in `apps/api/test` and `apps/web/test`) | `node scripts/e2e-ci.mjs ai-tricks api-ai-tricks` | dev stack | every push |
| Alerts, and whether they reach someone | promtool, and the real Prometheus, Alertmanager and Grafana | `pnpm test:monitoring` | Docker | every push |
| The Helm chart, and who may connect to whom | Helm, and a throwaway k3s | `pnpm test:helm`, with `--cluster` for the real one | Docker, and Helm or the full sandbox image | every push |
| Many people at once, and what's there afterwards | k6 | `pnpm security:app load` | dev stack | every push |
| Whether the tests notice broken code | Stryker, mutmut | `pnpm test:mutation` | the sandbox image | Sundays, and by hand |

`pnpm security` runs its four checks, and `pnpm security:app` its four.

Java's tools for this (PIT, jqwik) aren't here: nothing in the project is written in Java.

## Rights

Two suites in `apps/api/test` go through every route the API has, and fail when a new one isn't listed:

- `route-access`: nobody gets in without a session, or from outside the room or organisation.
- `room-rights`: which right each of a room's routes asks for. A route that asks for none, or a different one than listed, fails.

## Made-up inputs

`made-up.test.ts` in `packages/contracts`, `packages/workspace-model`, `apps/api` and `apps/runner` gives thousands of made-up values to what reads other people's: paths, patterns, `.env` files, Markdown, commands, git's output, the shared file tree. A failure prints the smallest input that breaks it, and a seed to run it again.

When one finds a mistake, add that input as an ordinary test beside the code. For Python, add it with `@example`: random values can take many runs to hit the same mistake twice.

## On a busy computer

Unit tests shouldn't fail because something else is running.
- **How long something takes:** count the processor's time with `process.threadCpuUsage()`, not the clock's. The clock also counts waiting for a turn.
- **Something that happens a moment later:** wait for it (`expect.poll`, `vi.waitFor`), don't sleep and then look.
- Each test may take half a minute (`vitest.config.ts`), as some do a lot.

## Whether the tests notice

Mutation testing changes the code in one small way (`<` to `<=`, a limit by one, a condition always true) and runs the tests. If they still pass, nothing checks that line.

| What's changed | Noticed | It fails under |
|---|---|---|
| Permissions, secrets, patterns, organisation rules, agents' access, published pages (`packages/contracts`) | 88% | 85% |
| Limits, the secret shield, sealing keys, webhook sign-in, errors (`apps/api`) | 87% | 85% |
| Pipelines in the sandbox (`sandbox/image/pipeline.py`), where the tests reach | 93% | 85% |

`permissions.ts` is at 100%. The files are listed in each package's `stryker.config.mjs`. To see what wasn't noticed: Stryker prints it, and `node scripts/test-python.mjs --mutants --show` does for Python (four minutes).

## The running app

`pnpm security:app` makes a room, a token and an API of its own, and removes them. It never touches your rooms.

- **`api`** makes up requests from the [REST API](api.md)'s OpenAPI description: about 900 for its 14 operations. An answer the description doesn't mention fails, so the description stays true.
- **`web`** opens 44 pages and addresses, signed out and signed in.
- **`attack`** tries SQL, scripts, paths, commands, templates, headers and addresses in 14 requests.
- **`load`** has 40 people reading while others write the same things at the same moment, then counts: every message once, never more agents than the limit, no variable lost, a flow turned on once. The live documents have a load test of their own, `apps/collab/test/load.mjs`.

## When something is found

1. Fix it, with a test.
2. If it isn't a problem here, say why in `scripts/security/accepted.mjs`: the finding, where, and the reason. An entry that says nothing about why isn't one. Old commits' false alarms go in `.gitleaksignore`.

Don't switch a rule off for the whole project unless it can't apply to any of it.

## Keeping the tools up to date

Images are pinned by digest in `scripts/security/scan.mjs` and `running-app.mjs`, Python tools by version in `scripts/test-python.mjs`, and GitHub's actions by commit. npm packages wait three days after they come out (`minimumReleaseAge` in `pnpm-workspace.yaml`), as stolen releases are usually noticed by then.
