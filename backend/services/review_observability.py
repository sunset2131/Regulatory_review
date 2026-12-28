"""Bounded persistent logging and task progress shared with worker threads."""
from __future__ import annotations

import json
import logging
import os
import threading
import time
from contextlib import contextmanager
from datetime import datetime
from logging.handlers import RotatingFileHandler

from sqlalchemy import update

from config import LOG_DIR
from db.models import ReviewTask
from services.review_recovery import worker_filter


PHASE_LABELS = {
    "reading_archive": "读取压缩包", "extracting": "解压材料", "detecting_domain": "识别材料类型",
    "parsing": "解析文件", "classifying": "分类材料", "reviewing": "提取与审核检查项",
    "extracting_workbooks": "提取标准清单", "persisting": "保存审核结果", "cleanup": "清理临时文件",
    "completed": "审核完成", "failed": "审核失败",
}
_tracker = None


class PollingAccessFilter(logging.Filter):
    def filter(self, record):
        arguments = record.args
        return not (isinstance(arguments, tuple) and len(arguments) >= 5 and "/api/review-tasks" in str(arguments[2]) and arguments[4] == 200)


def configure_logging() -> None:
    access_logger = logging.getLogger("uvicorn.access")
    if not any(isinstance(item, PollingAccessFilter) for item in access_logger.filters):
        access_logger.addFilter(PollingAccessFilter())
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    formatter = logging.Formatter("%(asctime)s [%(levelname)s] pid=%(process)d thread=%(threadName)s %(name)s: %(message)s")
    for handler in root.handlers:
        handler.setFormatter(formatter)
    if not root.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(formatter)
        root.addHandler(handler)
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    if not any(getattr(handler, "review_log", False) for handler in root.handlers):
        handler = RotatingFileHandler(LOG_DIR / f"review-{datetime.now():%Y%m%d}-{os.getpid()}.log", maxBytes=20 * 1024 * 1024, backupCount=3, encoding="utf-8")
        handler.review_log = True
        handler.setFormatter(formatter)
        root.addHandler(handler)
    cutoff = time.time() - 8 * 86400
    for path in LOG_DIR.glob("review-*.log*"):
        try:
            if path.stat().st_mtime < cutoff:
                path.unlink()
        except OSError:
            pass


def progress(phase: str | None = None, **fields) -> None:
    if _tracker is not None:
        _tracker.advance(phase, **fields)


def progress_snapshot(task_id: int) -> dict[str, int]:
    """Copy only observed counters before opening a terminal write transaction."""
    tracker = _tracker
    if tracker is None or tracker.task_id != task_id:
        return {}
    with tracker.lock:
        return {key: tracker.fields[key] for key in (
            "completed_files", "total_files", "completed_items", "total_items",
        ) if tracker.fields.get(key) is not None}


def finish_progress(task_id: int, outcome: str) -> None:
    tracker = _tracker
    if tracker is not None and tracker.task_id == task_id:
        tracker.finish(outcome)


@contextmanager
def report_rendering(run_id: int, kind: str):
    """Time only PDF/XLSX generation. Download wait and SQL are already tracked by the HTTP layer."""
    started = time.monotonic()
    outcome = "failed"
    try:
        yield
        outcome = "succeeded"
    finally:
        logging.getLogger(__name__).info(
            "report_rendered run_id=%s format=%s outcome=%s elapsed_ms=%s",
            run_id, kind, outcome, round((time.monotonic() - started) * 1000),
        )


class TaskProgress:
    def __init__(self, session_factory, task_id):
        self.session_factory = session_factory
        self.task_id = task_id
        self.fields = {}
        self.lock = threading.RLock()
        self.owner_thread = threading.get_ident()
        self.stopping = threading.Event()
        self.last_flush = 0.0
        self.phase_start = self.start = time.monotonic()
        self.stage_seconds: dict[str, float] = {}
        self.finished = False
        self.thread = threading.Thread(target=self._heartbeat, name="review-heartbeat", daemon=True)

    def _close_phase(self, now):
        # Partition one worker's wall time. Never sum overlapping durations from file or AI workers.
        phase = self.fields.get("phase") or "initializing"
        if phase != "initializing" and phase not in PHASE_LABELS:
            phase = "other"
        self.stage_seconds[phase] = self.stage_seconds.get(phase, 0) + (now - self.phase_start)
        self.phase_start = now

    def finish(self, outcome: str):
        with self.lock:
            if self.finished:
                return
            self.finished = True
            now = time.monotonic()
            self._close_phase(now)
            stages = {key: round(seconds * 1000) for key, seconds in self.stage_seconds.items()}
            logging.getLogger(__name__).info(
                "review_stage_timings task_id=%s outcome=%s elapsed_ms=%s stages_ms=%s",
                self.task_id, outcome, round((now - self.start) * 1000),
                json.dumps(stages, separators=(",", ":")),
            )

    def advance(self, phase=None, **fields):
        with self.lock:
            if self.finished:
                return
            # 文件计数会由并行检查项上报。只有编排线程切换全局阶段，
            # 审核期间的懒解析及单线程目录回退均计入该批审核的墙钟时间。
            current = self.fields.get("phase")
            nested_parse = current == "reviewing" and phase in ("parsing", "classifying")
            if phase and phase != current and not nested_parse and threading.get_ident() == self.owner_thread:
                self._close_phase(time.monotonic())
                self.fields.update(phase=phase, phase_label=PHASE_LABELS.get(phase, phase))
            self.fields.update(fields, last_progress_at=datetime.utcnow())
            if time.monotonic() - self.last_flush >= 2:
                self._flush()
            logging.getLogger(__name__).info(
                "review_progress task_id=%s phase=%s completed_files=%s total_files=%s completed_items=%s total_items=%s",
                self.task_id, self.fields.get("phase"), self.fields.get("completed_files"), self.fields.get("total_files"),
                self.fields.get("completed_items"), self.fields.get("total_items"),
            )

    def _flush(self):
        try:
            with self.session_factory() as db:
                db.execute(update(ReviewTask).where(ReviewTask.id == self.task_id, ReviewTask.status == "running", *worker_filter()).values(**self.fields, heartbeat_at=datetime.utcnow()))
                db.commit()
            self.last_flush = time.monotonic()
        except Exception:
            logging.getLogger(__name__).exception("review_progress_write_failed task_id=%s", self.task_id)

    def _heartbeat(self):
        while not self.stopping.wait(30):
            with self.lock:
                if self.finished:
                    return
                self._flush()
                logging.getLogger(__name__).info(
                    "review_heartbeat task_id=%s phase=%s phase_wait_seconds=%.1f last_progress_at=%s",
                    self.task_id, self.fields.get("phase"), time.monotonic() - self.phase_start,
                    self.fields.get("last_progress_at"),
                )

    def __enter__(self):
        global _tracker
        _tracker = self
        self.thread.start()
        return self

    def __exit__(self, *_args):
        global _tracker
        self.stopping.set()
        self.finish("interrupted")
        self.thread.join(timeout=5)
        _tracker = None
