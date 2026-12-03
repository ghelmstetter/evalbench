# EvalBench

**Test language and image models on your own work, not on someone else's benchmark.**

EvalBench is a self-hosted eval harness. Write test suites for the things you care about (coding tasks, cover letters, stories, images), run the major labs' models and open-weight ones on them side by side, and see who does best, how much it costs, and how consistent they are. It runs on your machine with your own API keys.

![Results: leaderboard and charts](docs/screenshots/results.png)

## What it does

- **Runs models on your suites** from OpenAI, Anthropic, Google, xAI, Mistral, DeepSeek, OpenRouter, Groq, Together, Fireworks, and local models through Ollama or LM Studio. Models are discovered automatically, with prices.
- **Grades answers** with hidden code tests in a Docker sandbox, a panel of LLM judges with rubrics (judges from the same lab as the answer are left out), checks for text and length, an AI-tell detector ("delve", "it's not just X, it's Y", em-dash habits) and a repeated-phrase check. For images: a vision judge, text-in-image checks and size checks.
- **Keeps spending in check**: an estimate before every run, hard caps per run, per model, per day and per month, an answer cache so repeats are free, and runs that stop cleanly at a limit and resume later.
- **Shows the results**: a leaderboard, cost-vs-quality frontier, radar, consistency box plots, trends over time, and every answer side by side with each grader's reasoning.
- **Blind arena**: pick the better of two anonymous answers; votes become Bradley–Terry ratings with confidence ranges. Your judge panel can vote too.
- **Fine-tuning experiments**: collect examples, distill answers from a strong teacher model, and test whether a fine-tune beats a well-prompted base model. Train on OpenAI, Together, your own GPU or a cloud GPU.
- **Edit suites in the browser** with form and YAML modes, live validation, and a one-case test before you save.

| | |
|---|---|
| ![Every answer side by side](docs/screenshots/side-by-side.png) | ![Image gallery with judges](docs/screenshots/gallery.png) |
| **Side by side**: every model's answer to a case, with AI tells highlighted and judge reasoning. | **Images**: a gallery by prompt and model, with a compare slider. |
| ![Arena ratings](docs/screenshots/arena.png) | ![Suite editor](docs/screenshots/suite-editor.png) |
| **Arena**: blind votes become ratings with error ranges. | **Suite editor**: form and YAML modes, checked as you type. |

There's a [read-only demo](#the-demo) with canned results.

## Quick start

Needs Node.js 20 or later. Docker is optional (for code tests).

```bash
git clone <this repository>
cd evalbench
npm install
cp .env.example .env.local   # then paste in the keys you have
npm run dev
```

Open http://localhost:3000, go to **Models** and press **Refresh all**. OpenRouter's public catalog loads even with no keys, and every provider you have a key for adds its own model list.

To try a run without spending anything, go to **New run**, pick the **Smoke test** suite and the free **Mock** models, and start it. The mock models (an oracle, an echo, a flaky one, an expensive one, two image models) exist to test suites, graders, budgets and the arena without keys.

On Windows you can double-click `start.bat` instead: it installs packages the first time, starts the server and opens the browser. In PowerShell, use `npm.cmd` if script execution is disabled.

## Results

The **Results** page ranks every model you've tested, with a cell for each suite. Each cell uses the model's most recent run of that suite, so re-running replaces old numbers instead of averaging with them. Scores are averaged over a case's repeats first, then across cases.

- Text and image models have separate boards. Pick which suites count toward the overall score; models that ran every picked suite rank first.
- Open a suite to see every case for every model, then click a case to read all the answers side by side, with their grader details.
- With repeats, a suite shows each model's **repeat spread** (how much its score moves between tries) and **variety** (how different its repeated answers are, which matters for creative work).
- Tick two models to compare them **head to head**: cases won, tied and lost on every suite both have run, biggest gaps first.
- A dot marks results from an older version of a suite, so you know to re-run them.

Charts (Apache ECharts, colors validated for color-blind readers on the dark surface):

- **Cost vs. quality**: score against cost per task on a log scale. The dashed frontier joins the models nothing beats for the money.
- **Strengths by suite**: a radar of the top three models (or the ones you tick) across the suites they all ran; grouped bars when there are fewer than three.
- **How consistent each model is**: a box plot of case scores, with every case as a dot.
- On each suite page: **score over time** across runs, and cost vs. quality for that suite alone.

## Arena

The **Arena** shows two models' answers to the same prompt with their names hidden. Pick the better one (or a tie, or "both bad") with a click or the arrow keys, and the names appear. It suits creative writing, cover letters and images, where an automatic score only goes so far.

- Matchups go to the case and model pair with the fewest votes, so coverage stays even. Sides are random, and the page never receives the model names before you vote.
- Votes become ratings with the Bradley–Terry model, on an Elo-like scale (1000 is average). Each rating has a 95% range from resampling the votes; overlapping ranges mean the order isn't settled yet.
- A head-to-head grid shows how often each model beat each other one.
- **Let the judges vote**: your judge panel votes too, with a cost estimate and a cap before anything is spent. Each judge sees every pair in both orders, and if its pick flips with the order the vote is a tie, which cancels position bias. Judges sit out matchups involving their own lab, and their ratings are kept separate from yours.

## Fine-tuning and distillation

**Fine-tune & distill** answers one question: does a fine-tuned model beat a well-prompted one on your own examples?

1. **Collect examples** in a dataset: prompts with the answers you'd want. Paste JSONL or CSV, take reference answers from a suite, write them one by one, or have a strong teacher model write them (output distillation), with a cost estimate first. About one in five is held out for testing.
2. **Run the experiment**: EvalBench writes a suite from the held-out examples with three versions of each (plain, with your style guide, and with three training examples in the prompt) and a judge that scores answers against your ideal ones.
3. **Train** on one of these targets. Each shows a cost estimate and stops at your cap and time limit.
   - OpenAI's fine-tuning API.
   - Together AI, for LoRA on open-weight models.
   - Your own GPU machine running the [training worker](worker/README.md).
   - A cloud GPU (Modal or RunPod) running the same worker.
   - A free mock trainer, for trying the flow.
4. **Compare**: the trained model joins the catalog with its lineage (base model, dataset, job). Run the experiment on it and the dataset page tells you whether fine-tuning beat simply prompting the base model better.

The worker also does preference tuning (DPO) and logit distillation (a student learning a teacher's full next-token probabilities), sized so a 7B teacher and 1.5B student fit in 8 GB. The **Compute** page shows each target's status and anything billing right now.

## Spending controls

- **Estimates before you start:** the likely cost (from past answer lengths, or the suite's typical length) and the worst case (every answer hitting its length limit), per model and per suite.
- **Hard caps:** before each call, EvalBench sets aside the most that call could cost and won't start it if that could break a limit. Limits are per run, per model, per day and per month (set them in **Settings**).
- **Approval threshold:** runs likely to cost more than this need a second confirmation.
- **Caching:** an identical request (same model, prompt, settings and repeat number) is answered from the cache for free.
- **Resume:** a run that stops at a limit keeps its results. Raise the cap and resume to finish it. Resuming also retries tasks that failed.

Prices come from each provider or from OpenRouter's catalog, and can be corrected on the Models page. Most provider dashboards also let you set a spending limit on your account, which is a good backstop.

## Command line

The same engine, database and limits, from a terminal:

```bash
npm run eval -- suites
npm run eval -- models claude
npm run eval -- estimate --suite smoke-test --models mock:oracle,mock:echo
npm run eval -- run --suite smoke-test --models mock:oracle,mock:echo --repeats 3 --cap 1
npm run eval -- resume <runId> --cap 2
npm run eval -- show <runId>
```

Runs started from the command line show up live in the app too.

## Writing suites

Suites are YAML files in [`suites/`](suites/README.md). See that folder's README for the format and the graders available.

The **Suites** page edits them in the browser:

- **Form mode** covers every suite, case and grader option, including judge rubrics and code tests. **YAML mode** is a full editor with highlighting; lines with problems are marked.
- Every change is checked as you type, the way the loader will read it, with line numbers.
- **Test a case** before saving: pick up to six models and see each answer, its score and every grader's verdict. Tests use the answer cache (running the same case again is free) and respect your spending limits.
- New suites start from a template (coding, writing, creative, image or blank), or duplicate an existing one. Deleting moves the file to `suites/.trash`, so nothing is lost.

EvalBench ships with starter suites for coding (30 Python and TypeScript tasks), cover letters, creative writing, image generation and image understanding. The cover-letter suite uses a sample résumé; save your own as `suites/fixtures/cover-letters/resume.local.md` and it's used instead, without ever being committed.

## Code sandbox

Code-test graders run each answer in a Docker container with no network, read-only files, 512 MB of memory, one CPU and a time limit. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it; Settings shows a "Code sandbox" card that turns green when it's ready. The first code test downloads `python:3.12-alpine` and `node:22-alpine`. Without Docker, code tests are skipped and left out of scores.

On Windows, Docker Desktop needs WSL 2 and the Windows hypervisor. If it won't start:

- **"WSL update required"**: in an administrator PowerShell, run `wsl --install --no-distribution`, then restart.
- **"A reboot is required to complete the WSL installation" after you restarted**: Windows may have deferred the change. Restart with `shutdown /r /t 0` from an administrator prompt.
- **"Windows hypervisor is not running"**: run `bcdedit /set hypervisorlaunchtype auto` as administrator, then restart. Virtualization must also be on in the BIOS.

## How keys and data are handled

- Keys live only in `.env.local`, which is git-ignored. They're read by the server and never sent to the browser.
- Results live in a SQLite database outside the project folder: `%APPDATA%\evalbench\harness.db` on Windows, `~/Library/Application Support/evalbench/` on macOS, `~/.local/share/evalbench/` on Linux. Set `HARNESS_DB_FILE` to move it.

## What's built

| # | Milestone | State |
|---|---|---|
| 1 | Skeleton: app shell, database, providers, automatic model discovery | Done |
| 2 | Run engine: suite files, run grid, caching, cost and latency tracking, spending limits, command line | Done |
| 3 | Graders: AI-tell detector, LLM judge panel, code sandbox (needs Docker Desktop) | Done |
| 4 | Starter suites: coding, cover letters, creative writing, image generation and understanding | Done |
| 5 | Results: leaderboard, comparisons, output viewer | Done |
| 6 | Charts: radar, cost vs. quality frontier, heatmap, box plots, trends | Done |
| 7 | Arena: blind A/B voting with Elo | Done |
| 8 | Suite editor | Done |
| 9 | Fine-tuning and distillation, with your own and cloud GPU compute | Done |
| 10 | Vercel demo and open-source release | Done |

## The demo

The demo is a build with `NEXT_PUBLIC_DEMO_MODE=true`: read-only, no keys, serving a snapshot of results from `demo/`.

To publish your own:

1. Run some suites locally, then build the snapshot:

   ```bash
   npm run export-demo                    # every finished run
   npm run export-demo -- --runs r1,r2    # or just some
   ```

   It writes `demo/harness.db` and `demo/images/`. It refuses to include a run whose prompts contain text from your private `.local` files (like your own résumé), and it leaves fine-tuning datasets out unless you pass `--with-datasets`. API keys are never stored in the database.

2. Commit `demo/` and push.
3. In Vercel, import the repository and set the environment variables `NEXT_PUBLIC_DEMO_MODE=true` and, for the banner's link, `NEXT_PUBLIC_REPO_URL=https://github.com/<you>/<repo>`. The default build settings work.

The snapshot in this repository was made with the mock models, so it shows how EvalBench works rather than how real models compare.

## Contributing

Issues and pull requests are welcome. Before opening a PR, run `npm run lint`, `npm run typecheck` and `npm run build`; CI runs the same checks. New graders go in `src/server/graders.ts` (document them in `suites/README.md`), new providers in `src/lib/providers.ts` and `src/server/call-model.ts`. Please keep pages working with the mock models, so changes can be tried without keys.

## Stack

Next.js 16 (App Router), TypeScript, Tailwind CSS 4, the Vercel AI SDK for model calls, SQLite through libSQL and Drizzle ORM. Charts use Apache ECharts.

After changing `src/db/schema.ts`, run `npx drizzle-kit generate` to add a migration. It's applied automatically on the next request.

## License

[MIT](LICENSE)
