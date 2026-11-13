"""
A pretend trainer: no GPU, no ML libraries. It reads the job, "trains" for
about 15 seconds while reporting progress, and writes a placeholder
adapter. Use it (TRAINER=dry-run) to check that EvalBench and the worker
talk to each other before installing the real stack.
"""

import sys
import time

from common import Job

job = Job(sys.argv[1])
try:
    rows = job.examples("train")
    if not rows:
        job.fail("The training file is empty.")
    epochs = job.cfg("epochs", 3)
    steps = max(6, len(rows) * epochs // 2)
    job.log(f"Dry run: {len(rows)} examples, {epochs} epochs, {job.method} on {job.base_model}")
    for i in range(steps):
        time.sleep(15 / steps)
        job.status(status="running", progress=(i + 1) / steps, detail=f"Epoch {1 + i * epochs // steps} of {epochs} · step {i + 1}/{steps}")
    adapter = job.out / "adapter"
    adapter.mkdir(exist_ok=True)
    (adapter / "README.txt").write_text("Placeholder written by the dry-run trainer.\n", encoding="utf-8")
    job.log("Dry run finished")
    job.status(status="succeeded", progress=1, detail="Done (dry run)", result={"adapter_path": str(adapter)})
except SystemExit:
    raise
except BaseException as e:  # noqa: BLE001
    job.fail(e)
