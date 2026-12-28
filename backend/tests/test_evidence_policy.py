import json
from unittest.mock import patch

import pytest
from services import evidence_policy as ep
from services.review_task_runner import run_review_task
from services.review_task_service import claim_next_task, get_review_task
import test_review_tasks as tasks


def workbook_result(code, *, domain="B", kind="assets", state="failed"):
    return dict(report=dict(review_domain=domain, check_results=[dict(item_name="资产配置管理",
        workbook_validation=dict(status="failed", violations=[dict(code=code, table_code=kind)]))]),
        extractions={kind: dict(status=state, error_code=code)})


@pytest.mark.parametrize("code", sorted(ep.UNREADABLE))
def test_unreadable_required_and_optional(code):
    checks = ep.EvidenceChecks()
    assert checks.evaluate(workbook_result(code), None)["issues"][0]["code"] == "unreadable"
    assert checks.evaluate(workbook_result(code, kind="k8s"), None) is None


@pytest.mark.parametrize("code", ["HEADER_MISMATCH", "SHEET_MISSING", "WORKBOOK_LEGACY_TEMPLATE",
                                 "WORKBOOK_CELL_INVALID", "WORKBOOK_MISSING", "WORKBOOK_AMBIGUOUS"])
def test_proven_defects_remain_formal(code):
    assert ep.EvidenceChecks().evaluate(workbook_result(code), None) is None


def test_partial_excludes_inherited_and_keeps_confirmed_issues():
    result = workbook_result("WORKBOOK_INVALID")
    result["raw_report"] = {"review_domain": "B", "check_results": [{"item_name": "监控服务"}]}
    checks = ep.EvidenceChecks()
    assert checks.evaluate(result, None) is None
    result["raw_report"]["check_results"].extend([*result["report"]["check_results"],
        {"item_name": "统一服务台", "workbook_validation": {"status": "failed", "violations": [
            {"code": "SHEET_MISSING", "table_code": "interfaces", "message": "PRIVATE"}]}}])
    review = checks.evaluate(result, None)
    assert [r["code"] for r in review["issues"]] == ["unreadable", "confirmed"]
    assert "PRIVATE" not in str(review)


@pytest.mark.parametrize("domain,expected", [("B", True), ("M", True), ("S", False), ("S-OS", False)])
def test_drill_scope_and_exact_alternative(domain, expected):
    name = "业务连续性保障服务"
    decision = {"item_name": name}
    result = dict(report=dict(review_domain=domain, check_results=[decision]))
    with ep.assessment() as checks:
        ep.remember_scope(name, "/zip/drill", "/zip", [dict(path="drill/附件.txt", content="演练时长 1 分钟")])
        ep.clipped(name, "elsewhere/演练.pdf")
        assert checks.evaluate(result, None) is None
        ep.clipped(name, "drill/演练.pdf")
        assert bool(checks.evaluate(result, None)) is expected
        decision["fields"] = {"演练报告": {"found": True, "source": "drill/附件.txt", "evidence": "未出现"}}
        assert bool(checks.evaluate(result, None)) is expected
        decision["fields"]["演练报告"]["evidence"] = "演练时长 1 分钟"
        assert checks.evaluate(result, None) is None


@pytest.mark.parametrize("mode", ["protect", "observe", "off"])
def test_task_policy_bound_at_submission_and_no_pending_run(monkeypatch, mode):
    case = tasks.ReviewTaskTest()
    case.setUp()
    try:
        monkeypatch.setenv("REVIEW_EVIDENCE_MODE", mode)
        task_id = case._create_new_task("empty.zip")
        monkeypatch.setenv("REVIEW_EVIDENCE_MODE", "off")
        assert claim_next_task(case.Session) == task_id
        result = workbook_result("WORKBOOK_INVALID")
        result["report"] = case._passing_pipeline()
        result["report"]["check_results"][0]["item_name"] = "资产配置管理"
        with patch("services.review_task_runner.UPLOAD_DIR", case.upload_dir), patch(
                "services.review_task_runner._calculate", return_value=result), patch(
                "services.review_task_runner._persist_result", return_value=(1, 1, 1)) as persist:
            run_review_task(case.Session, task_id)
        assert persist.call_count == int(mode != "protect")
        if mode == "protect":
            with case.Session() as db:
                task = get_review_task(db, task_id)
                assert task["status"] == "failed" and task["error_code"] == ep.PENDING
                assert not task["review_run_id"] and task["evidence_review"]["pending"]
                assert db.query(tasks.System).count() == db.query(tasks.ReviewRun).count() == 0
        elif mode == "observe":
            assert not result["evidence_review"]["pending"]
        else:
            assert "evidence_review" not in result
    finally:
        case.tearDown()
