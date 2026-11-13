import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pages read the local SQLite database on every request, so they render
  // dynamically (`export const dynamic = "force-dynamic"`) rather than using
  // Cache Components.
  serverExternalPackages: ["@libsql/client", "libsql"],
  // Files the server reads at runtime, which a serverless deploy (Vercel) must ship with
  // every function: suites, the AI-tell rules, migrations and the demo snapshot.
  outputFileTracingIncludes: {
    "/**": ["./suites/**/*", "./config/**/*", "./drizzle/**/*", "./demo/**/*"],
  },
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
