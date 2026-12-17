import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Production builds go to a side folder (NEXT_DIST_DIR=.next-build) and are swapped in before
  // the reload, so the running server never reads a half-written build. Default: .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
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
