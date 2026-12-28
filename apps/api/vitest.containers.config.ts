/** Tests on a PostgreSQL and a Valkey of their own (Testcontainers), started for the run and thrown away. They need Docker: `pnpm --filter @codechatter/api test:containers`. */
import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["src/**/*.container.test.ts"], testTimeout: 30_000, hookTimeout: 120_000, fileParallelism: false } });
