"""Read-only projections for the historical ledger and system progress."""
from collections import Counter

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select, text, tuple_
from sqlalchemy.orm import defer, load_only

from db.models import ReviewMilestoneSummary, ReviewRun, ReviewTask
from integration_router import HIDDEN_FIELDS, HIDDEN_TABLES, _ledger_ready
from services.asset_ledger.registry import allowed_tables, history_fields
from services.domain_catalog import stored_review_domain
from services.integration_privacy import clean, collect_private_values, restricted
from services.integration_queries import RUN_DOMAIN, canonical, digest, expired, missing
from services.integration_reviews import matches, pick, read_json
from services.milestone_summary_service import build_milestone_facts
from services.review_counts import task_result

TASK_DOMAIN = canonical(ReviewTask.requested_review_domain, ReviewTask.requested_domain)


def scoped_tasks(selection, stmt):
    # Linked tasks take their domain from the verified run. Never guess an unbound task's domain.
    sid = ReviewTask.system_id
    return stmt.outerjoin(ReviewRun, ReviewTask.review_run_id == ReviewRun.id).where(
        or_(and_(ReviewTask.review_run_id.is_(None), tuple_(sid, TASK_DOMAIN).in_(selection.pairs)),
            and_(ReviewRun.system_id == sid, tuple_(sid, RUN_DOMAIN).in_(selection.pairs),
                 or_(TASK_DOMAIN.is_(None), TASK_DOMAIN == RUN_DOMAIN))))


def task_count(selection):
    stmt = scoped_tasks(selection, select(func.count()).select_from(ReviewTask))
    return selection.db.scalar(stmt.where(ReviewTask.status.in_(("queued", "running"))))


def history(selection):
    db, f = selection.db, selection.f
    _ledger_ready(db)
    if not db.scalar(text("SELECT to_regclass('asset.asset_change_history') IS NOT NULL")):
        raise HTTPException(503, "资产变更历史暂不可用。")
    params = {"limit": f.limit + 1}
    clauses, visible = [], []
    for index, domain in enumerate(sorted(selection.domains)):
        systems = [sid for sid, d in selection.pairs if d == domain]
        if not systems:
            continue
        codes = []
        for code in allowed_tables(domain):
            if code in HIDDEN_TABLES or (f.table_code and f.table_code != code):
                continue
            codes.extend(code + ':' + field for field, label in history_fields(code).items()
                         if field not in HIDDEN_FIELDS and not restricted(field) and not restricted(label)
                         and (not f.field_code or field == f.field_code))
        if codes:
            visible.append(f"(system_id = ANY(:ids{index}) AND review_domain=:domain{index} "
                           f"AND (table_code || ':' || field_code) = ANY(:codes{index}))")
            params.update({f"ids{index}": systems, f"domain{index}": domain, f"codes{index}": codes})
    if not visible:
        if f.table_code or f.field_code:
            missing()
        return {"schema_version": 1, "items": [], "next_cursor": None}
    clauses.append("(" + " OR ".join(visible) + ")")
    for name in ("record_id", "operation", "source_type"):
        if getattr(f, name) is not None:
            clauses.append(f"{name}=:{name}")
            params[name] = getattr(f, name)
    for key, expr in (("from_time", "created_at>="), ("to_time", "created_at<=")):
        if getattr(f, key):
            clauses.append(expr + ":" + key)
            params[key] = getattr(f, key)
    if "before" in selection.state:
        clauses.append("id < :before")
        params["before"] = selection.state["before"]
    sql = ("SELECT id,system_id,review_domain,table_code,record_id,field_code,old_value,new_value,"
           "source_type,operation,reason,version,created_at FROM asset.asset_change_history WHERE "
           + " AND ".join(clauses) + " ORDER BY id DESC LIMIT :limit")
    rows = db.execute(text(sql), params).mappings().all()
    items = [clean({**r, "field_label": history_fields(r["table_code"])[r["field_code"]]}) for r in rows[:f.limit]]
    cursor = selection.cursor(before=items[-1]["id"]) if len(rows) > f.limit else None
    return {"schema_version": 1, "items": items, "next_cursor": cursor}


def progress(selection):
    db, f = selection.db, selection.f
    task_stmt = scoped_tasks(selection, select(ReviewTask, RUN_DOMAIN).options(
        defer(ReviewTask.request_payload_json), defer(ReviewTask.source_file_path))).where(
            or_(ReviewTask.review_run_id.is_(None), ReviewTask.review_run_id <= selection.state["max_run"]))
    if "task_max" in selection.state:
        task_stmt = task_stmt.where(ReviewTask.id <= selection.state["task_max"])
    tasks = db.execute(task_stmt).all()
    selection.state.setdefault("task_max", max((task.id for task, _ in tasks), default=0))
    linked = {}
    candidates = []
    runs = {r.id: r for r in selection.runs}
    for task, domain in tasks:
        domain = domain or stored_review_domain(task.requested_review_domain, task.requested_domain)
        row = {key: getattr(task, key) for key in (
            "system_id", "review_run_id", "task_type", "phase", "phase_label", "completed_files", "total_files",
            "started_at", "finished_at", "created_at", "last_progress_at",
            "error_code", "error_message")}
        _, row["completed_items"], row["total_items"] = task_result(task, runs.get(task.review_run_id))
        row.update(task_id=task.id, review_domain=domain, processing_status=task.status,
                   event_at=task.finished_at or task.started_at or task.created_at)
        if task.review_run_id:
            linked[task.review_run_id] = row
        elif not f.task_id and f.kind != "task":
            candidates.append({**row, "kind": "milestone", "event_id": f"task:{task.id}"})
        if not f.event_id and f.kind != "milestone":
            candidates.append({**row, "kind": "task"})
    if not f.task_id and f.kind != "task":
        summaries = {s.review_run_id: s for s in db.scalars(select(ReviewMilestoneSummary).join(
            ReviewRun, ReviewMilestoneSummary.review_run_id == ReviewRun.id).where(
            tuple_(ReviewRun.system_id, RUN_DOMAIN).in_(selection.pairs),
            ReviewRun.id <= selection.state["max_run"]).options(load_only(
                ReviewMilestoneSummary.review_run_id, ReviewMilestoneSummary.status, ReviewMilestoneSummary.summary_text)))}
        for run in runs.values():
            summary = summaries.get(run.id)
            candidates.append({"processing_status": "succeeded", **linked.get(run.id, {}),
                "kind": "milestone", "event_id": f"run:{run.id}", "system_id": run.system_id,
                "review_domain": stored_review_domain(run.review_domain, run.domain),
                "review_run_id": run.id, "review_type": run.review_type, "run_no": run.run_no,
                "review_status": run.status, "event_at": run.created_at,
                "summary_status": summary.status if summary else "pending",
                "summary_text": summary.summary_text if summary else None})
    rows = []
    for row in candidates:
        active = row["processing_status"] in ("running", "queued")
        status = row.get("review_status") or row["processing_status"]
        if (f.active is not None and f.active != active or f.status and f.status != status
                or any(getattr(f, key) is not None and row.get(key) != getattr(f, key)
                       for key in ("task_id", "event_id", "processing_status", "summary_status"))):
            continue
        row.update(status=status, system_name=selection.systems[row["system_id"]].system_name)
        if f.q:
            run = runs.get(row["review_run_id"])
            private = collect_private_values(read_json(run.merged_report_json)) if run else set()
            if not matches(clean(row, private_values=private), f.q):
                continue
        rows.append(row)
    if not rows and (f.task_id or f.event_id):
        missing()
    rows.sort(key=lambda row: (row["event_at"], row.get("event_id") or f't:{row["task_id"]}'), reverse=True)
    order = digest([(row.get("event_id"), row.get("task_id")) for row in rows])
    if selection.state.setdefault("order", order) != order:
        expired()
    offset = 0
    if "after" in selection.state:
        for i, row in enumerate(rows):
            if (row.get("event_id") or f't:{row["task_id"]}') == selection.state["after"]:
                offset = i + 1
                break
        else:
            expired()
    page = rows[offset:offset + f.limit]
    reports = {rid: read_json(raw) for rid, raw in db.execute(select(ReviewRun.id, ReviewRun.merged_report_json).where(
        ReviewRun.id.in_([r["review_run_id"] for r in page if r["review_run_id"] in runs])))}
    for index, row in enumerate(page):
        report = reports.get(row["review_run_id"], {})
        if row["kind"] == "milestone" and row["review_run_id"]:
            run = runs[row["review_run_id"]]
            facts = build_milestone_facts(run, report)
            row.update(pick(facts, "passed_items failed_items warning_items"))
        page[index] = clean(row, private_values=collect_private_values(report))
    cursor = None
    if offset + len(page) < len(rows):
        cursor = selection.cursor(after=page[-1].get("event_id") or f't:{page[-1]["task_id"]}')
    return {"schema_version": 1, "items": page, "next_cursor": cursor,
            "stats": {"total": len(rows), "by_status": dict(Counter(row["status"] for row in rows))}}
