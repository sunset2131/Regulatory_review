import json
from pathlib import Path
import sys

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from db.models import Base, ReviewRun, ReviewItem, ReviewManualConfirmation, System
from services.rectification_history import rectification_history


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        for name in ("一", "二"):
            session.add(System(system_key=name, system_name=name, normalized_name=name, domain="B"))
        session.flush()
        yield session
    engine.dispose()


def item(status="failed", **kw):
    return {"item_name": "监控服务", "review_status": status, "pass": status != "failed",
            "reason": "缺少监控记录", "template_version": "v1", "criteria_revision": "r1", **kw}


def add(db, n, *checks, domain="B", system=1, kind="full", targets=None, raw=None, idx=None, **kw):
    body = json.dumps(dict(check_results=checks, **kw))
    run = ReviewRun(system_id=system, run_no=n, domain=domain, review_domain=domain, domain_run_no=idx,
                    system_name="一", review_type=kind, status="failed", result_message="审核",
                    merged_report_json=body, target_item_names_json=json.dumps(targets),
                    raw_report_json=json.dumps(dict(check_results=raw)) if raw is not None else body)
    db.add(run)
    db.flush()
    for record in checks:
        db.add(ReviewItem(run_id=run.id, system_id=system, item_name=record["item_name"],
                          raw_item_json=json.dumps(record)))
    db.flush()
    return run.id


def first(db, anchor):
    return rectification_history(db, anchor)["issues"][0]


def test_cutoff_domain_system_warning_fix_reopen(db):
    a = add(db, 1, item())
    add(db, 2, item("passed"), domain="M")
    add(db, 1, item("passed"), system=2)
    b = add(db, 3, item("warning"))
    c = add(db, 4, item("passed"))
    d = add(db, 5, item())
    assert first(db, a)["status"] == "new"
    assert first(db, b)["status"] == "ongoing"
    assert first(db, b)["severity"] == "warning"
    assert first(db, c)["status"] == "fixed"
    row = first(db, d)
    assert row["status"] == "new" and row["verified_count"] == 4 and row["occurrences"] == 3
    assert [h["event"] for h in row["history"]] == ["new", "ongoing", "fixed", "reopened"]
    assert all(h["review_item_id"] for h in row["history"])
    assert rectification_history(db, 888) is None


def test_fields_distinguish_resolved_from_changed_failure(db):
    add(db, 1, item(missing_fields=["主机", "网络"], critical_missing_fields=["主机"]))
    second = add(db, 2, item(missing_fields=["网络", "连接"], fields={"主机": {"found": True}}))
    result = rectification_history(db, second)
    assert {row["title"]:row["status"] for row in result["issues"]} == {
        "缺少字段 · 主机": "pending", "缺少字段 · 网络": "ongoing", "缺少字段 · 连接": "new"}


def test_manual_only_from_confirmation_table(db):
    add(db, 1, item())
    rid = add(db, 2, item(), kind="force_pass", manual_confirmation={"reason": "伪造"})
    db.add(ReviewManualConfirmation(review_run_id=rid, username="tester", reason="已登记"))
    row = first(db, rid)
    assert row["status"] == "manual" and row["verified_count"] == 1
    assert row["history"][-1]["reason"] == "已登记" and row["history"][-1]["username"] == "tester"


def test_recheck_requires_target_and_actual_report(db):
    add(db, 1, item())
    inherited = add(db, 2, item(), kind="recheck", targets=["其他"], raw=[])
    missing = add(db, 3, item(), kind="recheck", targets=["监控服务"], raw=[])
    fixed = add(db, 4, item("passed"), kind="recheck", targets=["监控服务"])
    assert first(db, inherited)["history"][-1]["event"] == "inherited"
    assert first(db, missing)["status"] == "pending"
    assert first(db, fixed)["verified_count"] == 2 and first(db, fixed)["status"] == "fixed"


def test_reused_pass_cannot_prove_fix(db):
    add(db, 1, item())
    rid = add(db, 2, item("passed"), incremental_review={"items": [{"item_name":"监控服务", "reused": True}]})
    assert first(db, rid)["status"] == "pending" and first(db, rid)["verified_count"] == 1


@pytest.mark.parametrize("latest", [[], [item("passed", parse_errors=["error"])],
    [item("passed", template_version="v2")], [item("passed", criteria_revision="new")],
    [item("passed"),item("passed")], [item("passed", host_check_skipped=True)]])
def test_not_comparable(db, latest):
    add(db, 1, item())
    assert first(db, add(db, 2, *latest))["status"] == "pending"


def test_workbook_groups_are_not_bound_to_row_numbers(db):
    def workbook(*numbers):
        return dict(rules_version="1", violations=[dict(code="FIELD", table_code="hosts", sheet="主机清单",
            row_number=n, missing_field_codes=["name"], missing_fields=["主机名"], message=f"第{n}行") for n in numbers])
    add(db, 1, item(workbook_validation=workbook(3, 8)))
    rid = add(db, 2, item(workbook_validation=workbook(4)))
    rows = rectification_history(db, rid)["issues"]
    assert len(rows) == 1 and rows[0]["status"] == "ongoing" and rows[0]["occurrences"] == 2
    assert first(db, add(db, 3, item("passed", workbook_validation={"status":"passed","rules_version":"1"})))["status"] == "fixed"


def test_incomplete_record_mapping_and_malformed_report(db):
    rid = add(db, 1, item())
    db.query(ReviewItem).update({"system_id":2})
    assert first(db, rid)["history"][0]["review_item_id"] is None
    other = add(db, 2, item("passed"))
    db.get(ReviewRun, other).merged_report_json = "bad"
    assert first(db, other)["status"] == "pending"


def test_limited_history(db):
    for n in range(1, 52):
        rid = add(db, n, item(), idx=n)
    response = rectification_history(db, rid)
    assert response["truncated"] and response["round_count"] == 50
    assert response["issues"][0]["history"][0]["event"] == "pending"
    assert response["issues"][0]["verified_count"] == 50


def test_missing_revision_is_never_fix_evidence(db):
    add(db, 1, item(criteria_revision=None))
    assert first(db, add(db, 2, item("passed", criteria_revision=None)))["status"] == "pending"


def test_raw_recheck_warning_disagrees_with_merged_pass(db):
    add(db, 1, item())
    rid = add(db, 2, item("passed"), kind="recheck", targets=["监控服务"], raw=[item("warning")])
    assert first(db, rid)["status"] == "pending"


def test_requires_field_proof_and_splits_severity(db):
    a = add(db, 1, item(critical_missing_fields=["a"], optional_missing_fields=["b"]))
    assert {i["severity"] for i in rectification_history(db, a)["issues"]} == {"failed", "warning"}
    b = add(db, 2, item("passed", fields={"a": {"found":True}}))
    assert {i["title"]:i["status"] for i in rectification_history(db, b)["issues"]} == {
        "缺少字段 · a":"fixed", "缺少字段 · b":"pending"}


def test_missing_directory_is_one_action_not_every_required_field(db):
    rid = add(db, 1, item(reason="缺少该检查项对应的材料目录。", missing_fields=["a", "b", "c"]))
    rows = rectification_history(db, rid)["issues"]
    assert len(rows) == 1 and rows[0]["title"] == "缺少材料目录"
