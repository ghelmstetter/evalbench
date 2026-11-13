"""
Evalbench training worker.

A small HTTP server that runs fine-tuning and distillation jobs, one at a
time, on whatever GPU it's running on: eluk2 at home, or a rented cloud GPU.
Evalbench submits jobs, polls their status and cancels them; this server
never decides anything about money, but it does enforce each job's time
limit itself, as a second line of defense.

Run:  uvicorn server:app --host 0.0.0.0 --port 8800
Env:  WORKER_TOKEN   shared secret; Evalbench sends it as a Bearer token
      WORK_DIR       where jobs, adapters and logs go (default ~/.evalbench-worker/runs)
      TRAINER        "unsloth" (default) or "dry-run" to test without a GPU
      OLLAMA_EXPORT  "1" to export finished models to Ollama (needs ollama)
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel

HERE = Path(__file__).resolve().parent
# Outside the repo by default, and no .pyc files: when the worker runs inside the Evalbench
# folder (for a dry run), files written there make Next's dev server reload pages in a loop.
WORK_DIR = Path(os.environ.get("WORK_DIR", Path.home() / ".evalbench-worker" / "runs")).resolve()
sys.dont_write_bytecode = True
os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
TOKEN = os.environ.get("WORKER_TOKEN", "")
TRAINER = os.environ.get("TRAINER", "unsloth")
WORK_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Evalbench worker")


def auth(authorization: str = Header(default="")) -> None:
    if TOKEN and authorization != f"Bearer {TOKEN}":
        raise HTTPException(status_code=401, detail="Bad or missing token")


class JobIn(BaseModel):
    job_id: str
    base_model: str
    method: str  # sft | dpo | distill-output | distill-logits
    config: dict = {}
    train_jsonl: str
    holdout_jsonl: str = ""
    time_limit_min: int | None = None


# One job runs at a time; the rest wait. State lives in each job folder, so a restart doesn't lose finished jobs.
lock = threading.Lock()
queue: list[str] = []
current: dict = {"id": None, "proc": None, "started": 0.0}


def job_dir(job_id: str) -> Path:
    safe = "".join(c for c in job_id if c.isalnum() or c in "-_")
    if not safe:
        raise HTTPException(status_code=400, detail="Bad job id")
    return WORK_DIR / safe


def read_status(d: Path) -> dict:
    try:
        return json.loads((d / "status.json").read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return {"status": "queued", "progress": 0, "detail": "Waiting", "log": []}


def write_status(d: Path, **kw) -> None:
    s = read_status(d)
    s.update(kw)
    tmp = d / "status.json.tmp"
    tmp.write_text(json.dumps(s), encoding="utf-8")
    tmp.replace(d / "status.json")


def gpu_info() -> tuple[str, float | None]:
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=10).stdout.strip()
        name, mem = [x.strip() for x in out.splitlines()[0].split(",")]
        return name, round(float(mem) / 1024, 1)
    except Exception:
        return ("none (dry run)" if TRAINER == "dry-run" else "no GPU found"), None


def runner() -> None:
    """Background loop: start the next queued job when nothing is running, and enforce time limits."""
    while True:
        with lock:
            proc = current["proc"]
            if proc is not None and proc.poll() is not None:
                d = job_dir(current["id"])
                s = read_status(d)
                if s.get("status") not in ("succeeded", "failed", "cancelled"):
                    write_status(d, status="failed", error=f"The trainer exited with code {proc.returncode}. See train.log on the worker.")
                current.update(id=None, proc=None, started=0.0)
            elif proc is not None:
                spec = json.loads((job_dir(current["id"]) / "job.json").read_text(encoding="utf-8"))
                limit = spec.get("time_limit_min")
                if limit and time.time() - current["started"] > limit * 60:
                    stop(current["id"], f"Stopped at the {limit}-minute limit")
            if current["proc"] is None and queue:
                start_next()
        time.sleep(2)


def start_next() -> None:
    job_id = queue.pop(0)
    d = job_dir(job_id)
    spec = json.loads((d / "job.json").read_text(encoding="utf-8"))
    script = "dry_run.py" if TRAINER == "dry-run" else ("distill_logits.py" if spec["method"] == "distill-logits" else "train.py")
    log = open(d / "train.log", "ab")
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    proc = subprocess.Popen([sys.executable, "-u", str(HERE / script), str(d)], stdout=log, stderr=subprocess.STDOUT, cwd=str(HERE), creationflags=flags, start_new_session=os.name != "nt")
    current.update(id=job_id, proc=proc, started=time.time())
    write_status(d, status="running", detail="Loading the model", started_at=time.time())


def stop(job_id: str, reason: str) -> None:
    d = job_dir(job_id)
    if current["id"] == job_id and current["proc"] is not None:
        p = current["proc"]
        try:
            if os.name == "nt":
                p.send_signal(signal.CTRL_BREAK_EVENT)
            else:
                os.killpg(p.pid, signal.SIGTERM)
            p.wait(timeout=20)
        except Exception:
            p.kill()
        current.update(id=None, proc=None, started=0.0)
    elif job_id in queue:
        queue.remove(job_id)
    write_status(d, status="cancelled", detail=reason)


threading.Thread(target=runner, daemon=True).start()


@app.get("/health")
def health(_: None = Depends(auth)) -> dict:
    name, vram = gpu_info()
    return {"ok": True, "gpu": name, "vram_gb": vram, "trainer": TRAINER, "busy": current["id"] is not None, "queue": len(queue), "disk_free_gb": round(shutil.disk_usage(WORK_DIR).free / 1e9, 1)}


@app.post("/jobs")
def submit(job: JobIn, _: None = Depends(auth)) -> dict:
    d = job_dir(job.job_id)
    if d.exists() and read_status(d).get("status") in ("queued", "running"):
        return {"id": job.job_id}
    d.mkdir(parents=True, exist_ok=True)
    (d / "train.jsonl").write_text(job.train_jsonl, encoding="utf-8")
    (d / "holdout.jsonl").write_text(job.holdout_jsonl, encoding="utf-8")
    (d / "job.json").write_text(json.dumps(job.model_dump(exclude={"train_jsonl", "holdout_jsonl"})), encoding="utf-8")
    write_status(d, status="queued", progress=0, detail="Waiting for the GPU" if current["id"] else "Starting", log=[], error=None, result=None)
    with lock:
        queue.append(job.job_id)
    return {"id": job.job_id}


@app.get("/jobs/{job_id}")
def status(job_id: str, _: None = Depends(auth)) -> dict:
    d = job_dir(job_id)
    if not d.exists():
        raise HTTPException(status_code=404, detail="No such job")
    s = read_status(d)
    if s.get("status") == "queued" and job_id in queue:
        s["detail"] = f"Waiting for the GPU ({queue.index(job_id) + 1} in line)"
    return s


@app.post("/jobs/{job_id}/cancel")
def cancel(job_id: str, _: None = Depends(auth)) -> dict:
    with lock:
        stop(job_id, "Cancelled from Evalbench")
    return {"ok": True}
