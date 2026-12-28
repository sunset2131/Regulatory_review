"""Recover a task once, only from its original archive before any model dispatch."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import time
from pathlib import Path
from zipfile import is_zipfile

from sqlalchemy import update

import config
from db.models import ReviewTask, System
from db.transactions import begin_write
from services.evidence_policy import submission_policy

logger = logging.getLogger(__name__)


class DispatchStopped(BaseException):
    """Stop every fallback/retry path, including optional model enrichment."""


def enabled():
    return os.environ.get("REVIEW_RECOVERY_ENABLED", "").strip().lower() in {"1", "true", "yes", "y", "on"}


def generation():
    value = os.environ.get("REVIEW_TASK_GENERATION")
    return int(value) if value else None


def worker_filter():
    current = generation()
    return () if current is None else (ReviewTask.execution_generation == current,)


def _fingerprint(task):
    from pipeline.incremental import VERSION, SETTINGS, TEMPLATE_VERSION, RULES_VERSION

    feedback = json.loads(task.material_feedback_json or "{}")
    identity = [getattr(task, key) for key in (
        "task_type", "system_id", "base_run_id", "requested_system_name", "requested_review_domain",
        "requested_domain", "previous_review_domain", "previous_domain", "material_domain_action",
        "source_review_domain", "source_base_run_id", "source_file_path", "source_file_name",
        "source_file_size", "request_payload_json", "contacts_version",
    )]
    settings = {key: config.setting(key, getattr(config, key, None)) for key in SETTINGS}
    active = {**config.settings_values(), **config.document_service_settings()}
    settings.update({key: value for key, value in active.items()
                     if key.startswith(("AI_", "DOCUMENT_SERVICE_", "REVIEW_", "MATERIAL_CLASSIFICATION_"))
                     or key in ("ZIP_FILENAME_ENCODING", "MAX_TEXT_LENGTH")})
    rules = hashlib.sha256((Path(__file__).resolve().parents[1] / "rules.json").read_bytes()).hexdigest()
    data = [1, identity, feedback.get("incremental"), feedback.get("evidence_policy"), submission_policy(),
            rules, VERSION, TEMPLATE_VERSION, RULES_VERSION, settings]
    # Never store settings, credentials, contact information, or material here.
    return hashlib.sha256(json.dumps(data, sort_keys=True, default=str).encode()).hexdigest()


def _file_hash(task):
    root = config.UPLOAD_DIR.resolve()
    path = (root / task.source_file_path).resolve()
    if not path.is_relative_to(root) or not path.is_file() or path.stat().st_size != task.source_file_size:
        return None
    if not is_zipfile(path):
        return None
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def register(task):
    if not enabled() or task.material_domain_action == "switch_domain":
        return
    try:
        digest = _file_hash(task)
        if digest:
            task.recovery_json = json.dumps({"zip": digest, "inputs": _fingerprint(task),
                                             "expires": time.time() + 86400, "resumed": False})
    except Exception:
        # Unavailable recovery is never grounds to reject an otherwise valid new upload.
        logger.warning("recovery_registration_skipped")


def claim(task):
    task.execution_generation += 1
    if not enabled() or not task.recovery_json:
        task.recovery_json = None
        return None
    try:
        data = json.loads(task.recovery_json)
        if not isinstance(data, dict) or type(data.get("deadline", 0)) not in (int, float):
            raise ValueError()
    except ValueError:
        return 0  # expire corrupted recovery data without stopping the entire queue
    now = time.time()
    if "deadline" not in data:
        data["deadline"] = now + config.setting("REVIEW_TASK_TIMEOUT", config.REVIEW_TASK_TIMEOUT)
        task.recovery_json = json.dumps(data)
    return data["deadline"]


def _check_target(db, task):
    from services.review_task_runner import _system_baseline
    from services.review_task_service import validated_task_contacts
    from services.system_identity import ensure_new_name

    if task.task_type == "new_full":
        if task.requested_system_name:
            ensure_new_name(db, task.requested_system_name, exclude_task_id=task.id)
        validated_task_contacts(db, task.task_type, json.loads(task.request_payload_json)["contacts"])
    else:
        system = db.get(System, task.system_id)
        if system is None or system.contacts_version != task.contacts_version:
            raise ValueError("system changed")
        if _system_baseline(db, system, task.requested_review_domain)[1] != task.base_run_id:
            raise ValueError("baseline changed")


def check_inputs(db, task):
    data = json.loads(task.recovery_json)
    if not enabled() or data["inputs"] != _fingerprint(task):
        raise ValueError("configuration changed")
    if min(data["expires"], data.get("deadline", float("inf"))) <= time.time():
        raise ValueError("expired")
    _check_target(db, task)
    return data


def resume(db, task):
    if (not enabled() or not task.recovery_json or task.review_run_id or task.domain_switch_applied
            or task.material_domain_action == "switch_domain"):
        return False
    try:
        data = check_inputs(db, task)
        if (data["resumed"] or not data["zip"] or data["zip"] != _file_hash(task)
                or (task.status == "running" and "deadline" not in data)):
            return False
    except Exception:
        logger.warning("recovery_validation_failed task_id=%s", task.id)
        return False
    data["resumed"] = True
    task.recovery_json = json.dumps(data)
    task.status, task.phase, task.phase_label = "queued", "queued", "中断后重新排队"
    task.current_file = task.completed_files = task.total_files = None
    task.completed_items = task.total_items = task.started_at = task.heartbeat_at = task.last_progress_at = None
    feedback = json.loads(task.material_feedback_json or "{}")
    feedback.pop("material_trace", None)
    feedback["recovered"] = True
    task.material_feedback_json = json.dumps(feedback, ensure_ascii=False)
    task.material_trace_json = None
    return True


def before_model(session_factory=None):
    """Serialize against restart recovery before allowing a worker to send anything."""
    current = generation()
    if current is None or not enabled():
        return False
    if session_factory is None:
        from db.session import SessionLocal
        session_factory = SessionLocal
    try:
        with session_factory() as db:
            begin_write(db)
            result = db.execute(update(ReviewTask).where(
                ReviewTask.id == int(os.environ["REVIEW_TASK_ID"]),
                ReviewTask.status == "running", ReviewTask.execution_generation == current,
            ).values(recovery_json=None))
            if result.rowcount != 1:
                raise DispatchStopped()
            db.commit()
    except Exception as exc:
        raise DispatchStopped() from exc
    return True
