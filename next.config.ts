import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pages read the local SQLite database on every request, so they render
  // dynamically (`export const dynamic = "force-dynamic"`) rather than using
  // Cache Components.
  serverExternalPackages: ["@libsql/client", "libsql"],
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
