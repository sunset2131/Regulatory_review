"""Advisory checks on validated ZIP metadata. Never open a member or change scores."""
import re
from collections import Counter, defaultdict

from pipeline.doc_parser import SUPPORTED_EXTS, optional_filing_placeholder
from pipeline.domain_detector import directory_family, normalize_dirname, wrapper_directory
from services.domain_catalog import rule_family


def inspect_members(members, domain, targets=None):
    from pipeline.orchestrator import load_rules

    # Empty directory records don't survive extraction. Use them only to explain
    # a missing directory after identifying the wrapper from surviving files.
    roots = {p.parts[0] for p, size in members if size is not None and len(p.parts) >= 2}
    wrapper = wrapper_directory(sorted(roots))
    files = defaultdict(dict)
    directories = defaultdict(set)
    for path, size in members:
        parts = path.parts
        if wrapper:
            if not parts or parts[0] != wrapper:
                continue
            parts = parts[1:]
        if len(parts) < (1 if size is None else 2):
            continue
        directories[normalize_dirname(parts[0])].add(parts[0])
        if size is not None:
            files[parts[0]][path] = size

    family = rule_family(domain) if domain else directory_family(files, wrapper or "")
    expected = [r["name"] for r in load_rules() if family in r["domains"]
                and (targets is None or r["name"] in targets)]
    issues = []

    def add(code, message, count=1, file_type=None):
        issues.append(dict(item_name=name, code=code, message=message, count=count, file_type=file_type))

    for name in expected:
        candidates = sorted(d for d in directories[name] if d in files)
        if not directories[name]:
            add("missing_directory", "未找到目录，请按模板补充对应目录和材料。")
            continue
        if not candidates:
            add("empty_directory", "目录为空，请补充本项材料。")
            continue
        if len(candidates) > 1:
            add("duplicate_directory", "多个目录对应同一检查项，请合并后提交。", len(candidates))
        supported = [(p.suffix.lower(), size) for p, size in files[candidates[0]].items()
                     if p.suffix.lower() in SUPPORTED_EXTS and (size or not optional_filing_placeholder(p))]
        if not supported:
            add("no_supported_files", "未找到可用附件，请补充 DOCX、XLSX、PDF 或 TXT 文件。")
            continue
        for ext, count in sorted(Counter(ext for ext, size in supported if not size).items()):
            kind = ext[1:].upper()
            add("empty_file", f"{count} 个 {kind} 文件为空，请重新导出后补交。", count, kind)
    if issues:
        return {"scope": "partial" if targets is not None else "full", "issues": issues}


def reminder_lines(report):
    for issue in (report.get("material_preflight") or {}).get("issues", []):
        yield f"{issue['item_name']} · {issue['message']}"


def switch_findings(report, domain):
    """Return template labels and coordinates only, never raw workbook messages."""
    from pipeline.workbook_review import workbook_kinds
    from services.asset_ledger.registry import CURRENT_HEADERS, TABLES

    guidance = {
        "WORKBOOK_MISSING": "请按模板补齐标准工作簿。",
        "WORKBOOK_AMBIGUOUS": "请只保留一份对应的标准清单。",
        "WORKBOOK_INVALID": "无法读取工作簿，请另存为有效的 XLSX 文件。",
        "SHEET_MISSING": "缺少必需工作表，请按模板补齐。",
        "HEADER_MISMATCH": "请按模板修正表头和列顺序。",
        "TOPOLOGY_REQUIRED": "请补充本系统的实际拓扑图。",
        "NO_EFFECTIVE_HOSTS": "请补充物理主机或云主机记录。",
        "NO_EFFECTIVE_ROWS": "请补充有效记录。",
        "unknown_host": "请核对主机名和 IP，并在本域清单中登记。",
        "ambiguous_host": "请使用唯一的主机名，消除重名。",
    }
    findings = []
    total = 0
    for item in report.get("check_results", []):
        name = item.get("item_name")
        if not workbook_kinds(rule_family(domain), name):
            continue
        validation = item.get("workbook_validation") or {}
        if validation.get("status") == "passed":
            continue
        entries = validation.get("violations") or [{}]
        total += max(len(entries), validation.get("violations_total") or 0)
        for entry in entries:
            table = entry.get("table_code")
            sheet = {
                "os_host_account": "后台账号", "k8s_service": "容器资产清单",
                "assets": "系统资产表", "accounts": "后台账号", "devices": "交维设备清单",
                "interfaces": "接口信息", "k8s": "容器资产清单",
            }.get(table) or TABLES.get(table, {}).get("sheet")
            row, cell = entry.get("row_number"), entry.get("cell")
            if entry.get("code") == "TOPOLOGY_REQUIRED":
                sheet = "系统拓扑图"
            code = str(entry.get("code") or "")
            message = guidance.get(code, "请对照模板核对必填字段、数据格式和关联关系。")
            if not validation:
                message = "未找到有效的清单核验结果，请检查目录和必需工作簿。"
            elif "MISSING" in code and entry.get("missing_field_codes"):
                fields = [label for label, key in CURRENT_HEADERS.get(table, ())
                          if label and key in entry["missing_field_codes"]]
                message = "请补填" + ("、".join(fields) or "必填字段") + "。"
            elif "duplicate" in code.lower() or "conflict" in code.lower():
                message = "请核对重复记录，消除冲突并保留唯一标识。"
            findings.append({
                "item_name": name, "sheet": sheet,
                "row_number": row if type(row) is int and row > 0 else None,
                "cell": cell if re.fullmatch(r"[A-Z]{1,3}[1-9][0-9]{0,6}", str(cell)) else None,
                "message": message,
            })
    return {"final_findings": findings, "final_findings_total": total} if findings else None
