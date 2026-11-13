"""Helpers shared by the trainers: reading the job, reporting progress."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path


class Job:
    def __init__(self, d: str) -> None:
        self.dir = Path(d)
        self.spec = json.loads((self.dir / "job.json").read_text(encoding="utf-8"))
        self.config: dict = self.spec.get("config") or {}
        self.out = self.dir / "output"
        self.out.mkdir(exist_ok=True)

    @property
    def base_model(self) -> str:
        return self.spec["base_model"]

    @property
    def method(self) -> str:
        return self.spec["method"]

    def cfg(self, key: str, default):
        v = self.config.get(key)
        return default if v in (None, "") else type(default)(v) if default is not None else v

    def examples(self, split: str = "train") -> list[dict]:
        p = self.dir / f"{split}.jsonl"
        if not p.exists():
            return []
        return [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]

    def status(self, **kw) -> None:
        p = self.dir / "status.json"
        try:
            s = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            s = {}
        if "line" in kw:
            s["log"] = (s.get("log") or [])[-50:] + [kw.pop("line")]
        s.update(kw)
        tmp = self.dir / "status.json.tmp"
        tmp.write_text(json.dumps(s), encoding="utf-8")
        tmp.replace(p)

    def log(self, text: str) -> None:
        print(time.strftime("%H:%M:%S"), text, flush=True)
        self.status(line=text)

    def fail(self, err: BaseException | str) -> None:
        self.status(status="failed", error=str(err)[:2000], detail="Failed")
        print("FAILED:", err, file=sys.stderr, flush=True)
        sys.exit(1)
