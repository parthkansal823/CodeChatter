/**
 * Half a minute for each test, not five seconds: on a computer busy with other work, tests that do a lot would stop for lack of their turn. Those that
 * say how long something may take count the processor's time (process.threadCpuUsage), not the clock's.
 */
import { defineConfig } from "vitest/config";

export default defineConfig({ test: { testTimeout: 30_000 } });
