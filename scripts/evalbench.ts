/**
 * Command-line runner. Uses the same engine, database and budgets as the web app.
 *
 *   npm run eval -- suites
 *   npm run eval -- models [search]
 *   npm run eval -- estimate --suite smoke-test --models mock:oracle,mock:echo
 *   npm run eval -- run --suite smoke-test --models mock:oracle --repeats 2 --cap 1
 *   npm run eval -- resume <runId> [--cap 2]
 *   npm run eval -- show <runId>
 */
import readline from "node:readline/promises";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const C = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
};

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=");
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith("--")) flags[k] = argv[++i];
      else flags[k] = true;
    } else positional.push(a);
  }
  return { positional, flags };
}

const list = (v: string | true | undefined) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);
const num = (v: string | true | undefined) => (typeof v === "string" && v.trim() !== "" ? Number(v) : undefined);

function table(rows: (string | number)[][], header: string[]) {
  const all = [header, ...rows.map((r) => r.map(String))];
  const widths = header.map((_, i) => Math.max(...all.map((r) => stripAnsi(String(r[i] ?? "")).length)));
  const line = (r: (string | number)[]) => r.map((c, i) => String(c) + " ".repeat(widths[i] - stripAnsi(String(c)).length)).join("  ");
  console.log(C.bold(line(header)));
  for (const r of rows) console.log(line(r));
}
const stripAnsi = (s: string) => s.replace(/\x1b\[\d+m/g, "");

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0] ?? "help";

  // Imported after the env loads, so keys are visible to the server modules.
  const { loadSuites } = await import("@/server/suites");
  const { listModels } = await import("@/server/models");
  const runsMod = await import("@/server/runs");
  const { getBudgets } = await import("@/server/budgets");
  const { money } = runsMod;

  switch (cmd) {
    case "suites": {
      const { suites, errors } = loadSuites();
      table(
        suites.map((s) => [s.id, s.name, s.category, s.cases.length]),
        ["id", "name", "category", "cases"],
      );
      for (const e of errors) console.log(C.red(`✗ ${e.file}: ${e.error}`));
      return;
    }

    case "models": {
      const q = (positional[1] ?? "").toLowerCase();
      const models = (await listModels()).filter((m) => m.available && !m.hidden && (!q || `${m.id} ${m.name}`.toLowerCase().includes(q)));
      table(
        models.slice(0, 200).map((m) => [m.id, m.name, m.inputPrice == null ? "?" : `$${m.inputPrice}`, m.outputPrice == null ? "?" : `$${m.outputPrice}`]),
        ["id", "name", "in $/M", "out $/M"],
      );
      if (!models.length) console.log(C.dim("No runnable models. Add keys to .env.local and refresh models in the app."));
      return;
    }

    case "estimate":
    case "run": {
      const budgets = await getBudgets();
      const spec = {
        suiteIds: list(flags.suite ?? flags.suites),
        modelIds: list(flags.models ?? flags.model),
        repeats: num(flags.repeats) ?? 1,
        temperature: num(flags.temperature),
        maxOutputTokens: num(flags["max-tokens"]),
        budgetCap: num(flags.cap) ?? budgets.defaultRunCap,
      };
      const { estimate } = await runsMod.prepareRun(spec);
      printEstimate(estimate, money);
      if (estimate.budget.blocked) {
        console.log(C.red(`\nCan't start: ${estimate.budget.blocked}`));
        process.exitCode = 1;
        return;
      }
      if (cmd === "estimate") return;

      if (!flags.yes) {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        const prompt = estimate.budget.needsApproval
          ? `\nThis is above your ${money(budgets.approvalThreshold)} approval threshold. Type "yes" to start: `
          : `\nStart this run? [y/N] `;
        const answer = (await rl.question(prompt)).trim().toLowerCase();
        rl.close();
        if (!(estimate.budget.needsApproval ? answer === "yes" : answer === "y" || answer === "yes")) {
          console.log("Not started.");
          return;
        }
      }
      const run = await runsMod.createRun(spec, { name: typeof flags.name === "string" ? flags.name : undefined, approved: true });
      console.log(C.dim(`\nRun ${run.id}. Watch it in the app at /runs/${run.id}. Ctrl-C stops it; resume later with: npm run eval -- resume ${run.id}\n`));
      await execute(runsMod, run.id);
      return;
    }

    case "resume": {
      const id = positional[1];
      if (!id) throw new Error("Usage: resume <runId> [--cap 2]");
      await execute(runsMod, id, num(flags.cap));
      return;
    }

    case "show": {
      const id = positional[1];
      if (!id) throw new Error("Usage: show <runId>");
      await printSummary(runsMod, id);
      return;
    }

    default:
      console.log(`EvalBench command line

  suites                          List suites
  models [search]                 List models you can run
  estimate --suite a,b --models x,y [--repeats n] [--cap 2]
  run      --suite a,b --models x,y [--repeats n] [--cap 2] [--temperature t] [--max-tokens n] [--yes]
  resume <runId> [--cap 2]        Finish a stopped or interrupted run
  show <runId>                    Print a run's results`);
  }
}

type RunsMod = typeof import("@/server/runs");

async function execute(runsMod: RunsMod, runId: string, budgetCap?: number) {
  const total = await countItems(runsMod, runId);
  let finished = total.done;
  const onEvent = (ev: import("@/server/runs").RunEvent) => {
    if (ev.type !== "item") return;
    const it = ev.item;
    if (it.status !== "done" && it.status !== "error") return;
    finished++;
    const mark = it.status === "error" ? C.red("✗") : it.score == null ? C.dim("·") : it.score >= 1 ? C.green("✓") : it.score > 0 ? C.yellow("◐") : C.red("✗");
    const cost = it.cached ? C.dim("cached") : it.cost == null ? "?" : runsMod.money(it.cost);
    const detail = it.status === "error" ? C.red(it.error ?? "") : `${it.latencyMs ?? "?"} ms  ${cost}`;
    console.log(`${C.dim(`[${String(finished).padStart(String(total.all).length)}/${total.all}]`)} ${mark} ${it.modelId}  ${it.suiteId}/${it.caseId}#${it.repeat + 1}  ${C.dim(detail)}`);
  };
  runsMod.runBus.on(runId, onEvent);
  const { done } = await runsMod.startRun(runId, { budgetCap });

  let stopping = false;
  process.on("SIGINT", () => {
    if (stopping) process.exit(1);
    stopping = true;
    console.log(C.yellow("\nStopping… (Ctrl-C again to force)"));
    runsMod.cancelRun(runId).catch(() => {});
  });
  await done;
  runsMod.runBus.off(runId, onEvent);
  await printSummary(runsMod, runId);
}

async function countItems(runsMod: RunsMod, runId: string) {
  const d = await runsMod.getRun(runId);
  if (!d) throw new Error(`No run "${runId}"`);
  return { all: d.items.length, done: d.items.filter((i) => i.status === "done" || i.status === "error").length };
}

async function printSummary(runsMod: RunsMod, runId: string) {
  const d = await runsMod.getRun(runId);
  if (!d) throw new Error(`No run "${runId}"`);
  const { run, items } = d;
  const { money } = runsMod;
  const byModel = new Map<string, typeof items>();
  for (const it of items) byModel.set(it.modelId, [...(byModel.get(it.modelId) ?? []), it]);
  console.log(`\n${C.bold(run.name)}  ${statusColor(run.status)}  spent ${money(run.charged)} of ${money(run.spec.budgetCap)} cap`);
  if (run.stopReason) console.log(C.yellow(run.stopReason));
  const rows = [...byModel.entries()].map(([modelId, its]) => {
    const done = its.filter((i) => i.status === "done");
    const scored = done.filter((i) => i.score != null);
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    const score = avg(scored.map((i) => i.score!));
    const costs = done.map((i) => i.cost).filter((c): c is number => c != null);
    const lat = avg(done.map((i) => i.latencyMs).filter((x): x is number => x != null));
    return {
      score,
      row: [
        modelId,
        score == null ? "—" : `${Math.round(score * 100)}%`,
        `${done.length}/${its.length}`,
        its.filter((i) => i.status === "error").length || "",
        costs.length ? money(avg(costs)!) : "?",
        money(costs.reduce((a, b) => a + b, 0)),
        lat == null ? "—" : `${Math.round(lat)} ms`,
      ],
    };
  });
  rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  console.log();
  table(
    rows.map((r) => r.row),
    ["model", "score", "done", "errors", "cost/task", "total", "latency"],
  );
}

function statusColor(s: string) {
  if (s === "completed") return C.green(s);
  if (s === "failed" || s === "cancelled") return C.red(s);
  return C.yellow(s);
}

function printEstimate(e: import("@/lib/budget-types").RunEstimate, money: (n: number) => string) {
  console.log(`\n${C.bold("Estimate")}  ${e.items} tasks${e.cached ? ` (${e.cached} cached, free)` : ""}`);
  table(
    e.byModel.map((m) => [m.label, m.items, m.unknownPrice ? C.yellow("unknown price") : money(m.likely), money(m.worst)]),
    ["model", "tasks", "likely", "worst case"],
  );
  console.log(`\n${C.bold("Likely")} ${C.cyan(money(e.likely))}   worst case ${money(e.worst)}   run cap ${money(e.budget.runCap)}`);
  const left = [e.budget.dailyRemaining != null ? `${money(e.budget.dailyRemaining)} left today` : null, e.budget.monthlyRemaining != null ? `${money(e.budget.monthlyRemaining)} left this month` : null].filter(Boolean);
  if (left.length) console.log(C.dim(left.join(" · ")));
  for (const w of e.warnings) console.log(C.yellow(`! ${w}`));
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error(C.red(err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
