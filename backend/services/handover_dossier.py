"""Authenticated, per-round handover facts. No inference or external calls."""
from collections import Counter
import json
import re

from sqlalchemy import select
from sqlalchemy.orm import defer, load_only

from db.models import ReviewItem, ReviewRun
from . import item_materials
from .domain_catalog import stored_review_domain
from .dossier_facts import dossier_facts
from .source_evidence import EvidencePreviewError, preview_deadline
from .review_store import _dt

DOCUMENT_GROUPS = (
    ("架构图", r"架构|拓扑|组网图|部署图"),
    ("应急预案", r"应急|预案"),
    ("备份恢复", r"备份|恢复|容灾|灾备|演练"),
    ("故障处理", r"故障|排障|排查手册"),
    ("巡检方案", r"巡检|巡查|健康检查"),
    ("接口文档", r"接口|\bapi\b"),
    ("部署手册", r"部署|安装|上线手册"),
    ("运维手册", r"维护|运维|操作手册|日常操作|启停|监控|安全加固"),
)
DOCUMENT_LIMIT = 100


def _documents(scopes, partial, deadline):
    docs = []
    try:
        for scope, row in item_materials.document_rows(scopes, deadline):
            if row is None:
                partial = True
                continue
            label = next((label for label, regex in DOCUMENT_GROUPS
                          if re.search(regex, row["file_name"], re.IGNORECASE)), None)
            if not label:
                continue
            if row["status"] != "ready" and row["markdown_status"] != "available":
                partial = True
                continue
            if len(docs) == DOCUMENT_LIMIT:
                partial = True
                break
            docs.append(dict(label=label, item_name=scope.item_name, review_item_id=scope.item_id,
                             material_id=row["id"], file_name=row["file_name"],
                             evidence_run_no=row["evidence_run_no"], inherited=row["inherited"]))
    except EvidencePreviewError:
        partial = True
    return {"partial": partial, "documents": docs}


def handover_dossier(db, run_id, *, documents=False):
    run = db.scalar(select(ReviewRun).where(ReviewRun.id == run_id).options(
        defer(ReviewRun.raw_report_json), defer(ReviewRun.incremental_manifest_json)))
    if run is None:
        return None
    context = dict(system_id=run.system_id, run_id=run.id, run_no=run.run_no,
                   review_domain=stored_review_domain(run.review_domain, run.domain))
    try:
        report = json.loads(run.merged_report_json)
    except (TypeError, ValueError):
        report = None
    if not isinstance(report, dict) or not isinstance(report.get("check_results"), list):
        raise EvidencePreviewError("report_invalid", "该轮审核报告不完整，无法读取交维档案。")
    checks = report["check_results"]
    items = list(db.scalars(select(ReviewItem).options(
        load_only(ReviewItem.id, ReviewItem.item_name, ReviewItem.system_id)
    ).where(ReviewItem.run_id == run.id).order_by(ReviewItem.id)))
    aligned = len(items) == len(checks) and all(
        isinstance(check, dict) and item.system_id == run.system_id and item.item_name == check.get("item_name")
        for item, check in zip(items, checks))
    counts = Counter(i.item_name for i in items)
    unique = [i for i in items if counts[i.item_name] == 1] if aligned else []
    if documents:
        try:
            scopes = item_materials.document_scopes(db, run, unique)
        except EvidencePreviewError:
            return context, [], True
        return context, scopes, not aligned or len(unique) != len(items)
    lookup = {i.item_name: i.id for i in unique}
    report["check_results"] = [{**c, "review_item_id": lookup.get(c.get("item_name"))}
                               for c in checks if isinstance(c, dict) and isinstance(c.get("item_name"), str)]
    return {**context, "system_name": run.system_name, "status": run.status,
            "review_type": run.review_type, "created_at": _dt(run.created_at),
            **dossier_facts(db, run, report)}


def dossier_documents(session_factory, run_id):
    deadline = preview_deadline()
    with session_factory() as db:
        snapshot = handover_dossier(db, run_id, documents=True)
    if snapshot is None:
        return None
    context, scopes, partial = snapshot
    return {**context, **_documents(scopes, partial, deadline)}
