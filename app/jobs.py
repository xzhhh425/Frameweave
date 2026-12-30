"""Serialize expensive work on this machine. Requests and preview playback stay responsive."""

import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from threading import Event, Lock

from .domain import EditError, uid

log = logging.getLogger(__name__)
ACTIVE = {"queued", "running"}


class Cancelled(Exception):
    pass


@dataclass
class Job:
    pid: str
    title: str
    kind: str
    id: str = field(default_factory=uid)
    status: str = "queued"
    stage: str = "等待处理"
    progress: float = 0
    result: dict | None = None
    cancel: Event = field(default_factory=Event)

    def update(self, fraction: float, stage: str):
        if self.cancel.is_set():
            raise Cancelled
        self.progress = min(0.999, fraction)
        self.stage = stage

    def public(self):
        return {
            "id": self.id,
            "title": self.title,
            "kind": self.kind,
            "status": self.status,
            "progress": self.progress,
            "stage": self.stage,
            "result": self.result,
        }


class Jobs:
    def __init__(self):
        self.jobs: dict[str, Job] = {}
        self.lock = Lock()
        self.worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="video")

    @staticmethod
    def _run(job: Job, task: Callable):
        job.status = "running"
        try:
            job.result = task(job)
            job.progress, job.stage, job.status = 1, "完成", "done"
        except Cancelled:
            job.stage, job.status = "已取消", "cancelled"
        except EditError as e:
            job.stage, job.status = str(e), "failed"
        except Exception:
            log.exception("Failed %s task", job.kind)
            job.stage, job.status = "本地处理失败，请检查磁盘空间及 FFmpeg 日志。", "failed"

    def submit(self, pid: str, title: str, kind: str, task: Callable) -> dict:
        job = Job(pid, title, kind)
        with self.lock:
            if len(self.jobs) >= 150:
                finished = [k for k, v in self.jobs.items() if v.status not in ACTIVE]
                for key in finished[:50]:
                    del self.jobs[key]
            self.jobs[job.id] = job
            self.worker.submit(self._run, job, task)
        return job.public()

    def get(self, key: str):
        with self.lock:
            if key not in self.jobs:
                raise EditError("任务记录已过期，请刷新工程。", 404)
            return self.jobs[key]

    def check_idle(self, pid: str):
        with self.lock:
            if any(j.pid == pid and j.status in ACTIVE for j in self.jobs.values()):
                raise EditError("请先等待或取消当前工程的处理任务。", 409)

    def running(self, pid: str):
        with self.lock:
            return [j.public() for j in self.jobs.values() if j.pid == pid and j.status in ACTIVE]
