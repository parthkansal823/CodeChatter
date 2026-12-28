import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

import type { NextConfig } from "next";

// This machine's LAN addresses, so a phone on the same Wi-Fi can load the dev
// server through http://<ip>:8080 (Next blocks unknown dev origins otherwise).
const lanHosts = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === "IPv4" && !i.internal)
  .map((i) => i!.address);

// Tunnel hosts etc. come from EXTRA_ORIGINS in the root .env, the same list the
// API and collab servers trust (packages/auth/src/origins.ts).
const rootEnv = resolve(process.cwd(), "../../.env");
const extraOrigins = process.env.EXTRA_ORIGINS ?? (existsSync(rootEnv) ? parseEnv(readFileSync(rootEnv, "utf8")).EXTRA_ORIGINS : "");
const extraHosts = (extraOrigins ?? "")
  .split(",")
  .map((origin) => URL.parse(origin.trim())?.hostname)
  .filter((host): host is string => Boolean(host));

const nextConfig: NextConfig = {
  // Standalone server for the Docker image (infra/docker/app.Dockerfile). Trace
  // from the monorepo root so workspace packages are bundled with it.
  output: "standalone",
  outputFileTracingRoot: resolve(process.cwd(), "../.."),
  reactCompiler: true,
  typedRoutes: true,
  poweredByHeader: false,
  // In dev the app is reached through Caddy at localhost:8080, not :3000.
  allowedDevOrigins: ["localhost", "127.0.0.1", ...lanHosts, ...extraHosts],
  experimental: {
    // Development only: where a slow page's time goes, in Next's dev tools and `next experimental-request-insights`.
    requestInsights: true,
    // Links pressed while offline go through when the connection's back (components/app/offline-banner.tsx says so meanwhile).
    useOffline: true,
    // New packages need the owner's say, and CI already checks for security advisories (pnpm audit).
    agentUpgrade: false,
  },
  headers: async () => [
    // The edge says this too (infra/caddy/Caddyfile). Pages get their security policy in proxy.ts.
    { source: "/:path*", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }] },
    // The files' icons (scripts/file-icons.mjs) change only with a release: a room asks for a few dozen, so don't ask again on each visit.
    { source: "/file-icons/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=2592000" }] },
  ],
  turbopack: {
    rules: {
      // The Monaco VS Code packages' CSS, as the text their registerCss() injects (scripts/monaco-css-loader.cjs).
      "*.css": {
        condition: { all: ["foreign", { path: /@codingame[\\/]monaco-vscode-/ }] },
        loaders: [resolve(process.cwd(), "scripts/monaco-css-loader.cjs")],
        as: "*.js",
      },
    },
  },
};

export default nextConfig;
