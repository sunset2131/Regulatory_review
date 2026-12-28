"""Deterministic AI doubles exercise real ZIP extraction, retrieval and full report validation."""
from io import BytesIO
import json
from pathlib import Path
import sys
from unittest.mock import patch
from zipfile import ZipFile

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from config import settings_scope
from pipeline import ai_extractor, orchestrator as pipeline
from pipeline.material_index import MaterialIndex
from services.domain_catalog import category_fields
from services.review_store import prepare_review_report

FILES = {"监控服务/清单.txt": "监控服务 已连接", "工程管理/记录.txt": "工程管理 已连接"}


def review(files=FILES, base=None, *, model="test", warning=None, extra=False, changed_rule=False):
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        for name, text in files.items():
            archive.writestr(name, text)

    rules = [dict(name=name, domains=["BM"], required_fields=["已连接"], optional_fields=[], critical_fields=[])
             for name in ("监控服务", "工程管理")]
    if changed_rule:
        rules[0]["semantic_criteria"] = ["额外条件"]

    def domain(root, requested):
        return {"system_name": "示例", **category_fields("B"), "check_dirs": [
            {"name": r["name"], "path": str(Path(root, r["name"]))}
            for r in rules if Path(root, r["name"]).exists()]}

    def index(root, **kwargs):
        docs = [dict(file_name=Path(name).name, path=name, content=value)
                for name, value in files.items() if name.endswith(".txt")]
        blocks = [dict(doc, block_id="line1") for doc in docs]
        if warning:
            blocks.append(dict(path=warning, content="", parse_warning="test", parse_warning_hint="注意",
                               source_location={}))
        return MaterialIndex(root, docs, blocks)

    def extract(rule, candidates, synonyms):
        return {"已连接": {"found": not extra or len(candidates) > 1, "value": "可用"}}

    def score(rule, fields, *args, **kwargs):
        return {"item_name": rule["name"], "pass": True, "review_status": "passed",
                "score": 99, "fields": fields}

    manifest = {}
    with (settings_scope({"AI_MODEL": model, "REVIEW_ITEM_CONCURRENCY": 2}),
          patch.object(pipeline, "validate_requested_domain", side_effect=domain),
          patch.object(pipeline, "load_rules", return_value=rules),
          patch.object(pipeline, "build_material_index", side_effect=index),
          patch.object(ai_extractor, "_extract_fields_once", side_effect=extract) as extractor,
          patch.object(pipeline, "make_decision", side_effect=score) as scorer):
        report = pipeline.run(stream.getvalue(), requested_domain="B", manifest_out=manifest, incremental_base=base)
    assert "queries" not in json.dumps(report)
    return dict(run_id=10, run_no=2, report=prepare_review_report(report).report,
                manifest=json.loads(json.dumps(manifest)), calls=(extractor.call_count, scorer.call_count))


def test_no_change_and_rebinding_two_consecutive_runs():
    basis = review()
    assert basis["calls"] == (2, 2)
    basis["report"]["check_results"][0]["evidence_run_id"] = 10
    for _ in range(2):
        actual = review(base=basis)
        assert actual["calls"] == (0, 0)
        assert actual["report"]["incremental_review"]["reused_count"] == 2
        assert "evidence_run_id" not in actual["report"]["check_results"][0]
        assert actual["report"]["summary"] == basis["report"]["summary"]
        basis = actual


def test_local_edit_and_file_delta_match_full_control():
    files = {**FILES, "工程管理/记录.txt": "工程管理 已连接 验证", "新增.txt": "附加"}
    basis = review({**FILES, "原始.txt": "附加"})
    result = review(files, basis)
    assert result["calls"] == (1, 1)
    full = review(files)
    for key in ("check_results", "summary", "coverage"):
        assert result["report"][key] == full["report"][key]
    delta = result["report"]["incremental_review"]["changes"]
    assert (delta["added"], delta["modified"], delta["removed"]) == (["新增.txt"], ["工程管理/记录.txt"], ["原始.txt"])


def test_missing_directory_and_asset_dependency():
    base = review()
    result = review({"工程管理/记录.txt": FILES["工程管理/记录.txt"]}, base)
    assert result["report"]["check_results"][0]["pass"] is False
    assert result["report"]["incremental_review"]["reused_count"] == 1
    result = review({**FILES, "清单/主机.xlsx": "x"}, base)
    assert result["calls"] == (1, 1)
    assert "关联资产" in result["report"]["incremental_review"]["items"][0]["reason"]


@pytest.mark.parametrize("defect", ["warning", "failed", "missing_fields", "parse_errors", "host_check_skipped", "trace"])
def test_no_reuse_when_evidence_unreliable(defect):
    base = review()
    item = base["report"]["check_results"][0]
    if defect == "trace":
        base["manifest"]["checks"]["监控服务"]["trace"] = ""
    elif defect in ("warning", "failed"):
        item["review_status"] = defect
    else:
        item[defect] = ["缺件"]
    assert review(base=base)["calls"] == (1, 1)


def test_model_rule_or_legacy_without_manifest():
    base = review()
    assert review(base=base, model="other")["calls"] == (2, 2)
    assert review(base=base, changed_rule=True)["calls"] == (2, 2)
    legacy = review(base={**base, "manifest": {}})
    assert legacy["calls"] == (2, 2)
    assert legacy["report"]["incremental_review"]["changes"] is None


def test_cross_directory_changes_and_empty_warning_block():
    base = review(extra=True)
    assert review(base=base, extra=True)["calls"] == (0, 0)
    assert review({**FILES, "附件/已连接.txt": "已连接"}, base, extra=True)["calls"][1] == 2
    assert review(base=base, extra=True, warning="工程管理/记录.txt")["calls"][1] == 2
    assert review(base=base, warning="工程管理/记录.txt")["manifest"]["checks"] == {}


def test_extraction_fallback_and_retrieval_failure_never_cached():
    with patch.object(ai_extractor, "_parse_ai_json", return_value=None), patch.object(
        ai_extractor, "create_chat_completion", side_effect=RuntimeError("offline")
    ):
        from pipeline.incremental import RecordingIndex
        doc = dict(path="a.txt", content="key", block_id="b")
        index = RecordingIndex(MaterialIndex(".", [doc], [doc]), {"a.txt": "abc"})
        ai_extractor.extract_fields(dict(name="test", required_fields=["key"]), [doc],
                                    material_index=index, directory=".")
        assert index.degraded
    with patch.object(MaterialIndex, "retrieve", side_effect=RuntimeError("broken")):
        assert not review(base=review())["manifest"]["checks"]
