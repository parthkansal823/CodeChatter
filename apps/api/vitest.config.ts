/**
 * The dev watcher compiles the tests into dist/ as well. Run only the real ones: this version
 * of Vitest no longer leaves dist/ out by itself, so each test ran twice, the copy possibly out of date.
 * The ones that need Docker have a run of their own (vitest.containers.config.ts).
 * Half a minute for each test, as in the runner: on a busy computer, five seconds isn't always enough, nor one second for what a test waits to see.
 */
import { defineConfig } from "vitest/config";

export default defineConfig({ test: { exclude: ["**/node_modules/**", "dist/**", "**/*.container.test.ts"], testTimeout: 30_000, expect: { poll: { timeout: 10_000 } } } });
