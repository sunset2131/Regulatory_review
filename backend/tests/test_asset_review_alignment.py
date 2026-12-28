"""Cross-item and workbook contract fixtures. No external model or application data."""
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from openpyxl import Workbook
from openpyxl.drawing.image import Image as Drawing
from PIL import Image

from pipeline import orchestrator
from pipeline.asset_evidence import asset_decision, cross_check, prepare_assets
from pipeline.material_index import build_material_index
from pipeline.workbook_review import review_current_workbooks
from services.asset_ledger.registry import CURRENT_HEADERS, TABLES
from services.asset_ledger.review_assets import RULES_VERSION
from services.asset_ledger.validation import header_fields, validate_record
from services.workbook_extraction_service import parse_workbook, WorkbookExtractionError, TEMPLATES


def inventory():
    return {
        "system_profile": [{"system_name": "联调核验", "business_domain": "B域"}],
        "asset_overview": [{"host_name": "app01", "inventory_name": "物理主机清单"}],
        "physical_host": [{"host_name": "app01", "business_ipv4": "192.0.2.1"},
                          {"host_name": "app02", "business_ipv4": "192.0.2.2"}],
        "database_server": [{"server_name": "db01"}],
        "filesystem_plan": [{"host_or_group": "app01~02", "mount_path": "/data"}],
        "user_plan": [{"host_or_group": "app01", "account_name": "web"}],
        "middleware": [{"middleware_name": "nginx", "server_name": "app01", "listen_port": "443"}],
        "network_mapping": [{"ip_network": "192.0.2.0/24"}],
        "database_source": [{"server_name": "app01", "data_source_config_path": "/App/conf"}],
        "certificate": [{"domain_name": "unit.invalid", "certificate_type": "TLS", "deployed_component": "web"}],
    }


def workbook(rows):
    book = Workbook()
    book.remove(book.active)
    for code, entries in rows.items():
        tab = book.create_sheet("容器资产清单" if code == "k8s_service" else TABLES[code]["sheet"])
        if code == "k8s_service":
            tab.append(["环境状态"])
        fields = CURRENT_HEADERS[code]
        tab.append([label for label, _ in fields])
        for entry in entries:
            tab.append([entry.get(key) for _, key in fields])
        if code == "system_profile":
            tab.append([])
            tab.append([label for label, _ in CURRENT_HEADERS["system_operations"]])
    if "system_profile" in rows:
        data = BytesIO()
        Image.new("RGB", (96, 48), "blue").save(data, "PNG")
        book.create_sheet("系统拓扑图").add_image(Drawing(data), "A1")
    output = BytesIO()
    book.save(output)
    return output.getvalue()


def review(rows, kind="assets"):
    parsed = parse_workbook(workbook(rows), kind, "fixture.xlsx", new_review=True)
    return review_current_workbooks((kind,), {kind: parsed}, ("B",))


class AlignmentTests(unittest.TestCase):
    def test_archive_uses_program_before_monitoring_even_when_monitoring_is_first(self):
        data = BytesIO()
        with ZipFile(data, "w") as archive:
            archive.writestr(TEMPLATES["B"]["assets"], workbook(inventory()))
            archive.writestr("2.监控服务/核对.txt", "合成证据")
        fields = {"主机接入": {"found": True, "source": "核对.txt", "evidence": "合成证据", "value": "192.0.2.1"}}
        with (patch.object(orchestrator, "build_material_index", return_value=None),
              patch.object(orchestrator, "_fallback_documents", return_value=[]),
              patch.object(orchestrator, "extract_fields", return_value=fields) as extractor,
              patch("pipeline.ai_decision._request_ai_score", side_effect=RuntimeError) as model):
            report = orchestrator.run(data.getvalue(), ["资产配置管理", "监控服务"], "B")
        self.assertEqual((extractor.call_count, model.call_count), (1, 1))
        monitoring, assets = report["check_results"]
        self.assertEqual(monitoring["asset_cross_check"]["fields"]["主机接入"]["unknown"], 0)
        self.assertFalse(monitoring["pass"])
        self.assertTrue(assets["pass"])
        self.assertEqual(assets["score"], 90)

    def test_bad_workbook_does_not_cancel_monitoring_or_provide_host_evidence(self):
        for content in (b"corrupt", workbook({"system_profile": [{"system_name": "测试"}]})):
            data = BytesIO()
            with ZipFile(data, "w") as archive:
                archive.writestr(TEMPLATES["B"]["assets"], content)
                archive.writestr("2.监控服务/核对.txt", "合成证据")
            fields = {"主机接入": {"found": True, "source": "核对.txt", "evidence": "合成证据", "value": "192.0.2.1"}}
            with (patch.object(orchestrator, "build_material_index", return_value=None),
                  patch.object(orchestrator, "_fallback_documents", return_value=[]),
                  patch.object(orchestrator, "extract_fields", return_value=fields) as extractor,
                  patch("pipeline.ai_decision._request_ai_score", side_effect=RuntimeError)):
                report = orchestrator.run(data.getvalue(), ["资产配置管理", "监控服务"], "B")
            monitoring, assets = report["check_results"]
            self.assertEqual(extractor.call_count, 1)
            self.assertNotIn("asset_cross_check", monitoring)
            self.assertTrue(monitoring["host_check_skipped"])
            self.assertTrue(assets["workbook_validation"]["violations"])
            self.assertFalse(assets["pass"])
            self.assertLessEqual(assets["score"], 79)

    def test_unsupported_raw_alias_has_explicit_repair_location(self):
        data = inventory()
        data["system_profile"][0]["business_domain"] = "大数据(BI)"
        self.assertEqual(review(data)["status"], "passed")
        parsed = parse_workbook(workbook(data), "assets", "fixture.xlsx", new_review=True)
        host = next(sheet for sheet in parsed["comparison"] if sheet["name"] == "物理主机清单")
        host["headers"][0] = "主机名称"
        issue, = review_current_workbooks(("assets",), {"assets": parsed}, ("B",))["violations"]
        self.assertEqual((issue["code"], issue["cell"]), ("IMPORT_HEADER_ALIAS", "A1"))
        self.assertIn("主机名", issue["message"])

    def test_asset_check_precedes_document_scoring_and_has_no_model_dependency(self):
        data = parse_workbook(workbook(inventory()), "assets", "fixture.xlsx", new_review=True)
        items = [{"rule": {"name": name, "domains": ["BM"]}, "dir": {"path": "unused", "name": name}}
                 for name in ("监控服务", "资产配置管理")]
        prepare_assets(items, "BM", {"assets": data}, ("B",))
        with patch.object(orchestrator, "extract_fields", side_effect=AssertionError), patch.object(
                orchestrator, "make_decision", side_effect=AssertionError):
            decision, _, _ = orchestrator._review_one_item(items[1], {})
        self.assertEqual(decision["workbook_validation"]["rules_version"], RULES_VERSION)
        self.assertTrue(decision["pass"], decision["reason"])
        self.assertEqual(decision["scored_by"], "program")
        fields = {"主机接入": {"found": True, "source": "监控", "evidence": "原文", "value": "192.0.2.1 192.0.2.7"}}
        doc = {"pass": True, "score": 98, "fields": fields}
        cross_check(doc, items[0]["host_evidence"], ["192.0.2.1", "2001:db8::1"])
        self.assertEqual((doc["review_status"], doc["score"]), ("warning", 98))
        self.assertEqual(doc["asset_cross_check"]["fields"]["主机接入"]["unknown"], 1)
        self.assertEqual(doc["asset_cross_check"]["fields"]["账号关联主机"]["total"], 2)
        self.assertNotIn("192.0.2", str(doc["suggestions"]))
        backup = {"pass": True, "score": 99, "fields": {
            key: dict(found=True, evidence="合成证据", source="备份", value=value)
            for key, value in (("备份主机名", "app01"), ("备份主机IP", "192.0.2.2"))
        }}
        cross_check(backup, items[0]["host_evidence"])
        self.assertEqual(backup["asset_cross_check"]["fields"]["备份主机名与 IP 的对应关系"]["unknown"], 1)
        self.assertEqual(backup["score"], 99)

    def test_no_pending_asset_documents_and_no_context_on_failed_check(self):
        items = [{"rule": {"name": name}, "dir": {"path": "unused"}} for name in ("监控服务", "资产配置管理")]
        prepare_assets(items, "BM", {}, ("B",))
        self.assertNotIn("host_evidence", items[0])
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root) / "资产配置管理"
            folder.mkdir()
            (folder / "unreviewed.xlsx").touch()
            index = build_material_index(root, initial_directories=[], excluded_directories=[folder])
            self.assertFalse(index._pending_paths)

    def test_header_reordering_and_alias_collision(self):
        headers = [name for name, _ in CURRENT_HEADERS["interface"]][::-1]
        headers[headers.index("提供方")] = "接口提供方"
        self.assertEqual(header_fields("interface", headers, current=True)[-2][1], "interface_name")
        headers[0] = "提供方"
        self.assertIsNone(header_fields("interface", headers, current=True))
        self.assertFalse(validate_record("interface", {"sequence_no": 1})[0])

    def test_missing_components_and_scoring_not_limited_by_examples(self):
        result = review({"interface": [{"sequence_no": index} for index in range(1, 58)]}, "interfaces")
        self.assertEqual((result["required_failed"], result["total_violations"], len(result["violations"])), (1, 57, 50))
        self.assertEqual(result["violations"][0]["cell"], "B2")
        self.assertLessEqual(asset_decision(result)["score"], 79)

    def test_duplicate_cleanup_and_opaque_identity_parts(self):
        row = {"interface_name": "Gateway", "url_or_address": "/Pay", "provider": "a"}
        result = review({"interface": [row, {**row, "sequence_no": 5}, {**row, "url_or_address": "/pay"}]}, "interfaces")
        self.assertEqual(result["status"], "passed")
        self.assertEqual(result["advisories"][0]["severity"], "P3")
        result = review({"interface": [row, {**row, "provider": "A", "consumer": "web"}]}, "interfaces")
        self.assertEqual(result["violations"][0]["first_row_number"], 2)
        data = inventory()
        data["database_source"].append({"server_name": "APP01", "data_source_config_path": "/app/conf"})
        self.assertEqual(review(data)["status"], "passed")
        data["middleware"].append({**data["middleware"][0], "listen_port": 80})
        self.assertEqual(review(data)["violations"][0]["code"], "IDENTITY_CONFLICT")

    def test_mandatory_host_source_extra_profile_and_missing_path(self):
        data = inventory()
        data["asset_overview"][0]["inventory_name"] = "云主机清单"
        data["database_source"][0].pop("data_source_config_path")
        result = review(data)
        self.assertEqual({entry["code"] for entry in result["violations"]}, {"SOURCE_MISMATCH", "REQUIRED_FIELD_MISSING"})
        self.assertNotIn("数据库源清单·数据源配置文件位置", result["ordinary_missing"])
        data = inventory()
        data["system_profile"] *= 2
        self.assertIn("MULTIPLE_PROFILES", {entry["code"] for entry in review(data)["violations"]})

    def test_p2_not_hidden_by_fifty_p3(self):
        data = inventory()
        data["certificate"][0]["expiry_date"] = "2020-01-01"
        data["middleware"] *= 53
        result = review(data)
        self.assertEqual(result["risk_total"], 1)
        self.assertEqual(result["advisories"][0]["code"], "CERTIFICATE_EXPIRED")
        self.assertEqual(len(asset_decision(result)["suggestions"]), 1)

    def test_container_group_distinguishes_image_and_service_conflicts(self):
        row = dict(cluster_name="prd", namespace_name="ops", service_name="index", image_name="worker",
                   image_version="1", image_registry="repo1", mapped_port="8443")
        def check(*others):
            return review({"k8s_service": [row, *[{**row, **other} for other in others]]}, "k8s")
        self.assertEqual(check({"image_name": "web", "image_version": "2"})["status"], "passed")
        self.assertEqual(check({"mapped_port": "8001"})["violations"][0]["code"], "SERVICE_CONFLICT")
        self.assertEqual(check({"image_version": "2"})["violations"][0]["code"], "IMAGE_CONFLICT")
        self.assertEqual(check({"image_registry": "repo2"}, {"image_registry": ""})["violations"][0]["code"],
                         "IMAGE_REPOSITORY_AMBIGUOUS")

    def test_duplicate_sheet_is_rejected_before_row_selection(self):
        book = Workbook()
        book.active.title = "云主机清单"
        book.create_sheet("云主机清单 ")
        stream = BytesIO()
        book.save(stream)
        with self.assertRaises(WorkbookExtractionError) as error:
            parse_workbook(stream.getvalue(), "devices", "fixture.xlsx", new_review=True)
        self.assertEqual(error.exception.code, "SHEET_AMBIGUOUS")
