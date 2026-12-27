"""Opt-in, internal Excel coordinates and filtering before pagination."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import workbook_extraction_router as router
from db.models import Base, ReviewRun, System, WorkbookExtraction
from services.workbook_extraction_service import stage_run_extractions


class ExtractionSourceTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.engine = create_engine(f"sqlite:///{(Path(directory.name) / 'extractions.db').as_posix()}")
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(self.engine, expire_on_commit=False)
        app = FastAPI()
        app.include_router(router.router, prefix="/api")
        self.enterContext(patch.object(router, "SessionLocal", self.Session))
        self.client = self.enterContext(TestClient(app))
        with self.Session.begin() as db:
            self.system = System(system_key="test", system_name="多域", normalized_name="多域", domain="B")
            db.add(self.system)
            db.flush()
        self.path = f"/api/systems/{self.system.id}/extractions"
        self.params = {"workbook_type": "assets", "sheet_name": "云主机清单", "include_source": True, "exclude_samples": True}

    def stage(self, db, number, domain, sheets, *, filename="台账/设备.xlsx", kind="assets", inherit=None, system=None):
        system = system or self.system
        run = ReviewRun(system_id=system.id, run_no=number, domain=domain, review_domain=domain,
                        system_name=system.system_name, review_type="recheck" if inherit else "full", status="passed",
                        result_message="", merged_report_json="{}", raw_report_json="{}")
        db.add(run)
        db.flush()
        parsed = {kind: {"status": "ready", "source_file": filename, "sheets": sheets}} if sheets else {}
        stage_run_extractions(db, run, parsed, inherit_from_run_id=inherit)
        db.flush()
        return run

    def page(self, **kwargs):
        response = self.client.get(self.path + "/rows", params={**self.params, **kwargs})
        self.assertEqual(response.status_code, 200, response.text[:150])
        return response.json()

    def test_samples_are_removed_before_search_and_paging_and_default_wire_format_does_not_change(self):
        rows = [{"row_number": i + 5, "values": ["重复主机", i]} for i in range(104)]
        rows[1]["values"][1] = {"formula": '="【示例】"'}
        rows[47]["is_sample"] = True
        rows[101]["values"][1] = "【示例】不应影响下一页"
        with self.Session.begin() as db:
            run = self.stage(db, 1, "B", [{"name": "云主机清单", "headers": ["主机名", "数量"], "rows": rows}])
        legacy = self.page(run_id=run.id, exclude_samples=False, include_source=False)
        self.assertEqual(legacy["total"], 104)
        self.assertNotIn("row_sources", legacy)
        self.assertNotIn("sample_count", legacy)
        self.assertEqual(legacy["rows"], rows[:100])
        for scope in ({"run_id": run.id}, {"review_domain": "all"}):
            first = self.page(**scope, q="重复主机")
            next_page = self.page(**scope, offset=100)
            self.assertEqual((first["row_count"], first["sample_count"], first["total"]), (104, 3, 101))
            self.assertEqual(len(first["rows"]), 100)
            self.assertEqual(first["rows"][-1]["row_number"], 107)
            self.assertEqual([row["row_number"] for row in next_page["rows"]], [108])
            self.assertEqual(self.page(**scope, q="【示例】")["rows"], [])
            self.assertEqual(first["row_sources"]["B"]["source_file"], "设备.xlsx")
            self.assertEqual(first["row_sources"]["B"]["columns"], ["A", "B"])

    def test_ledger_search_skips_only_source_sequence_before_cross_domain_pagination(self):
        rows = [{"row_number": index + 2, "values": [5230, "设备-178", "旧值-5230", "主机"]}
                for index in range(100)]
        rows[0]["source_review_domain"] = None
        with self.Session.begin() as db:
            run = self.stage(db, 1, "B", [{
                "name": "云主机清单", "headers": ["序号", "业务编号", "序 号", "主机名"], "rows": rows,
            }])
            self.stage(db, 2, "S", [{
                "name": "云主机清单", "headers": ["业务编号", "主机名", "序号", "序号"],
                "rows": [
                    {"row_number": 8, "values": ["设备-178", {"formula": "=A18+1"}, 5230, 5230]},
                    {"row_number": 9, "values": ["设备-5230", "可见编号", 1, 2]},
                    {"row_number": 10, "values": ["设备-5230", "【示例】", 3, 4]},
                ],
            }])

        for scope, expected in [({"run_id": run.id}, 100), ({"review_domain": "all"}, 102)]:
            legacy = self.page(**scope, q="5230")
            self.assertEqual(legacy["total"], expected)
            self.assertEqual(legacy, self.page(**scope, q="5230", exclude_sequence_from_search=False))
        single = self.page(run_id=run.id, q="5230", exclude_sequence_from_search=True)
        self.assertEqual((single["total"], single["rows"]), (0, []))
        scoped = self.page(run_id=run.id, source_review_domain="B", q="设备", exclude_sequence_from_search=True)
        self.assertEqual(scoped["total"], 100)

        options = {"review_domain": "all", "header_view": "current", "exclude_sequence_from_search": True}
        result = self.page(**options, q="5230")
        self.assertEqual((result["row_count"], result["sample_count"], result["total"]), (103, 1, 1))
        self.assertEqual(result["rows"][0]["values"][1], "设备-5230")
        self.assertEqual(self.page(**options, q="a18+1")["total"], 1)
        self.assertEqual(self.page(**options, q="5230", source_review_domain="B")["total"], 0)
        last = self.page(**options, offset=100, q="设备-178")
        self.assertEqual(last["total"], 101)
        self.assertEqual([row["row_number"] for row in last["rows"]], [8])
        self.assertEqual(last["rows"][0]["values"][1], "设备-178")
        self.assertEqual(last["row_sources"]["S"]["columns"][1], "A")

    def test_template_projection_and_merged_columns_trace_the_original_ready_run(self):
        with self.Session.begin() as db:
            source = self.stage(db, 1, "B", [
                {"name": "云主机清单", "headers": ["名称", "规格", "交维情况", "登录端口"],
                 "rows": [{"row_number": 22, "values": ["主机A", "规格1", False, 0]},
                          {"row_number": 23, "values": ["主机B", "【示例】", True, 80]},
                          {"row_number": 25, "values": ["主机C", {"formula": '="模板示例"'}, False, 80]}]},
                {"name": "旧表", "headers": ["同名", "同名", "主机"], "rows": [{"row_number": 24, "values": [0, 1, 2]}]},
            ])
            inherited = self.stage(db, 2, "B", [], inherit=source.id)
            self.stage(db, 3, "S", [
                {"name": "云主机清单", "headers": ["登录端口", "名称"], "rows": [{"row_number": 8, "values": [88, "主机S"]}]},
                {"name": "旧表", "headers": ["主机", "同名", "新增"], "rows": [{"row_number": 8, "values": [5, 6, 7]}]},
            ], filename="目录/其他.xlsx")
        scope = {"review_domain": "all", "header_view": "current"}
        statements = []
        event.listen(self.engine, "after_cursor_execute", lambda conn, cursor, sql, *rest: statements.append(sql))
        result = self.page(**scope)
        self.assertFalse(any("merged_report_json" in sql or "raw_report_json" in sql for sql in statements))
        self.assertEqual((result["total"], result["sample_count"]), (2, 2))
        self.assertEqual(result["rows"][0]["row_number"], 22)
        self.assertEqual(result["rows"][1]["row_number"], 8)
        b, s = result["row_sources"]["B"], result["row_sources"]["S"]
        self.assertEqual((b["review_run_id"], b["source_run_id"], b["source_run_no"], b["status"]),
                         (inherited.id, source.id, 1, "inherited"))
        self.assertEqual(s["source_file"], "其他.xlsx")
        by_header = dict(zip(result["headers"], b["columns"]))
        self.assertEqual(by_header["登录端口"], "D")
        self.assertEqual(by_header["交维情况"], "C")
        self.assertIsNone(by_header["资源池"])
        self.assertEqual(s["columns"][result["headers"].index("登录端口")], "A")
        self.assertIs(result["rows"][0]["values"][result["headers"].index("交维情况")], False)
        self.assertEqual(self.page(**scope, source_review_domain="S")["rows"], result["rows"][1:])
        old = self.page(**scope, sheet_name="旧表")
        self.assertEqual(old["headers"], ["同名", "同名", "主机", "新增"])
        self.assertEqual(old["row_sources"]["B"]["columns"], ["A", "B", "C", None])
        self.assertEqual(old["row_sources"]["S"]["columns"], ["B", None, "A", "C"])
        self.assertNotIn("_source_order", json.dumps(result))
        original = self.page(run_id=inherited.id)
        self.assertEqual(original["row_sources"]["B"]["columns"], ["A", "B", "C", "D"])

    def test_missing_cross_system_and_unrelated_domain_source_are_not_accepted(self):
        with self.Session.begin() as db:
            other = System(system_key="other", system_name="另一系统", normalized_name="另一系统", domain="B")
            db.add(other)
            db.flush()
            sheets = [{"name": "云主机清单", "headers": ["名称"], "rows": [{"values": ["记录"]}]}]
            wrong_system = self.stage(db, 1, "B", sheets, system=other)
            wrong_domain = self.stage(db, 1, "S", sheets)
            current = self.stage(db, 2, "B", sheets)
            later = self.stage(db, 3, "B", sheets)
        for source_id in (None, wrong_system.id, wrong_domain.id, later.id):
            with self.Session.begin() as db:
                row = db.scalar(select(WorkbookExtraction).where(
                    WorkbookExtraction.review_run_id == current.id, WorkbookExtraction.workbook_type == "assets"))
                row.status, row.source_run_id = "inherited", source_id
            result = self.page(run_id=current.id)
            self.assertNotIn("row_number", result["rows"][0])
            source = result["row_sources"]["B"]
            self.assertIsNone(source["source_file"])
            self.assertIsNone(source["source_run_id"])
            self.assertIsNone(source["source_run_no"])
            self.assertEqual(source["columns"], [None])

    def test_k8s_inherits_the_original_workbook_across_multiple_rechecks(self):
        with self.Session.begin() as db:
            first = self.stage(db, 1, "B", [
                {"name": "容器资产清单", "headers": ["服务名称", "集群名称"],
                 "rows": [{"row_number": 3, "values": ["服务甲", "集群乙"]}]}
            ], kind="k8s", filename=r"交维材料\容器资产清单.xlsx")
            second = self.stage(db, 2, "B", [], inherit=first.id)
            third = self.stage(db, 3, "B", [], inherit=second.id)
        for scope in ({"review_domain": "all"}, {"run_id": third.id}):
            result = self.page(**scope, workbook_type="k8s", sheet_name="容器资产清单")
            source = result["row_sources"]["B"]
            self.assertEqual((source["source_run_id"], source["review_run_id"]), (first.id, third.id))
            self.assertEqual(source["source_file"], "容器资产清单.xlsx")
            self.assertEqual(source["columns"], ["A", "B"])
            self.assertEqual(result["rows"][0]["row_number"], 3)

    def test_conflicting_embedded_source_does_not_borrow_another_domains_coordinates(self):
        with self.Session.begin() as db:
            first = self.stage(db, 1, "B", [
                {"name": "云主机清单", "headers": ["主机名"], "rows": [
                    {"row_number": 8, "source_review_domain": "S", "values": ["错误的域"]},
                    {"row_number": 9, "source_run_id": 1019, "values": ["错误的轮次"]},
                    {"row_number": 10, "source_review_domain": None, "values": ["旧格式"]},
                ]}
            ])
            self.stage(db, 2, "S", [{"name": "云主机清单", "headers": ["主机名"],
                                     "rows": [{"row_number": 6, "values": ["真实的 S 域"]}]}])
        rows = self.page(review_domain="all")["rows"]
        self.assertEqual([(row["source_review_domain"], row["source_run_id"]) for row in rows[:3]],
                         [(None, None)] * 3)
        self.assertEqual(self.page(review_domain="all", source_review_domain="S")["rows"], rows[3:])
        legacy = self.page(run_id=first.id, source_review_domain="B", include_source=False, exclude_samples=False)
        self.assertEqual([row["row_number"] for row in legacy["rows"]], [9, 10])

    def test_redacted_account_columns_never_get_a_guessed_coordinate(self):
        with self.Session.begin() as db:
            account = self.stage(db, 1, "S-OS", [
                {"name": "后台账号", "headers": ["主机", "账号"], "rows": [{"row_number": 12, "values": ["主机", "运维"]}]}
            ], kind="accounts")
        result = self.page(run_id=account.id, workbook_type="accounts", sheet_name="后台账号")
        self.assertEqual(result["row_sources"]["S-OS"]["columns"], [None, None])
        self.assertEqual(result["rows"][0]["row_number"], 12)


if __name__ == "__main__":
    unittest.main()
