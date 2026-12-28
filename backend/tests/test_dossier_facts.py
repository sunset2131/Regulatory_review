import json
from pathlib import Path
import sys

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from db.models import Base, K8SWorkbookExtraction, ReviewRun, System, WorkbookExtraction
from services.dossier_facts import dossier_facts
from services.material_workbooks import TEMPLATE_VERSION


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        for name in ("订货系统", "库存系统"):
            session.add(System(system_key=name, system_name=name, normalized_name=name, domain="B"))
        session.flush()
        yield session
    engine.dispose()


def review(db, number=1, domain="B", system=1):
    run = ReviewRun(system_id=system, run_no=number, system_name="订货系统", review_type="full",
                    domain="S" if domain == "S-OS" else domain, review_domain=domain,
                    status="passed", result_message="通过", merged_report_json="{}", raw_report_json="{}")
    db.add(run)
    db.flush()
    return run


def snapshot(db, run, kind, counts=None, status="ready", origin=None, **extra):
    metadata = [{"name": key, "row_count": value} for key, value in (counts or {}).items()]
    model = K8SWorkbookExtraction if kind == "k8s" else WorkbookExtraction
    if kind != "k8s":
        extra["workbook_type"] = kind
    book = model(system_id=run.system_id, review_run_id=run.id, status=status,
                 source_run_id=origin.id if origin else run.id, metadata_json=json.dumps(metadata), **extra)
    db.add(book)
    db.flush()
    return book


def by_label(rows):
    return {row["label"]: row for row in rows}


def field(value, source="材料/手册.docx", **kw):
    return dict(found=True, value=value, source=source, **kw)


def check(name, index, status="passed", **fields):
    return dict(item_name=name, review_item_id=index, review_status=status, fields=fields)


def test_verified_fields_win_over_scoped_system_sheet_without_triggering_a_write(db):
    run = review(db)
    snapshot(db, run, "assets", {"物理主机清单": 2, "云主机清单": 0, "设备清单总览": 50},
             summary_input_json=json.dumps([
                 {"section": "system", "headers": ["系统名称", "所属域", "系统架构", "系统概述"],
                  "rows": [["订货系统", "B域", "双节点", "资产表用途"]]},
                 {"section": "operations", "headers": ["系统架构"], "rows": [["其他字段"]]},
             ]))
    snapshot(db, review(db, 2), "assets", {"物理主机清单": 90})
    report = {"check_results": [
        check("统一服务台", 4, 接口用途=field("读取商品"), 用途描述=field("部署缓存")),
        check("系统故障处理服务", 5, 系统功能说明=field("管理订单"), 系统架构介绍=field("无依据", None)),
    ]}
    saved = json.dumps(report)
    pending = System(system_key="pending", system_name="测试", normalized_name="测试", domain="M")
    db.add(pending)
    facts = dossier_facts(db, run, report)
    assert pending.id is None and saved == json.dumps(report)
    assert facts["overview"] == [
        dict(label="系统用途", value="管理订单", item_name="系统故障处理服务", review_item_id=5, source="手册.docx", field_name="系统功能说明"),
        dict(label="部署架构", value="双节点", item_name=None, review_item_id=None, source="系统信息 · 第 2 行 · 系统架构"),
    ]
    tables = by_label(facts["resources"])
    assert tables["物理主机清单"] == dict(label="物理主机清单", count=2, source_run_id=run.id, status="ready")
    assert tables["云主机清单"]["count"] == 0 and tables["云主机清单"]["status"] == "empty"
    assert tables["数据库及特殊服务器"]["status"] == "missing" and "设备清单总览" not in tables


def test_old_device_list_and_profile_from_os_comparison_snapshot(db):
    run = review(db, domain="S-OS")
    snapshot(db, run, "devices", comparison_json=json.dumps([
        {"name": "系统信息", "headers": ["所属域", "系统概述", "系统架构"], "rows": [
            {"row_number": 2, "values": ["S", "订单归档", "主备"]},
            {"row_number": 5, "values": ["S", "无关", "无关"]},
        ]}]), sheets_json=json.dumps([{"name": "交维设备清单", "rows": [
            {"values": ["【示例】样例"]}, {"values": ["设备"]},
        ]}]))
    snapshot(db, run, "accounts", {"交维设备清单": 33})
    snapshot(db, run, "assets", {"物理主机清单": 22})
    facts = dossier_facts(db, run, {"check_results": [check("交维设备清单", 7)]})
    assert [r["value"] for r in facts["overview"]] == ["订单归档", "主备"]
    assert all(r["review_item_id"] == 7 and r["item_name"] == "交维设备清单" for r in facts["overview"])
    assert {r["label"]: r["count"] for r in facts["resources"]} == {
        "物理主机清单": None, "云主机清单": None, "交维设备清单": 1,
    }


def test_legacy_example_rows_removed_but_current_metadata_is_sufficient(db):
    run = review(db)
    snapshot(db, run, "assets", {"物理主机清单": 2, "容器资产清单": 1}, sheets_json=json.dumps([
        {"name": "物理主机清单", "rows": [{"values": ["模板示例"]}, {"values": ["生产环境"]}]},
        {"name": "容器资产清单", "rows": [{"values": ["【示例】服务"]}]},
    ]))
    snapshot(db, run, "k8s", {"容器资产清单": 2}, changes_json=json.dumps({"template_version": TEMPLATE_VERSION}))
    tables = by_label(dossier_facts(db, run, {})["resources"])
    assert tables["物理主机清单"]["count"] == 1
    assert tables["容器服务"]["count"] == 2


@pytest.mark.parametrize("values", [
    ["其他系统", "B", "不匹配"], ["订货系统", "S", "不匹配"], ["订货系统", "B", "【示例】用途"],
])
def test_profile_identity_and_samples(db, values):
    run = review(db)
    snapshot(db, run, "assets", summary_input_json=json.dumps([
        {"section": "system", "headers": ["系统名称", "所属域", "系统概述"], "rows": [values]},
    ]))
    assert dossier_facts(db, run, {})["overview"][0]["value"] is None


def test_six_operations_preserve_review_results_and_refs_even_under_manual_confirmation(db):
    run = review(db)
    run.review_type = "force_pass"
    report = {"force_pass": True, "check_results": [
        check("监控服务", 11, "warning", 监控部署=field("告警平台")),
        check("业务连续性保障服务", 12, "failed", 备份策略=field("每周全备"), 演练方案=field("应急切换")),
        check("巡检服务", 13, "failed", 巡检方案={"found": False, "value": "未发现", "evidence": "缺失"}),
        check("系统故障处理服务", 14, 故障处理流程=field("回滚版本", None, evidence="见回滚步骤")),
        check("安全加固服务", 15, 安全检查结论=field("有整改项")),
    ]}
    ops = dossier_facts(db, run, report)["operations"]
    assert [(r["label"], r["value"], r["status"], r["review_item_id"]) for r in ops] == [
        ("监控", "告警平台", "warning", 11), ("备份", "每周全备", "failed", 12),
        ("巡检", None, "failed", 13), ("恢复", "回滚版本", "passed", 14),
        ("应急", "应急切换", "failed", 12), ("安全", "有整改项", "passed", 15),
    ]


def test_missing_fields_non_evidence_and_credentials_are_not_exposed(db):
    run = review(db, domain="S")
    snapshot(db, run, "assets", summary_text="无依据的生成结果",
             summary_input_json=json.dumps([{"section": "system", "headers": ["系统概述"], "rows": [["账号为hidden"]]}]))
    report = {"check_results": [None, {"item_name": "坏数据", "fields": 42},
        check("系统故障处理服务", 1, 接口用途=field("错误用途"), 系统架构介绍=field("待填写")),
        check("监控服务", 2, 主机接入=field("username=hidden"), 监控部署=field("密码：hidden")),
        check("业务连续性保障服务", 3, 备份策略=field("postgres://hidden:pwd@host/db")),
        check("后台账号管理", 4, 用户名=field("hidden"), 口令=field("hidden")),
        check("工程管理", 5, 变更方案=field("无关内容")),
        check("安全评估", 6, 安全报告=field("见 10.1.2.3", "token=hidden", evidence="安全报告")),
    ]}
    facts = dossier_facts(db, run, report)
    assert all(row["value"] is None for row in facts["overview"])
    assert by_label(facts["operations"])["应急"]["status"] == "missing"
    assert "hidden" not in str(facts) and "10.1.2.3" not in str(facts)


@pytest.mark.parametrize("state", ["inherited", "stale"])
def test_prior_source_is_labelled_without_substituting_old_profile(db, state):
    origin = review(db)
    run = review(db, 2)
    snapshot(db, run, "assets", {"中间件清单": 3}, state, origin,
             summary_input_json=json.dumps([{"section": "system", "headers": ["系统概述"], "rows": [["上轮用途"]]}]))
    snapshot(db, run, "interfaces", {"接口信息": 3}, "failed")
    facts = dossier_facts(db, run, {})
    assert facts["overview"][0]["value"] is None
    tables = by_label(facts["resources"])
    assert tables["中间件清单"] == dict(label="中间件清单", status=state, count=3, source_run_id=origin.id)
    assert tables["接口信息"]["status"] == "failed" and tables["接口信息"]["count"] is None


@pytest.mark.parametrize("number,domain,system", [(1, "B", 2), (1, "M", 1), (3, "B", 1)])
def test_cross_system_domain_and_future_copy_are_rejected(db, number, domain, system):
    origin = review(db, number, domain, system)
    run = review(db, 2)
    snapshot(db, run, "interfaces", {"接口信息": 5}, "inherited", origin)
    entry = by_label(dossier_facts(db, run, {})["resources"])["接口信息"]
    assert entry["count"] is entry["source_run_id"] is None


@pytest.mark.parametrize("inner,standalone,status,count", [
    (1, 2, "conflict", None), (0, 2, "ready", 2), (2, 0, "ready", 2), (0, 0, "empty", 0),
])
def test_container_sources_never_added(db, inner, standalone, status, count):
    run = review(db)
    snapshot(db, run, "assets", {"容器K8S资产清单": inner})
    snapshot(db, run, "k8s", {"容器资产清单": standalone})
    row = by_label(dossier_facts(db, run, {})["resources"])["容器服务"]
    assert (row["status"], row["count"]) == (status, count)


def test_drill_cannot_hide_failed_rollback(db):
    run = review(db)
    report = {"check_results":[
        check("业务连续性保障服务", 3, 演练方案=field("已演练")),
        check("工程管理", 4, "failed", 应急回退方案=field("待补充"))]}
    ops = by_label(dossier_facts(db, run, report)["operations"])
    assert ops["应急"]["status"] == "passed" and ops["应急"]["field_name"] == "演练方案"
    assert ops["应急回退"]["status"] == "failed" and ops["应急回退"]["review_item_id"] == 4


def test_container_partial_failure_keeps_good_count(db):
    run = review(db)
    snapshot(db, run, "assets", {"容器K8S资产清单": 3})
    snapshot(db, run, "k8s", status="failed")
    row = by_label(dossier_facts(db, run, {})["resources"])["容器服务"]
    assert row["count"] == 3 and row["partial"]
