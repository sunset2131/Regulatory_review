"""Read-only selection of workbooks attested by the original review decision."""
import hashlib
import json
import re

from sqlalchemy import select

from db.models import K8SWorkbookExtraction, ReviewRun, WorkbookExtraction
from pipeline.workbook_review import workbook_kinds
from services.asset_ledger.review_assets import RULES_VERSION
from services.domain_catalog import rule_family
from services.material_workbooks import TEMPLATE_VERSION
from services.asset_handoff_fields import safe_value


def _runs(db, ids, systems, domains):
    stmt = select(
        ReviewRun.id, ReviewRun.system_id, ReviewRun.system_name, ReviewRun.review_domain,
        ReviewRun.run_no, ReviewRun.domain_run_no, ReviewRun.review_type, ReviewRun.status,
        ReviewRun.created_at, ReviewRun.merged_report_json,
    ).where(
        ReviewRun.id.in_(ids), ReviewRun.system_id.in_(systems), ReviewRun.review_domain.in_(domains),
        ReviewRun.review_type.in_(("full", "recheck")), ReviewRun.status.in_(("passed", "failed")),
    )
    return {run.id: run for run in db.execute(stmt)}


def _snapshots(db, ids, systems):
    result = {}
    for model in (WorkbookExtraction, K8SWorkbookExtraction):
        columns = [model.review_run_id, model.system_id, model.source_run_id, model.source_file, model.status]
        stmt = select(*columns, *([model.workbook_type] if model is WorkbookExtraction else [])).where(
            model.review_run_id.in_(ids), model.system_id.in_(systems), model.status.in_(("ready", "inherited")),
        )
        if model is WorkbookExtraction:
            stmt = stmt.where(model.workbook_type.in_(("assets", "devices", "interfaces")))
        for row in db.execute(stmt):
            result[row.review_run_id, getattr(row, "workbook_type", "k8s")] = row
    return result


def _decisions(run):
    try:
        report = json.loads(run.merged_report_json)
    except ValueError:
        return {}
    if (not isinstance(report, dict) or report.get("review_domain") != run.review_domain
            or report.get("asset_review_version") != RULES_VERSION
            or report.get("template_version") != TEMPLATE_VERSION or not isinstance(report.get("check_results"), list)):
        return {}
    result, seen = {}, set()
    family = rule_family(run.review_domain)
    for item in report["check_results"]:
        if not isinstance(item, dict) or not isinstance(item.get("item_name"), str):
            continue
        name = item["item_name"]
        check = item.get("workbook_validation")
        for kind in workbook_kinds(family, name):
            if kind == "accounts":
                continue
            if kind in seen:
                result.pop(kind, None)
                continue
            seen.add(kind)
            if (item.get("pass") is not True or item.get("review_status") not in ("passed", "warning")
                    or item.get("template_version") != TEMPLATE_VERSION
                    or kind != "interfaces" and item.get("scored_by") != "program"
                    or not isinstance(check, dict) or check.get("status") != "passed"
                    or check.get("rules_version") != RULES_VERSION or check.get("template_version") != TEMPLATE_VERSION
                    or check.get("required_failed") != 0 or check.get("violations_total") != 0):
                continue
            files = check.get("reviewed_files")
            proof = files.get(kind) if isinstance(files, dict) else None
            if isinstance(proof, dict) and all(re.fullmatch("[a-f0-9]{64}", str(proof.get(key)))
                                               for key in ("source_sha256", "snapshot_sha256")):
                result[kind] = (item, proof)
    return result


def candidates(db, selected):
    """Batch load the selected runs and at most one original per kind. Never walk latest-run pointers."""
    if not selected:
        return
    ids = {row.id for row in selected}
    systems = {row.system_id for row in selected}
    domains = {row.review_domain for row in selected}
    snapshots = _snapshots(db, ids, systems)
    origins = {row.source_run_id for row in snapshots.values() if row.source_run_id} - ids
    if origins:
        snapshots.update(_snapshots(db, origins, systems))
    runs = _runs(db, ids | origins, systems, domains)
    decisions = {key: _decisions(run) for key, run in runs.items()}
    for selected_run in selected:
        run = runs.get(selected_run.id)
        if not run or (run.system_id, run.review_domain) != (selected_run.system_id, selected_run.review_domain):
            continue
        for kind, (item, proof) in decisions[run.id].items():
            row = snapshots.get((run.id, kind))
            if not row or row.system_id != run.system_id or not row.source_file:
                continue
            source = runs.get(row.source_run_id)
            original = snapshots.get((row.source_run_id, kind))
            if (not source or source.system_id != run.system_id or source.review_domain != run.review_domain
                    or not original or original.status != "ready" or original.system_id != run.system_id
                    or original.source_run_id != source.id or original.source_file != row.source_file):
                continue
            origin_item, origin_proof = decisions[source.id].get(kind, (None, None))
            if (origin_proof != proof or origin_item.get("inherited_from_run_no") is not None
                    or origin_item.get("evidence_run_id") != source.id or item.get("evidence_run_id") != source.id):
                continue
            if source.id != run.id and (
                    run.review_type != "recheck" or row.status != "inherited" or source.run_no >= run.run_no
                    or item.get("inherited_from_run_no") != source.run_no):
                continue
            yield {
                "system_id": run.system_id, "system_name": safe_value(run.system_name),
                "review_domain": run.review_domain, "review_run_id": run.id, "run_no": run.run_no,
                "domain_run_no": run.domain_run_no or run.run_no, "review_type": run.review_type,
                "created_at": run.created_at, "run_status": run.status, "run_passed": run.status == "passed",
                "source_run_id": source.id, "source_run_no": source.run_no, "source_run_status": source.status,
                "kind": kind, "item_name": item["item_name"], "item_status": item["review_status"],
                "rules_version": RULES_VERSION, "template_version": TEMPLATE_VERSION,
                "projection": "asset-fields-v1", "source_policy": (
                    "restricted" if kind in ("assets", "devices") else "verify_on_download"
                ), **{key: proof[key] for key in ("source_sha256", "snapshot_sha256")},
            }


def verified_sheets(db, entry):
    kind = entry["kind"]
    model = K8SWorkbookExtraction if kind == "k8s" else WorkbookExtraction
    stmt = select(model.comparison_json).where(
        model.system_id == entry["system_id"], model.review_run_id == entry["source_run_id"],
        model.source_run_id == entry["source_run_id"], model.status == "ready",
    )
    if model is WorkbookExtraction:
        stmt = stmt.where(model.workbook_type == kind)
    raw = db.scalar(stmt)
    if not raw or hashlib.sha256(raw.encode()).hexdigest() != entry["snapshot_sha256"]:
        return None
    return json.loads(raw)
