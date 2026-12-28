/** Mutation testing of the API's own guards: see packages/contracts/stryker.config.mjs. `pnpm test:mutation`, docs/ci.md. */
export default {
  packageManager: "pnpm",
  testRunner: "vitest",
  plugins: ["@stryker-mutator/vitest-runner"],
  coverageAnalysis: "perTest",
  mutate: [
    "src/ai/secret-shield.ts",
    "src/ai/rate-limit.ts",
    "src/automations/hook-auth.ts",
    "src/common/api-limits.ts",
    "src/common/problem.filter.ts",
    "src/runner/preview-path.ts",
    "src/vault/secret-box.ts",
    "src/vault/token-box.ts",
  ],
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
