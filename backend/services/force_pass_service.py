"""Force-pass an existing system from its latest failed review run."""
from __future__ import annotations

import copy
import json

from sqlalchemy import func, select
from sqlalchemy.orm import Session, load_only

from db.models import ReviewRun, System
from db.transactions import begin_write
from services.domain_catalog import category_fields, normalize_review_domain, stored_review_domain
from services.review_domain_state import run_domain_condition
from services.review_store import _dt, _json_dumps, _report_for_storage, prepare_review_report, save_force_pass_review, system_to_dict
from services.review_task_service import ReviewTaskError, ensure_system_has_no_active_task
from services.workbook_extraction_service import prepare_run_extractions


class ForcePassError(Exception):
    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def _confirmation_target(
    db: Session, system_id: int, review_domain: str, base_run_id: int, *, for_write: bool = False,
) -> tuple[System, ReviewRun]:
    system = db.get(System, system_id, populate_existing=for_write)
    if system is None:
        raise ForcePassError(404, "系统不存在")

    # Check the latest run *before* checking status, even when another admin has just passed it.
    query = (
        select(ReviewRun)
        .where(ReviewRun.system_id == system_id, run_domain_condition(review_domain))
        .order_by(ReviewRun.run_no.desc(), ReviewRun.id.desc()).limit(1)
    )
    if for_write:
        # The report and workbook payloads have already been prepared outside the write lock.
        query = query.options(load_only(
            ReviewRun.id, ReviewRun.status, ReviewRun.domain, ReviewRun.review_domain,
            ReviewRun.source_file_name, ReviewRun.source_file_size,
        ))
    base_run = db.scalar(query)
    if base_run is None or base_run.id != base_run_id or (for_write and base_run.status != "failed"):
        raise ForcePassError(409, "该材料域最新轮次已变化，请刷新后重新确认。")
    if base_run.status != "failed":
        raise ForcePassError(400, "仅未通过的最新审核轮次可以人工确认通过。")

    try:
        ensure_system_has_no_active_task(db, system_id)
    except ReviewTaskError as exc:
        raise ForcePassError(exc.status_code, exc.message) from exc
    return system, base_run


def force_pass_system(
    db: Session, system_id: int, review_domain: str, base_run_id: int, *, username: str, reason: str | None = None,
) -> dict:
    """Confirm only the failed domain run explicitly reviewed by the administrator."""
    if not isinstance(username, str) or not username.strip() or len(username) > 32:
        raise ForcePassError(401, "请重新登录后再确认。")
    if reason is not None:
        reason = reason.strip() if isinstance(reason, str) else ""
        if not 1 <= len(reason) <= 500 or "\0" in reason or any(0xD800 <= ord(c) <= 0xDFFF for c in reason):
            raise ForcePassError(400, "请填写 1 至 500 个字符的有效确认说明。")
    selected = normalize_review_domain(review_domain)
    if type(base_run_id) is not int or base_run_id <= 0:
        raise ForcePassError(400, "基准轮次 ID 必须为正整数，请刷新后重新确认。")
    _, base_run = _confirmation_target(db, system_id, selected, base_run_id)

    merged_report = _load_report(base_run.merged_report_json)
    raw_report = _load_report(base_run.raw_report_json) or copy.deepcopy(merged_report)
    category = category_fields(stored_review_domain(base_run.review_domain, base_run.domain))
    merged_report.pop("material_trace", None)
    raw_report.pop("material_trace", None)
    merged_report.pop("material_preflight", None)
    raw_report.pop("material_preflight", None)
    for report in (merged_report, raw_report):
        report.pop("incremental_review", None)
    merged_report.update(category)
    raw_report.update(category)
    merged_report["force_pass"] = True
    merged_report["force_pass_base_run_id"] = base_run.id
    merged_report["force_pass_base_run_no"] = base_run.run_no

    prepared = prepare_review_report(merged_report, set())
    raw_json = _json_dumps(_report_for_storage(raw_report))
    global_run_no = db.scalar(select(func.max(ReviewRun.run_no)).where(ReviewRun.system_id == system_id)) or 0
    domain_run_no = db.scalar(select(func.max(ReviewRun.domain_run_no)).where(ReviewRun.system_id == system_id, run_domain_condition(category["review_domain"]))) or 0
    candidate_run = ReviewRun(system_id=system_id, run_no=global_run_no + 1, domain_run_no=domain_run_no + 1, domain=category["domain"], review_domain=category["review_domain"])
    extractions = prepare_run_extractions(db, candidate_run, inherit_from_run_id=base_run_id)
    db.rollback()
    try:
        begin_write(db)
        system, base_run = _confirmation_target(db, system_id, selected, base_run_id, for_write=True)
        system, run = save_force_pass_review(
            db,
            system=system,
            base_run=base_run,
            username=username,
            reason=reason,
            merged_report=merged_report,
            raw_report=raw_report,
            prepared=prepared,
            prepared_raw_json=raw_json,
            prepared_extractions=extractions,
        )
        if db.get_bind().dialect.name == "postgresql":
            try:
                with db.begin_nested():
                    from services.asset_ledger.sync import enqueue_sync
                    enqueue_sync(db, run)
                db.commit()
            except Exception:
                import logging
                logging.getLogger(__name__).warning("asset_ledger_enqueue_failed run_id=%s", run.id)
    except Exception:
        db.rollback()
        raise
    return {
        "system": system_to_dict(system),
        "run": {
            "id": run.id,
            "system_id": run.system_id,
            "run_no": run.run_no,
            "domain_run_no": run.domain_run_no,
            "review_type": run.review_type,
            "status": run.status,
            "result_message": run.result_message,
            "created_at": _dt(run.created_at),
            **category,
        },
        "report": {**prepared.report, "manual_confirmation": {"username": username, "reason": reason}},
        "message": "已人工确认通过。",
    }


def _load_report(raw: str | None) -> dict:
    try:
        value = json.loads(raw or "{}")
    except json.JSONDecodeError as exc:
        raise ForcePassError(500, "审核记录 JSON 解析失败") from exc
    if not isinstance(value, dict):
        raise ForcePassError(500, "审核记录 JSON 格式异常")
    return copy.deepcopy(value)
