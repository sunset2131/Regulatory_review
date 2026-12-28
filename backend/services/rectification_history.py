"""Read-only issue projection. Historical report contents never become mutations."""
from collections import Counter, defaultdict
import json

from sqlalchemy import case, select

from db.models import ReviewItem, ReviewManualConfirmation, ReviewRun
from .domain_catalog import stored_review_domain
from .review_domain_state import run_domain_condition

ROUND_LIMIT = 50
ISSUE_LIMIT = 300


def _parse(value, kind=dict):
    try:
        parsed = json.loads(value or "null")
    except (ValueError, TypeError, RecursionError):
        return kind()
    return parsed if isinstance(parsed, kind) else kind()


def _list(value):
    return value if isinstance(value, list) else []


def _obj(value):
    return value if isinstance(value, dict) else {}


def _text(value):
    return value.strip()[:360] if isinstance(value, str) else ""


def _unique(rows):
    counts = Counter(_text(_obj(row).get("item_name")) for row in rows)
    return {name: row for row in rows if (name := _text(_obj(row).get("item_name"))) and counts[name] == 1}


def _findings(check, severity):
    """Track a rule/field group, never a specific Excel row or inferred entity."""
    if check.get("material_directory_missing") or check.get("reason") == "缺少该检查项对应的材料目录。":
        return {("directory",): ("缺少材料目录", _text(check.get("reason")), severity)}
    issues = {}
    workbook = _obj(check.get("workbook_validation"))
    for row in _list(workbook.get("violations")) + _list(workbook.get("advisories")):
        if not isinstance(row, dict) or row.get("severity") == "P3":
            continue
        code, table = _text(row.get("code")), _text(row.get("table_code"))
        if not code or not table:
            continue
        fields = tuple(sorted(_text(f) for f in _list(row.get("missing_field_codes"))))
        labels = "、".join(_text(f) for f in _list(row.get("missing_fields")))
        sheet = _text(row.get("sheet")) or {"assets": "资产清单", "devices": "交维设备清单",
            "accounts": "主机账号清单", "interfaces": "接口清单", "k8s": "容器清单"}.get(table, "工作簿")
        title = " · ".join([sheet, labels or _text(row.get("message"))[:48] or "表格校验"])
        level = "warning" if row.get("severity") in ("P1", "P2") else severity
        issues.setdefault(("workbook", table, code, fields), (title, _text(row.get("message")), level))
    for group in ("missing_fields", "critical_missing_fields", "optional_missing_fields"):
        for field in _list(check.get(group)):
            if name := _text(field):
                level = "warning" if group == "optional_missing_fields" else severity
                issues[("field", name)] = ("缺少字段 · " + name, _text(check.get("reason")), level)
    for row in _list(check.get("critical_semantic_findings")) + _list(check.get("semantic_findings")):
        field = _text(_obj(row).get("field"))
        if field and _obj(row).get("verified_by") != "program":
            level = severity if row in _list(check.get("critical_semantic_findings")) else "warning"
            issues.setdefault(("semantic", field), ("语义核对 · " + field, _text(row.get("issue")), level))
    if not issues:
        # No stable sub-item identity. Track the check outcome, not individual AI sentences.
        issues[("check",)] = ("检查项结论", _text(check.get("reason")), severity)
    return issues


def _version(check, report):
    workbook = _obj(check.get("workbook_validation"))
    return (check.get("criteria_revision"), check.get("template_version") or report.get("template_version"),
            workbook.get("rules_version") or report.get("asset_review_version"))


def _mode(run, report, raw, checks):
    if run.review_type == "force_pass":
        return {name: "manual" for name in checks}
    if run.review_type == "recheck":
        targets = _parse(run.target_item_names_json, list)
        actual = _unique(_list(raw.get("check_results")))
        if not targets:
            return {}
        return {name: ("inherited" if name not in targets else "verified"
                       if name in actual and all(actual[name].get(k) == check.get(k)
                           for k in set(actual[name]) | set(check) if k != "evidence_run_id")
                       and not check.get("inherited_from_run_no") else "pending")
                for name, check in checks.items()}
    if run.review_type != "full":
        return {}
    if "incremental_review" in report:
        rows = _unique(_list(_obj(report["incremental_review"]).get("items")))
        return {name: "reused" if row["reused"] else "verified"
                for name, row in rows.items() if isinstance(row.get("reused"), bool)}
    return {name: "verified" for name in checks}


def _confirmed(key, check, version):
    if (not version[0] or not version[1] or check.get("pass") is not True
            or check.get("review_status") != "passed" or check.get("score_level") == "warning"
            or any(check.get(k) for k in ("missing_fields", "critical_missing_fields", "optional_missing_fields",
                                          "semantic_findings", "critical_semantic_findings"))):
        return False
    if key[0] == "workbook":
        workbook = _obj(check.get("workbook_validation"))
        return bool(version[2] and workbook.get("status") == "passed" and not workbook.get("violations"))
    if key[0] in ("field", "semantic"):
        return _obj(_obj(check.get("fields")).get(key[1])).get("found") is True
    return True


def _step(issues, run, name, check, item_id, mode, version, uncertain):
    failed = check.get("pass") is False
    warns = check.get("review_status") == "warning" or check.get("score_level") == "warning"
    severity = "failed" if failed else "warning" if warns else "passed"
    bad_input = (not isinstance(check.get("pass"), bool) or check.get("parse_errors") or
                 check.get("parse_warnings") or check.get("host_check_skipped") or
                 (not failed and check.get("review_status") == "failed"))
    if mode == "verified" and (bad_input or check.get("inherited_from_run_no")):
        mode = "pending"
    findings = _findings(check, severity) if failed or warns else {}
    for key in dict.fromkeys([*issues, *findings]):
        found = key in findings
        level = findings[key][2] if found else severity
        row = issues.get(key)
        if not found and (not row or row["status"] == "fixed"):
            continue
        if not row:
            row = issues[key] = dict(item_name=name, title=findings[key][0][:160],
                first_run_no=run.run_no, last_run_no=run.run_no, status="pending",
                detail="", severity=level, verified_count=0, occurrences=0, history=[], version=version)
        detail = (findings[key][1] if found else "") or _text(check.get("reason"))
        event = mode
        if mode == "manual" and found:
            row["status"] = "manual"
            detail = "人工确认通过，保留原问题记录。"
        elif mode in ("inherited", "reused") and found:
            detail = "沿用此前结论，本轮未重新检查。" if mode == "inherited" else "本轮复用已通过的审核结论。"
        elif mode != "verified":
            event = row["status"] = "pending"
            detail = "本轮没有可靠的复核依据，需核对该问题。"
        elif row["version"] != version:
            event = row["status"] = "pending"
            detail = "审核模板或规则版本不同或缺少版本信息，需核对。" + detail
            if found:
                row["version"] = version
        elif found:
            row["verified_count"] += 1
            row["occurrences"] += 1
            if row["status"] == "fixed":
                event = "reopened"
                row["status"] = "new"
            elif row["occurrences"] > 1:
                event = row["status"] = "ongoing"
            else:
                event = row["status"] = "pending" if uncertain else "new"
            row.update(last_run_no=run.run_no, detail=detail, severity=level)
        elif _confirmed(key, check, version):
            event = row["status"] = "fixed"
            row["verified_count"] += 1
            detail = "本轮已核实该字段。" if key[0] == "field" else "本轮重新审核通过。"
        else:
            event = row["status"] = "pending"
            detail = "缺少同版本复核通过的完整依据，需核对。"
        if not row["detail"]:
            row["detail"] = findings.get(key, ("", ""))[1] or detail
        entry = dict(run_id=run.id, run_no=run.run_no, review_item_id=item_id,
                     event=event, severity=severity if check else None, detail=detail)
        if event == "manual":
            entry.update(username=run.username, reason=run.reason)
        row["history"].append(entry)


def rectification_history(db, run_id):
    anchor = db.execute(select(ReviewRun.system_id, ReviewRun.run_no, ReviewRun.review_domain,
                               ReviewRun.domain).where(ReviewRun.id == run_id)).one_or_none()
    if not anchor:
        return None
    domain = stored_review_domain(anchor.review_domain, anchor.domain)
    ids = list(db.scalars(select(ReviewRun.id).where(
        ReviewRun.system_id == anchor.system_id, run_domain_condition(domain), ReviewRun.run_no <= anchor.run_no
    ).order_by(ReviewRun.run_no.desc()).limit(ROUND_LIMIT + 1)))
    truncated = len(ids) > ROUND_LIMIT
    ids = ids[:ROUND_LIMIT]
    stored = defaultdict(list)
    for item in db.execute(select(ReviewItem.id, ReviewItem.run_id, ReviewItem.system_id, ReviewItem.item_name)
                           .where(ReviewItem.run_id.in_(ids)).order_by(ReviewItem.id)):
        stored[item.run_id].append(item)
    # Stream projections only. Avoid loading ORM instances or two copies of each full report.
    rounds = select(ReviewRun.id, ReviewRun.run_no, ReviewRun.domain_run_no, ReviewRun.review_type,
                    ReviewRun.target_item_names_json, ReviewRun.merged_report_json,
                    case((ReviewRun.review_type == "recheck", ReviewRun.raw_report_json)).label("raw"),
                    ReviewManualConfirmation.username, ReviewManualConfirmation.reason
                    ).outerjoin(ReviewManualConfirmation, ReviewManualConfirmation.review_run_id == ReviewRun.id
                    ).where(ReviewRun.id.in_(ids)).order_by(ReviewRun.run_no).execution_options(yield_per=1)
    groups = defaultdict(dict)
    previous = None
    for run in db.execute(rounds):
        report = _parse(run.merged_report_json)
        rows = _list(report.get("check_results"))
        checks = _unique(rows)
        modes = _mode(run, report, _parse(run.raw), checks)
        records = stored[run.id]
        aligned = len(records) == len(rows) and all(
            item.system_id == anchor.system_id and item.item_name == _obj(check).get("item_name")
            for item, check in zip(records, rows))
        item_ids = {i.item_name: i.id for i in records} if aligned else {}
        for check in checks.values():
            workbook = _obj(check.get("workbook_validation"))
            if workbook.get("truncated") or (isinstance(workbook.get("advisories_total"), int)
                    and workbook["advisories_total"] > len(_list(workbook.get("advisories")))):
                truncated = True
        gap = (run.domain_run_no and run.domain_run_no != (previous or 0) + 1)
        truncated = truncated or bool(gap)
        previous = run.domain_run_no
        for name in dict.fromkeys([*groups, *checks]):
            check = checks.get(name, {})
            _step(groups[name], run, name, check, item_ids.get(name) if check else None,
                  modes.get(name, "pending"), _version(check, report), truncated)
    result = [issue for group in groups.values() for issue in group.values()]
    order = ("ongoing", "new", "pending", "manual", "fixed")
    result.sort(key=lambda i: (order.index(i["status"]), -i["last_run_no"], i["item_name"], i["title"]))
    for index, row in enumerate(result):
        row.pop("version")
        row["id"] = f"{run_id}-{index}"
    return dict(system_id=anchor.system_id, run_id=run_id, run_no=anchor.run_no, review_domain=domain,
                round_count=len(ids), truncated=truncated or len(result) > ISSUE_LIMIT, issues=result[:ISSUE_LIMIT])
