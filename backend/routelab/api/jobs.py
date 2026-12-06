"""Background job manager.

Long optimizations and benchmarks run in a bounded thread pool so the event
loop keeps serving requests. Each job owns a CancelToken; streaming clients
read the job's append-only list of generation snapshots with a cursor.
"""

from __future__ import annotations

import threading
import time
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from ..optimization.base import CancelToken


@dataclass
class Job:
    id: str
    kind: str
    status: str = "queued"  # queued | running | completed | cancelled | failed
    progress: float = 0.0
    message: str = ""
    error: Optional[str] = None
    created_at: float = field(default_factory=time.time)
    finished_at: Optional[float] = None
    cancel: CancelToken = field(default_factory=CancelToken)
    result: Any = None
    stream: list[dict] = field(default_factory=list)  # append-only (snapshots, events)
    meta: dict = field(default_factory=dict)
    lock: threading.Lock = field(default_factory=threading.Lock)

    def push(self, item: dict) -> None:
        with self.lock:
            self.stream.append(item)

    def read_from(self, cursor: int) -> list[dict]:
        with self.lock:
            return self.stream[cursor:]

    @property
    def done(self) -> bool:
        return self.status in ("completed", "cancelled", "failed")

    def public(self) -> dict:
        return {"id": self.id, "kind": self.kind, "status": self.status, "progress": round(self.progress, 4),
                "message": self.message, "error": self.error, "created_at": self.created_at,
                "finished_at": self.finished_at}


class JobManager:
    def __init__(self, max_workers: int = 2, max_jobs_kept: int = 50):
        self._pool = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="routelab-job")
        self._jobs: dict[str, Job] = {}
        self._order: list[str] = []
        self._max_kept = max_jobs_kept
        self._lock = threading.Lock()

    def submit(self, kind: str, fn: Callable[[Job], Any], meta: Optional[dict] = None) -> Job:
        job = Job(id=f"{kind[:3]}-{uuid.uuid4().hex[:10]}", kind=kind, meta=meta or {})
        with self._lock:
            self._jobs[job.id] = job
            self._order.append(job.id)
            while len(self._order) > self._max_kept:
                old = self._order.pop(0)
                if self._jobs[old].done:
                    del self._jobs[old]
                else:
                    self._order.append(old)
                    break

        def runner() -> None:
            if job.cancel.cancelled:
                job.status = "cancelled"
                job.finished_at = time.time()
                return
            job.status = "running"
            try:
                job.result = fn(job)
                job.status = "cancelled" if job.cancel.cancelled else "completed"
                job.progress = 1.0 if job.status == "completed" else job.progress
            except Exception as exc:  # surfaced to the client verbatim
                job.status = "failed"
                job.error = f"{type(exc).__name__}: {exc}"
                job.meta["traceback"] = traceback.format_exc(limit=5)
            finally:
                job.finished_at = time.time()

        self._pool.submit(runner)
        return job

    def get(self, job_id: str) -> Optional[Job]:
        return self._jobs.get(job_id)

    def list(self, kind: Optional[str] = None) -> list[Job]:
        return [j for j in self._jobs.values() if kind is None or j.kind == kind]

    def shutdown(self) -> None:
        for j in self._jobs.values():
            j.cancel.cancel()
        self._pool.shutdown(wait=False, cancel_futures=True)
