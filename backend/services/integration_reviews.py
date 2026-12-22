"""Public projections of review snapshots, grouped by system, domain and run."""
from collections import Counter
import json

from fastapi import HTTPException
from sqlalchemy import select

from db.models import ReviewItem, ReviewRun, ReviewTask
from integration_router import _run_payload
from pipeline.workbook_review import workbook_kinds
from services import integration_materials, integration_workbooks
from services.domain_catalog import rule_family, system_type
from services.integration_privacy import clean, collect_private_values, restricted
from services.integration_queries import RUN_DOMAIN, Extractions, Monitor, Reviews
from services.report_export import get_rectification_items
from services.review_store import item_to_dict, run_to_dict

PAGE_BYTES = 4 * 1024 * 1024
CHUNK_BYTES = 1024 * 1024
MAX_RECORD_BYTES = 16 * 1024 * 1024


def pick(data, keys):
    return {key: data[key] for key in keys.split() if key in data}


def read_json(raw):
    try:
        result = json.loads(raw or "{}")
    except (TypeError, ValueError):
        return {}
    return result if isinstance(result, dict) else {}


def size(value):
    return len(json.dumps(value, ensure_ascii=False, default=str).encode())


def summary(run):
    info = run_to_dict(run)
    return {**_run_payload(run), **pick(info, "warning_count expected_item_count completed_item_count review_scope")}


def system_info(selection, sid):
    system = selection.systems[sid]
    domains = selection.domains_for(sid)
    latest = {d: summary(selection.latest[sid, d]) for d in domains if (sid, d) in selection.latest}
    totals = {key: sum(r[key] for r in latest.values()) for key in ("total", "passed", "failed", "warning_count")}

    def weighted(key, places):
        samples = [(r[key], max(r["total"], 1)) for r in latest.values() if r[key] is not None]
        if samples:
            return round(sum(v * w for v, w in samples) / sum(w for _, w in samples), places)

    return clean({
        "system_id": sid, "system_name": system.system_name, "system_alias": system.system_alias,
        "review_domains": domains, "system_types": sorted({system_type(d) for d in domains}),
        "latest_reviews": latest, "run_counts": {d: selection.counts[sid, d] for d in domains},
        "last_review_at": max((r["created_at"] for r in latest.values()), default=None),
        "status": selection.status(sid, domains), "average_score": weighted("average_score", 2),
        "coverage_rate": weighted("coverage_rate", 4), **totals,
        "pass_rate": round(totals["passed"] / totals["total"], 4) if totals["total"] else None,
    })


def overview(selection):
    from services.integration_events import task_count
    statuses = Counter(selection.status(sid, selection.domains_for(sid)) for sid in selection.systems)
    scored = []
    for sid in selection.systems:
        runs = [selection.latest[sid, d] for d in selection.domains_for(sid) if (sid, d) in selection.latest]
        samples = [(r.average_score, max(1, r.total)) for r in runs if r.average_score is not None]
        if samples:
            score = sum(v * w for v, w in samples) / sum(w for _, w in samples)
            scored.append((max(r.created_at for r in runs), sid, round(score, 2)))
    recent = sorted(scored, reverse=True)[:8]
    return {"total": len(selection.systems), "passed": statuses["passed"], "failed": statuses["failed"],
            "pass_rate": round(statuses["passed"] / len(selection.systems), 4) if selection.systems else None,
            "sample_count": len(recent), "recent_average_score": round(sum(r[2] for r in recent) / len(recent), 2) if recent else None,
            "active_tasks": task_count(selection)}


def field_values(fields, evidence):
    refs = {entry.get("field_name"): entry for entry in evidence}
    for name, original in fields.items():
        if restricted(name):
            continue
        field = original if isinstance(original, dict) else {"value": original}
        value = field.get("value")
        data = {"name": name, "found": field.get("found", value is not None and value != ""), "value": value}
        data.update(pick(field, "confidence evidence page page_number line cell coordinates"))
        ref = refs.get(name, {})
        data.update(pick(ref, "evidence_id source_id"))
        if ref:
            data.update(evidence_run_id=ref.get("source_run_id"), evidence_run_no=ref.get("source_run_no"),
                        source_file_name=ref.get("file_name"))
        yield data


def check(db, run, domain, item, raw, books, private):
    data = item_to_dict(item)
    stored = data.pop("raw_item")
    fields = data.pop("fields") or stored.get("fields") or {}
    if raw is not None:
        data = pick(data, "review_item_id system_id item_name")
        data.update(pick(raw, "score score_level pass_threshold reason deductions score_detail scored_by "
                               "missing_fields critical_missing_fields optional_missing_fields semantic_findings "
                               "critical_semantic_findings suggestions workbook_validation asset_cross_check"))
        data["passed"] = raw.get("pass", raw.get("passed"))
        data["review_status"] = raw.get("review_status", "passed" if data["passed"] else "failed")
        fields = raw.get("fields", {})
    if not isinstance(fields, dict):
        fields = {}
    validation = data.get("workbook_validation")
    if isinstance(validation, dict):
        validation.pop("reviewed_files", None)
        for key in ("violations", "advisories"):
            entries = validation.get(key) or []
            total = validation.get(key + "_total", validation.get("total_" + key))
            if isinstance(entries, list) and isinstance(total, int):
                validation[key + "_stored"] = len(entries)
                if total > len(entries):
                    validation["truncated"] = True
    data.pop("pass", None)
    data.pop("id", None)
    data.pop("run_id", None)
    evidence, materials = integration_materials.sources(db, run, item)
    refs = [pick(book, "workbook_type sheet_name source_run_id status") for book in books
            if book["workbook_type"] in workbook_kinds(rule_family(domain), item.item_name)]
    if raw is not None:
        evidence = [e for e in evidence if e.get("field_name") in fields and e.get("source_run_id") == run.id]
        materials = [m for m in materials if m.get("source_run_id") == run.id]
    # Collect sensitive values before discarding their labels so repeats in prose are removed too.
    projected = clean({**data, "sensitive_context": fields, "fields": list(field_values(fields, evidence)),
                       "review_run_id": run.id, "review_domain": domain, "run_no": run.run_no,
                       "domain_run_no": run.domain_run_no or run.run_no, "evidence": evidence,
                       "materials": materials, "workbook_refs": refs}, private_values=private)
    projected.pop("sensitive_context", None)
    if len(projected.get("fields", [])) < len(fields):
        projected["withheld"] = True
    if isinstance(validation, dict) and validation.get("truncated"):
        status = "partial"
    elif not fields and not data.get("workbook_validation") and not refs:
        status = "partial" if data.get("reason") or data.get("deductions") else "summary_only"
    else:
        status = "complete" if stored or raw else "partial"
    projected["detail_status"] = status
    return projected


def review_group(selection, sid, domain, run):
    f, db = selection.f, selection.db
    group = {"system_id": sid, "system": system_info(selection, sid), "review_domain": domain,
             "run": summary(run) if run else None}
    if f.view == "summary":
        return group
    if not run:
        return None if f.by_item else {**group, "checks": [], "workbooks": []}
    raw = f.report_view == "raw"
    report = read_json(run.raw_report_json if raw else run.merged_report_json)
    actual = [r for r in report.get("check_results") or [] if isinstance(r, dict)]
    by_name = {r.get("item_name"): r for r in actual}
    counts = Counter(r.get("item_name") for r in actual)
    stmt = select(ReviewItem).where(ReviewItem.run_id == run.id, ReviewItem.system_id == sid)
    if f.review_item_id:
        stmt = stmt.where(ReviewItem.id == f.review_item_id)
    if f.item_name and clean(f.item_name) != f.item_name:
        return None
    if f.item_name:
        stmt = stmt.where(ReviewItem.item_name == f.item_name)
    records = db.scalars(stmt.order_by(ReviewItem.id)).all()
    fixes = [r for r in get_rectification_items(report) if isinstance(r, dict)]
    if f.priority:
        fixes = [r for r in fixes if r.get("priority") == f.priority]
    priorities = {r.get("item_name") for r in fixes}
    chosen = []
    for item in records:
        if raw and counts[item.item_name] != 1:
            continue
        if f.priority and item.item_name not in priorities:
            continue
        original = by_name[item.item_name] if raw else read_json(item.raw_item_json)
        status = original.get("review_status") or ("passed" if original.get("pass", item.passed) else "failed")
        if not f.item_status or status == f.item_status:
            chosen.append(item)
    if f.by_item and not chosen:
        return None
    books = integration_workbooks.tables(db, run)
    if f.by_item or raw:
        kinds = {kind for item in chosen for kind in workbook_kinds(rule_family(domain), item.item_name)}
        books = [book for book in books if book["workbook_type"] in kinds
                 and (not raw or book["source_run_id"] == run.id)]
    private = collect_private_values(report)
    if raw:
        private.update(collect_private_values(read_json(run.merged_report_json)))
    for item in records:
        private.update(collect_private_values(read_json(item.fields_json)))
    checks = [check(db, run, domain, item, by_name[item.item_name] if raw else None, books, private) for item in chosen]
    names = Counter(i.item_name for i in chosen)
    ids = {i.item_name: i.id for i in chosen if names[i.item_name] == 1}
    details = pick(report, "summary coverage rule_version template_version review_scope parsing_warnings "
                           "parse_warnings analysis_version missing_items missing_target_items asset_review_version "
                           "expected_item_count completed_item_count")
    details.update({"source_file_size": run.source_file_size,
                    "target_item_names": run_to_dict(run).get("target_item_names"),
                    "manual_confirmation": run.review_type == "force_pass",
                    "rectifications": [{**pick(r, "item_name priority score reason deductions suggestions missing_fields"),
                                        "review_item_id": ids.get(r.get("item_name"))}
                                       for r in fixes if r.get("item_name") in names]})
    if run.review_type == "recheck":
        report["base_run_id"] = db.scalar(select(ReviewTask.base_run_id).where(
            ReviewTask.review_run_id == run.id, ReviewTask.system_id == sid, ReviewTask.task_type == "recheck"))
    for key in ("force_pass_base_run_id", "base_run_id"):
        base = report.get(key)
        if type(base) is int and db.scalar(select(ReviewRun.id).where(
                ReviewRun.id == base, ReviewRun.system_id == sid, ReviewRun.run_no < run.run_no, RUN_DOMAIN == domain)):
            details[key] = base
    group.update(report=clean(details, private_values=private), checks=checks, workbooks=books)
    return group


def matches(row, q):
    return not q or q.casefold() in json.dumps(row, ensure_ascii=False, default=str).casefold()


def run_groups(selection, sid, domain, run):
    f, db = selection.f, selection.db
    if isinstance(f, Reviews):
        group = review_group(selection, sid, domain, run)
        if group:
            yield group
    elif run and isinstance(f, Monitor):
        for row in integration_workbooks.monitor(db, run):
            if (not f.category or row.get("category") == f.category) and matches(row, f.q):
                yield {**row, "system_id": sid, "review_domain": domain, "review_run_id": run.id}
    elif run and isinstance(f, Extractions):
        for book in integration_workbooks.tables(db, run, header_view=f.header_view):
            if f.workbook_type and book["workbook_type"] != f.workbook_type:
                continue
            if f.sheet_name and book["sheet_name"] != f.sheet_name:
                continue
            if f.q:
                book["rows"] = [row for row in book["rows"] if matches(row["fields"], f.q)]
                book["row_count"] = len(book["rows"])
                if not book["rows"]:
                    continue
            yield book


def split_group(group):
    """Keep whole checks and rows together, sharing table metadata across fragments."""
    checks = group.get("checks", [])
    books = [group] if "rows" in group else group.get("workbooks", [])
    base = {k: v for k, v in group.items() if k not in ("checks", "rows", "workbooks")}
    if "checks" in group:
        base.update(checks=[], workbooks=[])
    if "rows" in group:
        base["rows"] = []
    used = size(base)
    for record in checks:
        cost = size(record)
        if base["checks"] and used + cost > CHUNK_BYTES:
            yield {**base, "continued": True}
            base = {**base, "checks": []}
            used = size(base)
        base["checks"].append(record)
        used += cost
    for book in books:
        metadata = {k: v for k, v in book.items() if k != "rows"}
        chunk = None
        for row in book["rows"] or [None]:
            cost = size(row)
            if (base.get("checks") or base.get("workbooks") or base.get("rows")) and used + cost > CHUNK_BYTES:
                yield {**base, "continued": True}
                base = {**base, "rows": []} if "rows" in base else {**base, "checks": [], "workbooks": []}
                used = size(base)
                chunk = None
            if chunk is None:
                if "rows" in base:
                    chunk = base
                else:
                    chunk = {**metadata, "rows": []}
                    base["workbooks"].append(chunk)
                    used += size(metadata)
            if row is not None:
                chunk["rows"].append(row)
                used += cost
    yield {**base, "continued": False}


def run_page(selection):
    f = selection.f
    selected = selection.selected()
    if getattr(f, "format", None) == "xlsx":
        return integration_workbooks.xlsx(list(run_groups(selection, *selected[0])), monitor=isinstance(f, Monitor))
    result = {"schema_version": 1, "items": [], "next_cursor": None}
    if isinstance(f, Reviews):
        result["overview"] = overview(selection)
    used = 0
    start = selection.state.get("start", 0)
    for index in range(start, len(selected)):
        groups = run_groups(selection, *selected[index])
        fragments = (part for group in groups for part in split_group(group))
        for offset, part in enumerate(fragments):
            if index == start and offset < selection.state.get("offset", 0):
                continue
            cost = size(part)
            if result["items"] and (used + cost > PAGE_BYTES or len(result["items"]) >= f.limit):
                result["next_cursor"] = selection.cursor(start=index, offset=offset)
                return result
            if cost > MAX_RECORD_BYTES:
                raise HTTPException(413, {"message": "单条记录过大。", "review_run_id": selected[index][2].id})
            result["items"].append(part)
            used += cost
    return result
