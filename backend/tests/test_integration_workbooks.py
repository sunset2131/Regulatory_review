import hashlib
import json
import os
import sys
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.drawing.image import Image as WorkbookImage
from PIL import Image
from PIL.PngImagePlugin import PngInfo
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from db.models import Base, K8SWorkbookExtraction, ReviewRun, ReviewTask, System, WorkbookExtraction
from services.integration_workbooks import monitor, tables, topology, xlsx
from services.topology_image import TOPOLOGY_SHEET
from services.workbook_extraction_service import TEMPLATES, extract_workbooks, stage_run_extractions


def _sheet(name, headers, values, number=7):
    return {"name": name, "headers": headers, "rows": [{"row_number": number, "values": values}]}


class IntegrationWorkbooksTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.db = Session(engine)
        self.addCleanup(self.db.close)
        self.db.add(System(id=1, system_key="demo", system_name="示例", normalized_name="示例", domain="B"))
        self.run = self._run(1)

    def _run(self, number, domain="B", system_id=1):
        run = ReviewRun(system_id=system_id, run_no=number, review_type="full" if number == 1 else "recheck",
                        status="failed", result_message="fail", domain=domain, review_domain=domain,
                        system_name="示例", raw_report_json="{}", merged_report_json="{}")
        self.db.add(run)
        self.db.flush()
        return run

    def _save(self, *sheets, kind="assets", run=None, source=None):
        run = run or self.run
        kwargs = {"system_id": run.system_id, "review_run_id": run.id, "status": "inherited" if source else "ready",
                  "source_run_id": (source or run).id, "sheets_json": json.dumps(sheets)}
        row = (K8SWorkbookExtraction(**kwargs) if kind == "k8s"
               else WorkbookExtraction(workbook_type=kind, **kwargs))
        self.db.add(row)
        self.db.flush()
        return row

    def test_reordered_fields_examples_and_safe_exports(self):
        sheet = _sheet("物理主机清单", ["硬件维保联系人及电话", "主机名称", "业务IP", "CPU (颗)", "内存 (GB)", "登录端口"],
                       ["禁止外发姓名", "demo", "192.0.2.10", 0, False, 22])
        sheet["rows"].append({"row_number": 8, "values": ["禁止外发姓名", "【示例】", None, {"formula": "=1+2"}]})
        sheet["rows"].append({"row_number": 9, "values": [None, "=1+1"]})
        self._save(sheet, _sheet("用户规划", ["帐号名"], ["禁止外发帐号"]))
        self._save(_sheet("主机账号清单", ["用户名"], ["禁止外发帐号"]), kind="accounts")
        results = tables(self.db, self.run, header_view="current")
        self.assertEqual(len(results), 1)
        first, second, _ = results[0]["rows"]
        self.assertEqual(first["row_number"], 7)
        self.assertEqual(first["fields"]["business_ipv4"], "192.0.2.10")
        self.assertIs(first["fields"]["memory_gb"], False)
        self.assertEqual(first["fields"]["cpu_cores"], 0)
        self.assertTrue(second["is_sample"])
        self.assertIn("cpu_cores", second["withheld"])
        commands = monitor(self.db, self.run)
        self.assertTrue(any(item["category"] == "host" and item["ip_list"] == ["192.0.2.10"]
                            and item["commands"]["bash"]["command"] for item in commands))
        self.assertNotIn("禁止外发", json.dumps([results, commands], ensure_ascii=False))
        for response in (xlsx(results), xlsx(commands, monitor=True)):
            self.assertEqual(response.headers["cache-control"], "no-store")
            workbook = load_workbook(BytesIO(response.body))
            self.addCleanup(workbook.close)
            cells = [cell for sheet in workbook for row in sheet for cell in row]
            self.assertNotIn("禁止外发", str([cell.value for cell in cells]))
            self.assertFalse(any(cell.data_type == "f" for cell in cells))

    def test_separate_k8s_and_system_information_sections(self):
        info = _sheet("系统信息", ["系统名称", "所属域"], ["示例", "B"], 2)
        info["rows"].extend([{"row_number": 4, "values": ["层级", "运维一、二线负责人"]},
                             {"row_number": 5, "values": ["一级", "禁止外发姓名"]}])
        self._save().comparison_json = json.dumps([info])
        self._save(_sheet("容器资产清单", ["集群名称", "命名空间", "负责人", "服务名称", "镜像名称"],
                          ["demo", "application", "禁止外发姓名", "gateway", "web"]), kind="k8s")
        assets, k8s = tables(self.db, self.run)
        self.assertEqual(assets["rows"][1]["fields"], {"operation_level": "一级"})
        self.assertEqual(k8s["rows"][0]["fields"]["image_name"], "web")
        self.assertNotIn("禁止外发", json.dumps([assets, k8s, monitor(self.db, self.run)], ensure_ascii=False))

    def test_contact_values_are_masked_in_summaries_other_sheets_and_commands(self):
        book = self._save(_sheet("物理主机清单", ["主机名", "硬件维保联系人及电话"],
                                 ["app-demo", "张某某 13800138000"]))
        book.summary_text = "配置正常\n由张某某审批"
        book.summary_status = "ready"
        self._save(_sheet("接口信息", ["接口名称", "URL/地址", "输入参数（选填）", "输出参数（选填）"],
                          ["张某某核验", "https://example.invalid/check?token=HiddenApiKey", "request_id", "status"]),
                   kind="interfaces")
        assets, interfaces = tables(self.db, self.run)
        self.assertIn("配置正常", assets["summary"]["text"])
        self.assertEqual(interfaces["rows"][0]["fields"]["output_parameters"], "status")
        data = json.dumps([assets, interfaces, monitor(self.db, self.run)], ensure_ascii=False)
        self.assertNotIn("张某某", data)
        self.assertNotIn("13800138000", data)
        self.assertNotIn("HiddenApiKey", data)

    def test_out_of_scope_sources_and_summary(self):
        sheet = _sheet("物理主机清单", ["主机名"], ["demo"])
        self._save(sheet)
        forbidden = self._run(2, "M")
        other = self._run(3, system_id=2)
        inherited = self._run(4)
        book = self._save(sheet, run=inherited, source=self.run)
        book.summary_source_run_id, book.summary_status, book.summary_text = forbidden.id, "ready", "禁止外发"
        book.changes_json = json.dumps({"status": "changed", "from_run_id": forbidden.id})
        projected, = tables(self.db, inherited)
        self.assertEqual(projected["source_run_id"], self.run.id)
        self.assertIsNone(projected["summary"])
        self.assertEqual(projected["changes"], {"status": "unavailable"})
        for source in (forbidden.id, other.id, None, 99999):
            book.source_run_id = source
            self.assertEqual(tables(self.db, inherited), [])
            self.assertEqual(monitor(self.db, inherited), [])

    def test_approved_topology_revalidates_original_bytes_and_inherited_source(self):
        picture = BytesIO()
        metadata = PngInfo()
        metadata.add_text("Author", "private-person")
        metadata.add_text("Comment", "private@example.invalid")
        with Image.new("RGBA", (24, 24), "blue") as image:
            image.putpixel((1, 1), (255, 0, 0, 0))
            image.save(picture, "PNG", pnginfo=metadata)
        content = picture.getvalue()
        digest = hashlib.sha256(content).hexdigest()
        workbook = Workbook()
        workbook.active.title = TOPOLOGY_SHEET
        workbook.active.add_image(WorkbookImage(picture), "B2")
        workbook.create_sheet("物理主机清单").append(["主机名", "业务网IPV4"])
        source = BytesIO()
        workbook.save(source)
        workbook.close()
        data = BytesIO()
        with ZipFile(data, "w") as archive:
            archive.writestr(TEMPLATES["B"]["assets"], source.getvalue())
        material = data.getvalue()
        stage_run_extractions(self.db, self.run, extract_workbooks(material, "B"))
        self.db.add(ReviewTask(task_type="new_full", status="succeeded", system_id=1, review_run_id=self.run.id,
                               source_file_name="archive.zip", source_file_path="archive.zip", source_file_size=len(material)))
        inherited = self._run(2)
        stage_run_extractions(self.db, inherited, inherit_from_run_id=self.run.id)
        self.db.flush()
        with tempfile.TemporaryDirectory() as folder, patch("services.source_evidence.UPLOAD_DIR", Path(folder)):
            Path(folder, "archive.zip").write_bytes(material)
            with patch.dict(os.environ, {"AUTH_REVIEW_READ_APPROVED_IMAGES": ""}):
                diagram = next(t for t in tables(self.db, inherited) if t["sheet_name"] == TOPOLOGY_SHEET)
                self.assertEqual(diagram["images"], [{"status": "restricted"}])
                with self.assertRaises(HTTPException):
                    topology(self.db, inherited, digest)
            with patch.dict(os.environ, {"AUTH_REVIEW_READ_APPROVED_IMAGES": digest}):
                diagram = next(t for t in tables(self.db, inherited) if t["sheet_name"] == TOPOLOGY_SHEET)
                self.assertNotEqual(diagram["images"][0]["image_id"], digest)
                response = topology(self.db, inherited, digest)
                self.assertEqual(response.media_type, "image/png")
                self.assertNotIn(b"private-person", response.body)
                self.assertNotIn(b"private@example.invalid", response.body)
                with Image.open(BytesIO(response.body)) as sanitized:
                    self.assertEqual(sanitized.info, {})
                    self.assertEqual(sanitized.size, (24, 24))
                    self.assertEqual(sanitized.getpixel((0, 0)), (0, 0, 255))
                    self.assertEqual(sanitized.getpixel((1, 1)), (255, 255, 255))
                with patch("services.integration_workbooks.MAX_BYTES", 10):
                    with self.assertRaises(HTTPException):
                        topology(self.db, inherited, digest)
                with patch("services.integration_workbooks.read_topology_picture", return_value=({}, b"changed")):
                    with self.assertRaises(HTTPException):
                        topology(self.db, inherited, digest)
                self.run.review_domain = "M"
                with self.assertRaises(HTTPException):
                    topology(self.db, inherited, digest)


if __name__ == "__main__":
    unittest.main()
