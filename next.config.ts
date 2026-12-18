import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Production builds go to a side folder (NEXT_DIST_DIR=.next-build) and are swapped in before
  // the reload, so the running server never reads a half-written build. Default: .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  typescript: {
    // The production VM (1 GB RAM) runs out of memory in the build's type-check step, so the
    // deploy sets NEXT_SKIP_TYPECHECK=1. Types are still enforced: `pnpm typecheck` runs in the
    // git pre-push hook (.husky/pre-push), so nothing reaches the server unchecked.
    ignoreBuildErrors: process.env.NEXT_SKIP_TYPECHECK === "1",
  },
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Bug attachments and project documents: up to 5 files × 10 MB, plus multipart overhead.
    serverActions: { bodySizeLimit: "55mb" },
    agentUpgrade: "security",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
