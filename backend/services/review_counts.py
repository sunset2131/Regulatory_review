"""Counts for one worker invocation, separate from the merged report's size."""
import json

from db.models import ReviewRun, ReviewTask
from services.domain_catalog import REVIEW_DOMAINS, stored_review_domain


def summary_warning_count(summary: object) -> int:
    value = summary.get("warning_count") if isinstance(summary, dict) else None
    if isinstance(value, bool):
        return 0
    try:
        return max(0, int(value))
    except (TypeError, ValueError, OverflowError):
        return 0


def run_item_count(run: ReviewRun, *, allow_legacy_targets: bool = True) -> int | None:
    """Return a confirmed scope, or None when historical target metadata is unreliable."""
    if run.total is None or run.total < 0:
        return None
    if run.review_type != "recheck":
        return run.total
    try:
        targets = json.loads(run.target_item_names_json or "null")
        summary = json.loads(run.summary_cache_json or "{}")
    except (ValueError, TypeError):
        return None
    if not isinstance(targets, list) or not 0 < len(targets) <= run.total:
        return None
    if not all(isinstance(name, str) and name.strip() for name in targets):
        return None
    if len({name.strip() for name in targets}) != len(targets) or not isinstance(summary, dict):
        return None
    # Older runs have only the list of targets. New runs exclude retired checks.
    count = summary.get("rechecked_item_count", len(targets) if allow_legacy_targets else None)
    return count if type(count) is int and 0 <= count <= len(targets) else None


def task_result(
    task: ReviewTask, run: ReviewRun | None,
) -> tuple[ReviewRun | None, int | None, int | None]:
    """Return a verified run and its progress without loading reports or changing old rows."""
    unlinked = None, task.completed_items, task.total_items
    if run is None or task.status != "succeeded" or task.review_run_id != run.id or task.system_id != run.system_id:
        return unlinked
    review_type = {"new_full": "full", "existing_full": "full", "recheck": "recheck"}.get(task.task_type)
    if review_type != run.review_type:
        return unlinked
    domain = stored_review_domain(run.review_domain, run.domain)
    if domain not in REVIEW_DOMAINS:
        return unlinked
    if task.requested_review_domain or task.requested_domain:
        if stored_review_domain(task.requested_review_domain, task.requested_domain) != domain:
            return unlinked

    # A legacy target list alone cannot prove that all requested rules still existed.
    count = run_item_count(run, allow_legacy_targets=task.total_items is not None)
    if count is None or (review_type == "recheck" and task.total_items is not None and task.total_items < count):
        return run, task.completed_items, task.total_items
    return run, count, count
