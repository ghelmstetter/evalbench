# Evalbench

A personal LLM eval harness. Compare models from the major labs and many open-weight models on test suites you write: coding, cover letters, creative writing, image generation, or anything else.

Runs locally with your own API keys. A read-only demo build with canned results can be hosted on Vercel.

## Quick start

```bash
npm install
cp .env.example .env.local   # then paste in the keys you have
npm run dev
```

Open http://localhost:3000, go to **Models** and press **Refresh all**. OpenRouter's public catalog loads even with no keys, and every provider you have a key for adds its own model list.

On Windows PowerShell, use `npm.cmd` if script execution is disabled.

## How keys are handled

- Keys live only in `.env.local`, which is git-ignored.
- They're read by the server and never sent to the browser.
- The Providers page shows which keys are set, never their values.

## Status

| # | Milestone | State |
|---|---|---|
| 1 | Skeleton: app shell, database, providers, automatic model discovery | Done |
| 2 | Run engine: suite files, run grid, caching, cost and latency tracking | Next |
| 3 | Graders: deterministic checks, AI-tell detector, LLM judge panel, code sandbox | |
| 4 | Starter suites: coding, cover letters, creative writing, image generation | |
| 5 | Core UI: model and suite pickers, live run view, leaderboard, output viewer | |
| 6 | Charts: radar, cost vs. quality frontier, heatmap, box plots, trends | |
| 7 | Arena: blind A/B voting with Elo | |
| 8 | Suite editor | |
| 9 | Fine-tuning and distillation, with local (eluk2) and cloud GPU compute | |
| 10 | Vercel demo and open-source release | |

## Stack

Next.js 16 (App Router), TypeScript, Tailwind CSS 4, SQLite through libSQL and Drizzle ORM. Charts will use Apache ECharts.

The database is a single file at `data/harness.db`, created and migrated on first run. After changing `src/db/schema.ts`, run `npx drizzle-kit generate` to add a migration.

## License

MIT
