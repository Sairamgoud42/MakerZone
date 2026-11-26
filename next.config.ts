import type { NextConfig } from "next";

import { validateEnv } from "./src/lib/env/schema";

// Fail fast on `next dev` / `next build` if the environment is incomplete.
validateEnv(process.env);

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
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
