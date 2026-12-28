/** Mutation testing: Stryker breaks the rules below one small way at a time, and a test should notice each. `pnpm test:mutation`, docs/ci.md. */
export default {
  packageManager: "pnpm",
  testRunner: "vitest",
  // Named, because pnpm keeps it where Stryker does not look by itself.
  plugins: ["@stryker-mutator/vitest-runner"],
  coverageAnalysis: "perTest",
  // Who may do what, what counts as a secret, and what's let into a room: a test that wouldn't notice these breaking is worth nothing.
  mutate: ["src/permissions.ts", "src/secrets.ts", "src/globs.ts", "src/org-policy.ts", "src/agent-access.ts", "src/published.ts"],
  ignoreStatic: true,
  disableTypeChecks: true,
  reporters: ["clear-text", "json"],
  clearTextReporter: { allowColor: false, logTests: false, reportTests: false },
  jsonReporter: { fileName: ".stryker-tmp/report.json" },
  tempDirName: ".stryker-tmp/sandbox",
  // Also after a run that failed: vitest would run the copies too.
  cleanTempDir: "always",
  thresholds: { high: 90, low: 80, break: 85 },
};
