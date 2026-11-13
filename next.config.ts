import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pages read the local SQLite database on every request, so they render
  // dynamically (`export const dynamic = "force-dynamic"`) rather than using
  // Cache Components.
  serverExternalPackages: ["@libsql/client", "libsql"],
  experimental: {
    // The dev MCP server also writes every browser console message to
    // .next/dev/logs. On Windows the file watcher picked those writes up,
    // so each page load triggered a rebuild and a reload, forever.
    mcpServer: false,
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
