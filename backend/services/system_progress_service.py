"""Current progress for the internal system list, independent of the history window."""
from datetime import UTC

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from db.models import ReviewRun, ReviewTask
from services.domain_catalog import stored_review_domain
from services.review_domain_state import canonical_domain_column


def _timestamp(value):
    if value is None:
        return None
    return (value if value.tzinfo else value.replace(tzinfo=UTC)).isoformat().replace("+00:00", "Z")


def domain_summary(run):
    """One shape for list projections and the full history's updated header."""
    return {
        "review_domain": stored_review_domain(run.review_domain, run.domain),
        "run_id": run.id, "run_no": run.run_no, "domain_run_no": run.domain_run_no,
        "review_type": run.review_type, "status": run.status, "failed": run.failed, "total": run.total,
        "average_score": run.average_score, "created_at": _timestamp(run.created_at),
    }


def load_system_progress(db: Session) -> dict[int, dict]:
    """Read only small columns for the winning rows, even on old databases.

    A cached latest id alone cannot prove either system or domain ownership.
    Rank the real rows with the same order as report history, including BM/OS.
    """
    progress = {}
    category = canonical_domain_column(ReviewRun.review_domain, ReviewRun.domain)
    ranked = select(
        ReviewRun.id,
        func.count().over(partition_by=ReviewRun.system_id).label("run_count"),
        func.row_number().over(
            partition_by=(ReviewRun.system_id, category),
            order_by=(ReviewRun.run_no.desc(), ReviewRun.id.desc()),
        ).label("position"),
    ).subquery()
    runs = select(
        ReviewRun.system_id, ReviewRun.id, ReviewRun.run_no, ReviewRun.domain_run_no,
        ReviewRun.review_domain, ReviewRun.domain, ReviewRun.review_type,
        ReviewRun.status, ReviewRun.failed, ReviewRun.total, ReviewRun.average_score,
        ReviewRun.created_at, ranked.c.run_count,
    ).join(ranked, ranked.c.id == ReviewRun.id).where(ranked.c.position == 1)
    for run in db.execute(runs):
        system = progress.setdefault(run.system_id, {"run_count": run.run_count, "domain_summaries": {}})
        summary = domain_summary(run)
        system["domain_summaries"][summary["review_domain"]] = summary

    # A failed new-system task with no system_id is visible only in Tasks.
    # Matching this by name would attach an event to a different system.
    active = ReviewTask.status.in_(("queued", "running"))
    target_domain = canonical_domain_column(ReviewTask.requested_review_domain, ReviewTask.requested_domain)
    chronological = (func.coalesce(ReviewTask.finished_at, ReviewTask.created_at).desc(), ReviewTask.id.desc())
    latest = select(
        ReviewTask.id, active.label("active"),
        func.row_number().over(
            partition_by=(ReviewTask.system_id, active, target_domain),
            order_by=chronological,
        ).label("position"),
    ).where(ReviewTask.system_id.is_not(None)).subquery()
    tasks = select(
        ReviewTask.system_id, ReviewTask.id, ReviewTask.requested_review_domain, ReviewTask.requested_domain,
        ReviewTask.source_review_domain, ReviewTask.material_domain_action, ReviewTask.status,
        func.coalesce(ReviewTask.finished_at, ReviewTask.last_progress_at, ReviewTask.started_at,
                      ReviewTask.created_at).label("updated_at"),
        latest.c.active,
    ).join(latest, latest.c.id == ReviewTask.id).where(latest.c.position == 1).order_by(*chronological)
    for task in db.execute(tasks):
        system = progress.setdefault(task.system_id, {})
        target = task.requested_review_domain or task.requested_domain
        summary = {
            "id": task.id, "status": task.status, "review_domain": stored_review_domain(target, None) if target else None,
            "source_review_domain": task.source_review_domain, "material_domain_action": task.material_domain_action,
            "updated_at": _timestamp(task.updated_at),
        }
        system.setdefault("active_task" if task.active else "latest_task", summary)
        if target and not task.active:
            system.setdefault("latest_tasks_by_domain", {})[summary["review_domain"]] = summary
    return progress
