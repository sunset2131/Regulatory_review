"""Read-only handover facts from one review report and its workbook snapshots."""
import json
from pathlib import PureWindowsPath
import re

from sqlalchemy import select
from sqlalchemy.orm import Session, load_only

from db.models import K8SWorkbookExtraction, ReviewRun, WorkbookExtraction
from services.asset_common import scrub, secret_key
from services.asset_ledger import validation
from services.asset_ledger.registry import TABLES, normalize_header
from services.domain_catalog import business_domain, stored_review_domain
from services.material_privacy import redact_material_text
from services.material_workbooks import TEMPLATE_VERSION
from services.review_domain_state import run_domain_condition
from services.system_service import normalize_system_name
from services.workbook_header_view import is_sample_row


# Exact field names only. In particular, 接口用途 and a host's 用途 describe other entities.
_OVERVIEW = {
    "系统用途": ("系统概述", "系统用途", "系统功能说明", "系统简介", "系统功能概述"),
    "部署架构": ("系统架构", "部署架构", "系统架构介绍", "系统架构说明"),
}
_OPERATIONS = {
    "监控": (("监控服务", "监控交接"), ("监控部署", "监控接入", "主机接入", "监控项", "告警阈值")),
    "备份": (("业务连续性保障服务", "备份策略"), ("备份策略", "备份频率", "备份方式", "备份类型", "备份对象")),
    "巡检": (("巡检服务",), ("巡检方案", "巡检周期", "巡检内容", "巡检范围", "巡检报告记录")),
    "恢复": (("系统故障处理服务", "故障记录"), ("恢复方案", "故障恢复", "故障处理流程", "故障处理过程")),
    "应急": (("高可用演练", "业务连续性保障服务", "工程管理"),
           ("应急预案", "应急回退方案", "演练方案", "演练报告", "演练验证", "高可用结论")),
    "安全": (("安全加固服务", "安全评估"), ("安全检查结论", "安全评估结论", "安全检查", "安全报告", "基线检查结果")),
}
_CREDENTIAL = re.compile(
    r"[账帐][号户]|用户名|用户\s*[:：=]|私钥|(?:user(?:name)?|login|account|pwd|cookie|api[_ -]?key|"
    r"authorization|bearer)\b[\s'\":：=]|://[^/\s]*@", re.I,
)


def _text(value):
    if not isinstance(value, str) or not validation.is_effective_value(value):
        return None
    value = " ".join(value.split())
    if value in ("未提取", "未提供", "未发现", "未知") or secret_key(value) or _CREDENTIAL.search(value):
        return None
    return redact_material_text(scrub(value))[:360]


def _status(item):
    status = item.get("review_status")
    passed = item.get("pass", item.get("passed"))
    if passed is False or status == "failed":
        return "failed"
    if status == "warning" or item.get("score_level") == "warning":
        return "warning"
    return "passed" if status == "passed" or passed is True else "missing"


def _fact(label, items, fields, *, operation=False):
    fact = dict(label=label, value=None, item_name=None, review_item_id=None, source=None)
    if operation:
        fact["status"] = "missing"
    # Keep the check result even when its material was missing. A multi-topic check
    # does not establish a result for an unrelated topic (e.g. a change vs. an emergency).
    for item in items:
        entries = item.get("fields")
        entries = entries if isinstance(entries, dict) else {}
        if operation and label == "应急" and item["item_name"] != "高可用演练" and not any(k in entries for k in fields):
            continue
        ref = dict(item_name=item["item_name"], review_item_id=item.get("review_item_id"))
        if operation:
            ref["status"] = _status(item)
            if fact["item_name"] is None:
                fact.update(ref)
        for key in fields:
            entry = entries.get(key)
            if not isinstance(entry, dict) or entry.get("found") is not True:
                continue
            value = _text(entry.get("value"))
            source = _text(entry.get("source"))
            if value and (source or _text(entry.get("evidence"))):
                fact.update(ref, value=value, field_name=key, source=PureWindowsPath(source).name if source else key)
                return fact
    return fact


def _json(raw, kind):
    try:
        value = json.loads(raw or "null")
    except (ValueError, TypeError, RecursionError):
        return kind()
    return value if isinstance(value, kind) else kind()


def _rows(raw):
    return [row for row in _json(raw, list) if isinstance(row, dict)]


def _profile(book, run):
    if book is None or book.status != "ready" or book.source_run_id not in (None, run.id):
        return {}
    # The bounded summary *input* contains the actual header and row, never AI text.
    # When truncated or absent, read the original comparison snapshot's second row.
    sections = [s for s in _rows(book.summary_input_json) if s.get("section") == "system"]
    if len(sections) > 1:
        return {}
    section = sections[0] if sections else {}
    headers, rows = section.get("headers"), section.get("rows")
    if not rows:
        sheets = [sheet for sheet in _rows(book.comparison_json) if validation.find_sheet([sheet], "system_profile")]
        if len(sheets) != 1 or not isinstance(sheets[0].get("rows"), list):
            return {}
        sheet = sheets[0]
        headers = sheet.get("headers")
        rows = [r.get("values") for r in sheet["rows"] if isinstance(r, dict) and r.get("row_number") == 2]
    if not isinstance(headers, list) or not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], list):
        return {}
    if validation.is_example_row(rows[0]):
        return {}
    labels = [normalize_header(name) for name in headers]
    if any(labels.count(label) > 1 for label in ("系统名称", "所属域", "系统概述", "系统架构")):
        return {}
    profile = dict(zip(labels, rows[0]))
    name = profile.get("系统名称")
    if name and normalize_system_name(name) != normalize_system_name(run.system_name):
        return {}
    domain = profile.get("所属域")
    if domain and validation.review_domain(domain) != business_domain(stored_review_domain(run.review_domain, run.domain)):
        return {}
    return profile


def _snapshots(db, run, domain):
    kinds = ("devices",) if domain == "S-OS" else ("assets", "interfaces")
    book = WorkbookExtraction
    books = {row.workbook_type: row for row in db.scalars(
        select(book).options(load_only(book.workbook_type, book.status, book.source_run_id,
                                       book.metadata_json, book.changes_json))
        .where(book.system_id == run.system_id, book.review_run_id == run.id, book.workbook_type.in_(kinds))
    )}
    if domain != "S-OS":
        container = K8SWorkbookExtraction
        row = db.scalar(select(container).options(load_only(container.status, container.source_run_id,
                                                            container.metadata_json, container.changes_json))
                        .where(container.system_id == run.system_id, container.review_run_id == run.id))
        if row is not None:
            books["k8s"] = row

    # Only validate the provenance of a saved copy. Never read another run's sheets.
    sources = {row.source_run_id for row in books.values() if row.status in ("inherited", "stale")}
    valid_sources = set(db.scalars(select(ReviewRun.id).where(
        ReviewRun.id.in_(sources), ReviewRun.system_id == run.system_id,
        run_domain_condition(domain), ReviewRun.run_no < run.run_no,
    ))) if sources else set()
    snapshots = {}
    for kind, row in books.items():
        status, source = row.status, row.source_run_id
        current = status == "ready" and source in (None, run.id)
        copied = status in ("stale", "inherited") and source in valid_sources
        if not current and not copied:
            status = {"missing": "missing", "ambiguous": "conflict"}.get(status, "failed")
            snapshots[kind] = (status, None, [])
            continue
        # Legacy metadata counts template examples. Current extraction already
        # removes them, so its metadata is sufficient even for a large workbook.
        sheets = _rows(row.metadata_json)
        if not sheets or _json(row.changes_json, dict).get("template_version") != TEMPLATE_VERSION:
            sheets = _rows(row.sheets_json) or sheets
        snapshots[kind] = (status, run.id if current else source, sheets)
    return books.get(kinds[0]), snapshots


def _table(snapshot, code):
    status, source, sheets = snapshot or ("missing", None, [])
    matches = [sheet for sheet in sheets if validation.find_sheet([sheet], code)]
    if not matches:
        return (status if status in ("failed", "conflict") else "missing", None, None)
    if len(matches) != 1:
        return "conflict", None, None
    sheet = matches[0]
    count = sheet.get("row_count")
    if isinstance(sheet.get("rows"), list):
        count = sum(1 for row in sheet["rows"] if isinstance(row, dict)
                    and isinstance(row.get("values"), list) and not is_sample_row(row))
    if type(count) is not int or count < 0:
        return "failed", None, source
    return ("empty" if status == "ready" and not count else status), count, source


def _resources(books, domain):
    host_kind = "devices" if domain == "S-OS" else "assets"
    codes = ("physical_host", "cloud_host", "os_device") if domain == "S-OS" else (
        "physical_host", "cloud_host", "database_server", "middleware", "interface", "k8s_service",
    )
    result = []
    for code in codes:
        label = TABLES[code]["sheet"]
        if code == "k8s_service":
            label = "容器服务"
            standalone = _table(books.get("k8s"), code)
            embedded = _table(books.get("assets"), code)
            if standalone[1] and embedded[1]:
                status, count, source = "conflict", None, None
            elif embedded[1] or standalone[0] == "missing":
                status, count, source = embedded
            else:
                status, count, source = standalone
        else:
            status, count, source = _table(books.get("interfaces" if code == "interface" else host_kind), code)
        resource = dict(label=label, status=status, count=count, source_run_id=source)
        if code == "k8s_service" and count is not None and (
                {embedded[0], standalone[0]} & {"failed", "conflict", "stale"}):
            resource["partial"] = True
        result.append(resource)
    return result


def dossier_facts(db: Session, run: ReviewRun, report: dict) -> dict:
    checks = report.get("check_results")
    checks = checks if isinstance(checks, list) else []
    items = [item for item in checks if isinstance(item, dict) and _text(item.get("item_name"))]
    overview = [_fact(label, items, fields) for label, fields in _OVERVIEW.items()]
    operations = []
    for label, (names, fields) in _OPERATIONS.items():
        candidates = [item for item in items if item["item_name"] in names]
        if label == "应急":
            # A successful drill cannot stand in for a failed engineering rollback.
            rollback = [c for c in candidates if c["item_name"] == "工程管理"
                        and isinstance(c.get("fields"), dict) and "应急回退方案" in c["fields"]]
            candidates = [c for c in candidates if c not in rollback]
            if rollback:
                operations.append(_fact("应急回退", rollback, ("应急回退方案",), operation=True))
        operations.append(_fact(label, candidates, fields, operation=True))
    with db.no_autoflush:
        domain = stored_review_domain(run.review_domain, run.domain)
        book, snapshots = _snapshots(db, run, domain)
        if any(row["value"] is None for row in overview):
            profile = _profile(book, run)
            owner = "交维设备清单" if domain == "S-OS" else "资产配置管理"
            matches = [item for item in items if item["item_name"] == owner]
            for row in overview:
                field = _OVERVIEW[row["label"]][0]
                if row["value"] is None and (value := _text(profile.get(field))):
                    row.update(value=value, source=f"系统信息 · 第 2 行 · {field}")
                    if len(matches) == 1 and matches[0].get("review_item_id"):
                        row.update(item_name=owner, review_item_id=matches[0]["review_item_id"])
                        if book.source_file:
                            row["workbook_file"] = PureWindowsPath(book.source_file).name
    return dict(overview=overview, resources=_resources(snapshots, domain), operations=operations)
