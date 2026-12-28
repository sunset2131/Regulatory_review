"""Preflight must stay advisory and independent of workbook processing."""
import json
import sys
import zipfile
from pathlib import Path
from unittest.mock import patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from services.review_upload_service import validate_zip_file, ReviewUploadError
from services.material_preflight import switch_findings
from pipeline.orchestrator import load_rules


def inspect_zip(tmp_path, files, *, targets=None):
    path = tmp_path / "materials.zip"
    with zipfile.ZipFile(path, "w") as z:
        for name, value in files.items():
            z.writestr(name, value)
    with patch.object(zipfile.ZipFile, "open", side_effect=AssertionError("preflight opened a ZIP member")):
        return validate_zip_file(path, path.stat().st_size, review_domain="B", targets=targets)


def full_template():
    return {f"{i}.{rule['name']}/说明.txt": "已提交" for i, rule in enumerate(load_rules()) if "BM" in rule["domains"]}


@pytest.mark.parametrize("domain", ["B", "M", "S", "S-OS"])
def test_distributed_templates_and_optional_placeholders(domain):
    family = {"B": "BM域", "M": "BM域", "S": "S域", "S-OS": "OS操作系统"}[domain]
    archives = list((Path(__file__).resolve().parents[2] / "resources/material-templates").glob(f"*_{family}_*.zip"))
    assert archives
    for path in archives:
        outcome = validate_zip_file(path, path.stat().st_size, review_domain=domain)
        assert outcome.can_continue and outcome.material_preflight is None


def test_wrapper_duplicates_empty_and_missing_are_distinct(tmp_path):
    files = {"平台/01-监控服务/空.pdf": b"", "平台/2.监控服务/说明.txt": "正常",
             "平台/3.巡检服务/": "", "平台/4.统一服务台/参考.png": b"png",
             "平台/4.统一服务台/~$文档.xlsx": b"temp", "多余空目录/": ""}
    findings = inspect_zip(tmp_path, files).material_preflight["issues"]
    assert [x["code"] for x in findings if x["item_name"] == "监控服务"] == ["duplicate_directory", "empty_file"]
    assert [x["code"] for x in findings if x["item_name"] == "巡检服务"] == ["empty_directory"]
    assert [x["code"] for x in findings if x["item_name"] == "统一服务台"] == ["no_supported_files"]
    assert sum(x["code"] == "missing_directory" for x in findings) == 7
    assert "参考.png" not in json.dumps(findings, ensure_ascii=False)


def test_recheck_limits_scope_and_does_not_open_excel(tmp_path):
    files = {r"2.监控服务\空.PDF": "", "8.资产配置管理/系统资产表.xlsx": b"corrupt"}
    assert inspect_zip(tmp_path, files, targets={"资产配置管理"}).material_preflight is None
    assert inspect_zip(tmp_path, files, targets=set()).material_preflight is None
    result = inspect_zip(tmp_path, files, targets={"监控服务"}).material_preflight
    assert result["scope"] == "partial"
    assert [x["code"] for x in result["issues"]] == ["empty_file"]


def test_grouping_mixed_attachments_and_optional_names(tmp_path):
    files = full_template()
    folder = next(k.rsplit("/", 1)[0] for k in files if "监控服务" in k)
    files.update({f"{folder}/{i}.PDF": "" for i in range(2)})
    files[f"{folder}/6.3 定级备案材料、ICP备案材料（外网系统涉及）.txt"] = ""
    findings = inspect_zip(tmp_path, files).material_preflight["issues"]
    assert [(x["file_type"], x["count"]) for x in findings] == [("PDF", 2), ("TXT", 1)]


def test_advisory_failure_does_not_override_archive_validation(tmp_path):
    with patch("services.material_preflight.inspect_members", side_effect=ValueError) as inspect:
        with pytest.raises(ReviewUploadError):
            inspect_zip(tmp_path, {"../非法.txt": "x"})
        inspect.assert_not_called()
        assert inspect_zip(tmp_path, full_template()).material_preflight is None
        inspect.assert_called_once()


def test_switch_location_only_uses_template_metadata():
    violation = {"table_code": "middleware", "sheet": "不应展示", "row_number": 7, "cell": "C7",
                 "message": "不应展示", "source_file": "不应展示", "code": "unknown_host"}
    report = {"check_results": [{"item_name": "资产配置管理", "workbook_validation": {"violations": [violation]}}]}
    findings = switch_findings(report, "B")["final_findings"]
    assert findings[0]["cell"] == "C7" and "主机" in findings[0]["message"]
    assert "不应展示" not in json.dumps(findings, ensure_ascii=False)
