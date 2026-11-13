import "server-only";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pLimit from "p-limit";

/**
 * Runs model-written code against hidden tests inside a throwaway Docker
 * container: no network, read-only files, capped memory, CPU and processes,
 * an unprivileged user, and a hard time limit.
 */

export interface CodeTestResult {
  passed: number;
  total: number;
  tests: { name: string; ok: boolean; message?: string }[];
  stderr: string;
  timedOut: boolean;
  extracted: string;
  ms: number;
  /** Set when the sandbox itself couldn't run (Docker missing or stopped). */
  infraError?: string;
}

const IMAGES: Record<string, string> = {
  python: "python:3.12-alpine",
  javascript: "node:22-alpine",
  typescript: "node:22-alpine",
};
const LANG_ALIASES: Record<string, string> = { python: "python", py: "python", python3: "python", javascript: "javascript", js: "javascript", node: "javascript", typescript: "typescript", ts: "typescript" };
const MARK = "@@EVALBENCH@@";

/* ---------------------------------------------------------------- */
/* Docker plumbing                                                   */
/* ---------------------------------------------------------------- */

function candidates(): string[] {
  const list: string[] = [];
  if (process.env.DOCKER_PATH) list.push(process.env.DOCKER_PATH);
  list.push("docker");
  if (process.platform === "win32") {
    if (process.env.LOCALAPPDATA) list.push(path.join(process.env.LOCALAPPDATA, "Programs", "DockerDesktop", "resources", "bin", "docker.exe"));
    list.push("C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe");
  } else {
    list.push("/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker");
  }
  return list;
}

function run(bin: string, args: string[], opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean; spawnError?: NodeJS.ErrnoException }> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let child;
    try {
      child = spawn(bin, args, { windowsHide: true });
    } catch (err) {
      resolve({ code: null, stdout, stderr, timedOut, spawnError: err as NodeJS.ErrnoException });
      return;
    }
    const cap = (s: string, add: string) => (s.length > 200_000 ? s : s + add);
    child.stdout.on("data", (d) => (stdout = cap(stdout, d.toString())));
    child.stderr.on("data", (d) => (stderr = cap(stderr, d.toString())));
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill();
        }, opts.timeoutMs)
      : null;
    const onAbort = () => child.kill();
    opts.signal?.addEventListener("abort", onAbort);
    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      resolve({ code: null, stdout, stderr, timedOut, spawnError: err as NodeJS.ErrnoException });
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

let dockerState: { at: number; bin: string | null; error: string | null } | null = null;

/** Finds a working docker binary and checks the engine is up. Cached for 20 s. */
export async function dockerStatus(force = false): Promise<{ bin: string | null; error: string | null }> {
  if (!force && dockerState && Date.now() - dockerState.at < 20_000) return dockerState;
  let found: string | null = null;
  let error = "Docker isn't installed, or isn't on the PATH. Install Docker Desktop, or set DOCKER_PATH in .env.local.";
  for (const bin of candidates()) {
    if (bin.includes(path.sep) && !fs.existsSync(bin)) continue;
    const r = await run(bin, ["info", "--format", "{{.ServerVersion}}"], { timeoutMs: 15_000 });
    if (r.spawnError) continue;
    found = bin;
    if (r.code === 0 && r.stdout.trim()) {
      error = "";
      break;
    }
    error = "Docker is installed but its engine isn't running. Start Docker Desktop and wait for it to say it's running.";
  }
  dockerState = { at: Date.now(), bin: found, error: error || null };
  return dockerState;
}

const pulling = new Map<string, Promise<string | null>>();

/** Pull an image once, the first time it's needed. Returns an error message or null. */
function ensureImage(bin: string, image: string): Promise<string | null> {
  let p = pulling.get(image);
  if (!p) {
    p = (async () => {
      const inspect = await run(bin, ["image", "inspect", image, "--format", "{{.Id}}"], { timeoutMs: 20_000 });
      if (inspect.code === 0) return null;
      const pull = await run(bin, ["pull", image], { timeoutMs: 10 * 60_000 });
      return pull.code === 0 ? null : `Couldn't download the ${image} image: ${pull.stderr.trim().slice(0, 300)}`;
    })();
    pulling.set(image, p);
    p.then((err) => err && pulling.delete(image));
  }
  return p;
}

/* ---------------------------------------------------------------- */
/* Code extraction and test harnesses                                */
/* ---------------------------------------------------------------- */

/** The answer's code: the longest fenced block in the right language, else any block, else the whole answer. */
export function extractCode(answer: string, language: string): string {
  const blocks = [...answer.matchAll(/```([\w+-]*)[^\n]*\n([\s\S]*?)```/g)].map((m) => ({ lang: LANG_ALIASES[m[1].toLowerCase()] ?? m[1].toLowerCase(), code: m[2] }));
  // TypeScript tasks also accept a JavaScript answer.
  const same = blocks.filter((b) => b.lang === language || (language === "typescript" && b.lang === "javascript"));
  const pick = (same.length ? same : blocks).sort((a, b) => b.code.length - a.code.length)[0];
  return (pick?.code ?? answer).trim() + "\n";
}

const PY_RUNNER = `import json, sys, traceback, importlib
# python -I keeps the script's folder off the import path, so add it back.
sys.path.insert(0, "/work")
results = []
try:
    import solution
    t = importlib.import_module("tests")
except Exception as e:
    print("${MARK}" + json.dumps({"name": "(load)", "ok": False, "message": "".join(traceback.format_exception_only(type(e), e)).strip()[-600:]}))
    print("${MARK}COUNT 1")
    sys.exit(0)
names = [n for n in dir(t) if n.startswith("test") and callable(getattr(t, n))]
names.sort(key=lambda n: getattr(t, n).__code__.co_firstlineno)
print("${MARK}COUNT " + str(len(names)))
for n in names:
    try:
        getattr(t, n)()
        print("${MARK}" + json.dumps({"name": n, "ok": True}))
    except Exception as e:
        msg = "".join(traceback.format_exception_only(type(e), e)).strip()
        # A bare assert says nothing, so show the line that failed.
        frames = [f for f in traceback.extract_tb(e.__traceback__) if f.filename.endswith("tests.py")]
        if frames and frames[-1].line:
            msg = msg + " at: " + frames[-1].line.strip()
        print("${MARK}" + json.dumps({"name": n, "ok": False, "message": msg[-600:]}))
    sys.stdout.flush()
`;

function pythonFiles(code: string, tests: string) {
  return {
    "solution.py": code,
    "tests.py": `from solution import *\n${tests}\n`,
    "run.py": PY_RUNNER,
  };
}

function javascriptFiles(code: string, tests: string, typescript = false) {
  // Run the answer and the tests in one CommonJS file, so either module style works.
  const cleaned = code
    .replace(/^\s*import\s+[^;\n]+from\s+['"][^'"]+['"];?\s*$/gm, "")
    .replace(/^\s*export\s+default\s+/gm, "")
    .replace(/^\s*export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm, "")
    .replace(/^\s*export\s*\{[^}]*\};?\s*$/gm, "");
  const run = `"use strict";
const assert = require("node:assert/strict");
const __tests = [];
function test(name, fn) { __tests.push([name, fn]); }
const __mark = ${JSON.stringify(MARK)};
let __loadError = null;
try {
${cleaned}
${tests}
} catch (e) { __loadError = e; }
(async () => {
  if (__loadError) { console.log(__mark + JSON.stringify({ name: "(load)", ok: false, message: String(__loadError && __loadError.stack || __loadError).slice(0, 600) })); console.log(__mark + "COUNT 1"); return; }
  console.log(__mark + "COUNT " + __tests.length);
  for (const [name, fn] of __tests) {
    try { await fn(); console.log(__mark + JSON.stringify({ name, ok: true })); }
    catch (e) { console.log(__mark + JSON.stringify({ name, ok: false, message: String(e && e.message || e).slice(0, 600) })); }
  }
})();
`;
  // Node strips TypeScript types itself (and transforms enums and namespaces).
  return typescript ? { "run.cts": run } : { "run.cjs": run };
}

/* ---------------------------------------------------------------- */
/* Public entry point                                                */
/* ---------------------------------------------------------------- */

const sandboxes = pLimit(2);

export async function runCodeTests(opts: { answer: string; language: string; tests: string; timeoutSec: number; signal?: AbortSignal }): Promise<CodeTestResult> {
  const language = LANG_ALIASES[opts.language.toLowerCase()] ?? opts.language.toLowerCase();
  const code = extractCode(opts.answer, language);
  const empty = { passed: 0, total: 0, tests: [], stderr: "", timedOut: false, extracted: code.slice(0, 4000), ms: 0 };
  const image = IMAGES[language];
  if (!image) return { ...empty, infraError: `No sandbox for "${opts.language}". Use python, javascript or typescript.` };
  if (!opts.tests.trim()) return { ...empty, infraError: "This code-tests grader has no tests." };

  const docker = await dockerStatus();
  if (!docker.bin || docker.error) return { ...empty, infraError: docker.error ?? "Docker not found." };
  const pullError = await ensureImage(docker.bin, image);
  if (pullError) return { ...empty, infraError: pullError };

  return sandboxes(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "evalbench-"));
    const name = `evalbench-${crypto.randomBytes(5).toString("hex")}`;
    try {
      const files = language === "python" ? pythonFiles(code, opts.tests) : javascriptFiles(code, opts.tests, language === "typescript");
      for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), body);
      const cmd =
        language === "python"
          ? ["python", "-I", "-B", "-u", "run.py"]
          : language === "typescript"
            ? ["node", "--experimental-transform-types", "--disable-warning=ExperimentalWarning", "run.cts"]
            : ["node", "run.cjs"];
      const started = performance.now();
      const r = await run(
        docker.bin!,
        [
          "run", "--rm", "--name", name,
          "--network", "none",
          "--memory", "512m", "--memory-swap", "512m",
          "--cpus", "1",
          "--pids-limit", "128",
          "--read-only", "--tmpfs", "/tmp:rw,size=64m",
          "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
          "--user", "65534:65534",
          "-e", "PYTHONDONTWRITEBYTECODE=1",
          "-v", `${dir}:/work:ro`, "-w", "/work",
          image, ...cmd,
        ],
        { timeoutMs: opts.timeoutSec * 1000 + 5000, signal: opts.signal },
      );
      const ms = Math.round(performance.now() - started);
      if (r.timedOut) await run(docker.bin!, ["kill", name], { timeoutMs: 10_000 });

      const lines = r.stdout.split(/\r?\n/).filter((l) => l.startsWith(MARK));
      const countLine = lines.find((l) => l.startsWith(MARK + "COUNT "));
      const tests = lines
        .filter((l) => !l.startsWith(MARK + "COUNT "))
        .map((l) => {
          try {
            return JSON.parse(l.slice(MARK.length)) as { name: string; ok: boolean; message?: string };
          } catch {
            return null;
          }
        })
        .filter((t): t is { name: string; ok: boolean; message?: string } => !!t);
      let total = Math.max(countLine ? Number(countLine.slice(MARK.length + 6)) || 0 : 0, tests.length);
      // A timeout counts as a failed test, so a hang can't look like "0 of 0".
      if (r.timedOut) {
        tests.push({ name: "(time limit)", ok: false, message: `Stopped after ${opts.timeoutSec}s; ${Math.max(0, total - tests.length)} test(s) didn't finish.` });
        total = Math.max(total, tests.length);
      }
      const otherOut = r.stdout.split(/\r?\n/).filter((l) => l && !l.startsWith(MARK)).join("\n");
      return {
        passed: tests.filter((t) => t.ok).length,
        total,
        tests,
        stderr: [r.stderr, otherOut].filter(Boolean).join("\n").trim().slice(-2000),
        timedOut: r.timedOut,
        extracted: code.slice(0, 4000),
        ms,
      };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
