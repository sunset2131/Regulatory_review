"""Bounded, explicit evidence rules. Never infer a blocker from a file count."""
import os
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import PurePosixPath
from threading import Lock

from services.domain_catalog import rule_family

PENDING = "MATERIAL_EVIDENCE_UNRESOLVED"
VERSION = "material-1"
UNREADABLE = {
    "WORKBOOK_INVALID", "WORKBOOK_ENCRYPTED", "WORKBOOK_EXPANSION_LIMIT",
    "WORKBOOK_TOO_MANY_SHEETS", "WORKBOOK_DIMENSION_LIMIT", "WORKBOOK_CELL_LIMIT",
}
_current = ContextVar("evidence_checks", default=None)


def submission_policy():
    mode = os.environ.get("REVIEW_EVIDENCE_MODE", "observe").strip().lower()
    if mode not in ("off", "observe", "protect"):
        raise ValueError("REVIEW_EVIDENCE_MODE 配置无效")
    return {"mode": mode, "version": VERSION}


@contextmanager
def assessment():
    checks = EvidenceChecks()
    token = _current.set(checks)
    try:
        yield checks
    finally:
        _current.reset(token)


def clipped(item, path):
    checks = _current.get()
    if checks and item and path:
        with checks.lock:
            checks.cuts.setdefault(item, set()).add(path)


def incomplete(item):
    checks = _current.get()
    return bool(checks and item in checks.cuts)


def observe_text(path, result):
    checks = _current.get()
    if checks and "演练" in PurePosixPath(path).name:
        doc = result.get("doc") or {}
        if not str(doc.get("review_content", doc.get("content")) or "").strip():
            with checks.lock:
                checks.unread.add(path)


def remember_scope(name, directory, root, docs):
    from pathlib import Path
    checks = _current.get()
    if checks and directory and root and name == "业务连续性保障服务":
        path = Path(directory)
        prefix = path.relative_to(root).as_posix() + "/"
        with checks.lock:
            checks.scopes[name] = (prefix, {d.get("path"): d.get("content", "") for d in docs})


def _confirmed_drill(field, texts):
    if not isinstance(field, dict) or field.get("found") is not True:
        return False
    quote = str(field.get("evidence") or "").strip()
    source = field.get("source")
    return bool(quote and isinstance(source, str) and source in texts and quote in texts[source])


class EvidenceChecks:
    def __init__(self):
        self.unread = set()
        self.scopes = {}
        self.cuts = {}
        self.lock = Lock()

    def evaluate(self, result, domain):
        from pipeline.workbook_review import workbook_kinds
        from services.material_preflight import switch_findings

        report = result.get("raw_report") or result["report"]
        domain = report.get("review_domain") or domain or report.get("domain")
        family = rule_family(domain)
        problems = []
        missing = set(report.get("missing_target_items") or [])
        confirmed = [dict(item_name=name, code="confirmed", message="未找到对应材料目录，请按模板补交。")
                     for name in sorted(missing)]
        for decision in report.get("check_results", []):
            name = decision.get("item_name")
            if name in missing:
                continue
            if decision.get("material_directory_missing"):
                confirmed.append(dict(item_name=name, code="confirmed", message="未找到对应材料目录，请按模板补交。"))
                continue
            unresolved = False
            for kind in workbook_kinds(family, name):
                if kind == "k8s":
                    continue
                workbook = (result.get("extractions") or {}).get(kind) or {}
                if workbook.get("status") == "failed" and workbook.get("error_code") in UNREADABLE:
                    unresolved = True
                    problems.append(dict(item_name=name, code="unreadable",
                        message="必需工作簿未能读取，暂时无法核对内容。请检查文件格式、加密状态和大小，另存为有效的 XLSX 后提交。"))
            if family == "BM" and name == "业务连续性保障服务" and name in self.scopes:
                prefix, texts = self.scopes[name]
                field = (decision.get("fields") or {}).get("演练报告")
                uncertain = self.unread | set(decision.get("parse_errors") or []) | self.cuts.get(name, set())
                uncertain.update(w.get("path") for w in decision.get("parse_warnings", []) if isinstance(w, dict))
                if (any(p and p.startswith(prefix) and "演练" in PurePosixPath(p).name for p in uncertain)
                        and not _confirmed_drill(field, texts)):
                    unresolved = True
                    problems.append(dict(item_name=name, code="drill",
                        message="演练材料未读全，缺少可核对的演练报告依据。请提供带文字的报告，保留演练结果和恢复时长。"))
            if not unresolved and (decision.get("workbook_validation") or {}).get("status") == "failed":
                safe = switch_findings({"check_results": [decision]}, domain) or {}
                confirmed.extend(dict(entry, code="confirmed") for entry in safe.get("final_findings", []))
        if not problems:
            return None
        return dict(issues=problems + confirmed[:50], total=len(problems) + len(confirmed))
