"""Exercise the actual review, persistence, auth and download boundaries without live materials."""
import hashlib
import json
import os
import tempfile
import unittest
from types import SimpleNamespace
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from fastapi import FastAPI
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from openpyxl.comments import Comment
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import asset_handoff_router as api
from auth_router import AuthenticationMiddleware
from services.runtime_settings import asset_handoff as access, store
from db.models import Base, ReviewRun, ReviewTask, System, WorkbookExtraction
from pipeline import orchestrator
from services.material_workbooks import NEW_FILENAMES, TEMPLATE_VERSION
from services.asset_handoff_fields import safe_value
from services.asset_handoff_source import check_original
from services.recheck_service import merge_recheck_report
from services.review_store import stage_full_review, stage_recheck_review
from services.workbook_extraction_service import TEMPLATES, parse_workbook, prepare_run_extractions, stage_run_extractions
from test_asset_review_alignment import inventory, workbook


ROOT = "/api/integration/v1/asset-handoffs"
TOKEN = "handoff-test-only-" * 3
OTHER = "review-test-only-" * 3


def interface_book(**values):
    return workbook({"interface": [dict(sequence_no=1, interface_name="查询", provider="测试系统",
                                        interface_type="HTTP", interface_purpose="验证", **values)]})


class HandoffTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.archive = root / "test.zip"
        self.enterContext(patch("services.source_evidence.UPLOAD_DIR", root))
        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.sessions = sessionmaker(engine)
        self.enterContext(patch.object(api, "SessionLocal", self.sessions))
        app = FastAPI()
        key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
        app.state.runtime_settings = SimpleNamespace(session_factory=self.sessions, encryption_key=key)
        self.policy = {**access.DEFAULTS, "enabled": True, "allow_http": True, "all_systems": False,
                       "system_ids": [1], "domains": ["B", "M", "S-OS"], "cidrs": ["10.0.0.0/8"]}
        self.record = {"version": 1, "values_json": self.policy,
                       "secrets_json": {access.SECRET: store.encrypt_value(access.SECRET, TOKEN, key)}}
        self.enterContext(patch.object(access, "_row", return_value=self.record))
        self.access_event = self.enterContext(patch.object(access, "record_access"))
        app.include_router(api.router, prefix="/api")
        app.add_middleware(AuthenticationMiddleware, session_factory=self.sessions)
        self.client = self.enterContext(TestClient(app, base_url="https://example.test", client=("10.1.2.3", 50000)))
        self.headers = {"Authorization": "Bearer " + TOKEN}
        self.enterContext(patch.dict(os.environ, {
            "AUTH_REVIEW_READ_TOKENS": OTHER,
        }))

    def seed(self, interface=None, k8s=None, domain="B"):
        rows = inventory()
        rows["user_plan"][0]["account_name"] = "PRIVATE_ACCOUNT"
        rows["physical_host"][0].update(hardware_vendor_contact="PRIVATE_PHONE", notes="PRIVATE_NOTES",
                                        resource_pool="password=PRIVATE_VALUE")
        rows["middleware"][0]["start_command"] = "PRIVATE_COMMAND"
        rows["certificate"][0]["private_key_file_path"] = "PRIVATE_KEY"
        devices = domain == "S-OS"
        rows["system_profile"][0]["business_domain"] = "S域" if devices else domain + "域"
        kind = "devices" if devices else "assets"
        item = "交维设备清单" if devices else "资产配置管理"
        self.main = workbook(rows)
        self.entries = {TEMPLATES[domain][kind]: self.main}
        targets = [item]
        if interface:
            self.entries[NEW_FILENAMES["S" if domain == "S" else "BM"]["interfaces"]] = interface
            targets.append("系统故障处理服务" if domain == "S" else "统一服务台")
        if k8s:
            self.entries[NEW_FILENAMES["BM"]["k8s"]] = k8s
        self.write()
        parsed = {}
        with (patch.object(orchestrator, "build_material_index", return_value=None),
              patch.object(orchestrator, "_fallback_documents", return_value=[]),
              patch.object(orchestrator, "extract_fields", return_value={}),
              patch.object(orchestrator, "make_decision", return_value={
                  "pass": True, "review_status": "warning", "score": 88, "fields": {},
              }),
              patch("pipeline.ai_decision._request_ai_score", side_effect=AssertionError)):
            report = orchestrator.run(self.archive.read_bytes(), targets, domain, parsed_workbooks=parsed)
        self.assertEqual({entry["item_name"] for entry in report["check_results"]}, set(targets))
        for entry in report["check_results"]:
            self.assertTrue(entry["pass"], entry.get("reason"))
            self.assertEqual(entry["workbook_validation"]["status"], "passed")
        report["summary"].update(review_outcome="failed", failed=1)
        with self.sessions.begin() as db:
            system, run = stage_full_review(db, report)
            prepared = prepare_run_extractions(db, run, parsed, template_version=TEMPLATE_VERSION)
            stage_run_extractions(db, run, prepared=prepared)
            db.add(ReviewTask(task_type="new_full", status="succeeded", system_id=system.id, review_run_id=run.id,
                              source_file_name=self.archive.name, source_file_path=self.archive.name,
                              source_file_size=self.archive.stat().st_size))
            self.origin = run.id
            self.path = f"{ROOT}/{system.id}/{domain}/{run.id}"

    def write(self):
        with ZipFile(self.archive, "w") as archive:
            for path, content in self.entries.items():
                archive.writestr(path, content)

    def inherit(self, previous, recheck=None):
        with self.sessions.begin() as db:
            system = db.get(System, 1)
            run = db.get(ReviewRun, previous)
            report = json.loads(run.merged_report_json)
            raw = recheck or {**report, "check_results": []}
            merged = merge_recheck_report(report, raw, ["监控服务"], run.run_no)
            current = stage_recheck_review(db, system, raw, merged, ["监控服务"])
            prepared = prepare_run_extractions(db, current, {}, previous, template_version=TEMPLATE_VERSION)
            stage_run_extractions(db, current, prepared=prepared)
            return current.id

    def get(self, path=ROOT, status=200):
        response = self.client.get(path, headers=self.headers)
        self.assertEqual(response.status_code, status, response.content[:300])
        self.assertEqual(response.headers.get("cache-control"), "no-store")
        return response

    def test_failed_round_projection_paging_and_safe_copy(self):
        self.seed()
        entry, = self.get().json()["items"]
        self.assertFalse(entry["run_passed"])
        self.assertEqual(entry["source_sha256"], hashlib.sha256(self.main).hexdigest())
        self.assertEqual(entry["source_policy"], "restricted")
        path = self.path + "/assets"
        response = self.get(path)
        self.assertNotIn("PRIVATE", response.text)
        page = response.json()
        hosts = [r for r in page["items"] if r["table_code"] == "physical_host"]
        self.assertEqual(hosts[0]["fields"]["business_ipv4"], "192.0.2.1")
        self.assertIn("resource_pool", hosts[0]["withheld"])
        self.assertNotIn("user_plan", {r["table_code"] for r in page["items"]})
        self.assertEqual(self.get(path + "?offset=1&limit=1").json()["items"], page["items"][1:2])
        self.get(path + "?limit=201", 422)
        self.get(path + "/source.xlsx", 409)
        copy = self.get(path + "/snapshot.xlsx")
        self.assertEqual(copy.headers["X-Content-SHA256"], hashlib.sha256(copy.content).hexdigest())
        self.assertEqual(copy.headers["X-Source-SHA256"], entry["source_sha256"])
        book = load_workbook(BytesIO(copy.content))
        self.assertNotIn("PRIVATE", str([row for sheet in book for row in sheet.values]))
        self.assertEqual(book["物理主机清单"]["A2"].value, "app01")
        self.assertTrue(book["系统信息"]["A4"].value)
        book.close()
        self.assertEqual(self.get(path).json(), page)

    def test_scope_and_token_isolation(self):
        self.assertEqual(self.client.get(ROOT).status_code, 401)
        self.assertEqual(self.client.get(ROOT, headers={"Authorization": "Bearer " + OTHER}).status_code, 401)
        self.assertEqual(self.client.post(ROOT, headers=self.headers).status_code, 403)
        self.get("http://example.test" + ROOT)
        with patch.dict(self.policy, allow_http=False):
            self.get("http://example.test" + ROOT, 403)
            self.get(ROOT)
        with patch.dict(self.policy, cidrs=["192.0.2.0/24"]):
            self.get("http://example.test" + ROOT, 403)
            with TestClient(self.client.app, base_url="http://example.test", client=("192.0.2.8", 50000)) as external:
                self.assertEqual(external.get(ROOT, headers=self.headers).status_code, 403)
                self.assertEqual(external.get("https://example.test" + ROOT, headers=self.headers).status_code, 200)
        self.get(ROOT + "/1/B/1/accounts", 403)
        self.get(ROOT + "?system_id=2", 404)
        self.get(ROOT + "?review_domain=S", 404)
        for key, value in (("enabled", False), ("system_ids", []), ("domains", ["B", "unknown"]),
                           ("cidrs", []), ("kinds", []), ("cidrs", ["0.0.0.0/0"])):
            with patch.dict(self.policy, {key: value}):
                self.get(ROOT, 401)
        with patch.dict(self.record, secrets_json={}):
            self.get(ROOT, 401)
        with patch.dict(os.environ, {"AUTH_REVIEW_READ_TOKENS": TOKEN}):
            self.get(ROOT, 401)

    def test_kind_and_original_policy_apply_to_every_route(self):
        self.seed(interface_book(url_or_address="https://example.invalid/query"))
        path = self.path + "/interfaces"
        with patch.dict(self.policy, kinds=["assets"]):
            self.assertEqual([x["kind"] for x in self.get().json()["items"]], ["assets"])
            for suffix in ("", "/source.xlsx", "/snapshot.xlsx"):
                self.get(path + suffix, 404)
        with patch.dict(self.policy, allow_source=False):
            self.assertEqual(self.get(path).json()["source_policy"], "restricted")
            self.assertTrue(all(x["source_policy"] == "restricted" for x in self.get().json()["items"]))
            self.get(path + "/source.xlsx", 404)
            self.get(path + "/snapshot.xlsx")
        self.get(path + "/source.xlsx")
        self.assertEqual(self.access_event.call_args.args[1:], ("10.1.2.3", 1, 200))

    def test_monitor_rechecks_cannot_replace_passed_inventory(self):
        self.seed()
        previous = self.origin
        for value in ("unreviewed-one", "unreviewed-two"):
            replacement = inventory()
            replacement["physical_host"][0]["host_name"] = value
            material = BytesIO()
            with ZipFile(material, "w") as archive:
                archive.writestr(TEMPLATES["B"]["assets"], workbook(replacement))
            parsed = {}
            with (patch.object(orchestrator, "build_material_index", return_value=None),
                  patch.object(orchestrator, "_fallback_documents", return_value=[]),
                  patch.object(orchestrator, "extract_fields", return_value={}),
                  patch.object(orchestrator, "make_decision", return_value={
                      "pass": False, "review_status": "failed", "score": 50, "fields": {},
                  }), patch("pipeline.ai_decision._request_ai_score", side_effect=AssertionError)):
                raw = orchestrator.run(material.getvalue(), ["监控服务"], "B", parsed_workbooks=parsed)
            self.assertEqual([item["item_name"] for item in raw["check_results"]], ["监控服务"])
            self.assertNotIn("assets", parsed)
            previous = self.inherit(previous, raw)
            latest = self.get().json()["items"][0]
            self.assertEqual((latest["review_run_id"], latest["source_run_id"]), (previous, self.origin))
            self.assertEqual(latest["source_sha256"], hashlib.sha256(self.main).hexdigest())

    def test_inheritance_cursor_and_no_cross_domain_or_system(self):
        self.seed(interface_book(url_or_address="https://example.invalid/query"))
        current = self.inherit(self.inherit(self.origin))
        page = self.get(ROOT + "?limit=1").json()
        self.assertEqual(page["next_before_run_id"], current)
        self.assertEqual({r["source_run_id"] for r in page["items"]}, {self.origin})
        self.assertEqual(len(page["items"]), 2)
        self.assertEqual(self.get(ROOT + f"?before_run_id={current}&limit=1").json()["items"][0]["review_run_id"], current-1)
        path = f"{ROOT}/1/B/{current}"
        self.get(path + "/assets")
        self.get(path.replace("/B/", "/M/") + "/assets", 404)
        self.get(f"{ROOT}/2/B/{current}/assets", 404)
        original = self.get(path + "/interfaces/source.xlsx")
        self.assertEqual(original.content, self.entries[NEW_FILENAMES["BM"]["interfaces"]])
        with self.sessions.begin() as db:
            db.get(ReviewRun, self.origin).review_domain = "M"
        self.get(path + "/assets", 404)
        self.get(path + "/interfaces/source.xlsx", 404)

    def test_substituted_worksheet_and_snapshot(self):
        self.seed(interface_book(url_or_address="https://example.invalid"))
        path = self.path + "/interfaces"
        self.entries[NEW_FILENAMES["BM"]["interfaces"]] = interface_book(url_or_address="https://other.invalid")
        self.write()
        self.get(path + "/source.xlsx", 409)
        self.assertNotIn("other.invalid", self.get(path).text)
        self.archive.unlink()
        self.get(path + "/source.xlsx", 409)
        with self.sessions.begin() as db:
            db.scalar(select(WorkbookExtraction).where(WorkbookExtraction.workbook_type == "interfaces")).comparison_json = "[]"
        self.get(path, 409)
        self.get(path + "/snapshot.xlsx", 409)

    def test_private_interface_columns_and_embedded_secrets(self):
        self.seed(interface_book(url_or_address="https://user:PRIVATE_PASSWORD@example.invalid", input_parameters="PRIVATE_DATA"))
        path = self.path + "/interfaces"
        self.assertNotIn("PRIVATE", self.get(path).text)
        self.get(path + "/source.xlsx", 409)

    def test_reject_failed_legacy_forced_or_stale(self):
        self.seed()
        with self.sessions() as db:
            report = json.loads(db.get(ReviewRun, self.origin).merged_report_json)
        item = report["check_results"][0]
        check = item["workbook_validation"]
        for obj, key, value in ((item, "pass", False), (check, "status", "failed"), (check, "required_failed", 1),
                                (check, "rules_version", "old"), (report, "asset_review_version", None),
                                (check, "reviewed_files", {}), (item, "scored_by", "ai")):
            with patch.dict(obj, {key: value}), self.sessions.begin() as db:
                db.get(ReviewRun, self.origin).merged_report_json = json.dumps(report)
            self.assertEqual(self.get().json()["items"], [])
            self.get(self.path + "/assets", 404)
        with self.sessions.begin() as db:
            run = db.get(ReviewRun, self.origin)
            run.merged_report_json, run.review_type = json.dumps(report), "force_pass"
        self.get(self.path + "/assets", 404)
        with self.sessions.begin() as db:
            db.get(ReviewRun, self.origin).review_type = "full"
            db.scalar(select(WorkbookExtraction).where(WorkbookExtraction.workbook_type == "assets")).status = "stale"
        self.assertEqual(self.get().json()["items"], [])

    def test_os_devices(self):
        self.seed(domain="S-OS")
        self.assertEqual(self.get().json()["items"][0]["kind"], "devices")
        self.assertNotIn("PRIVATE", self.get(self.path + "/devices").text)
        self.get(self.path + "/devices/source.xlsx", 409)

    def test_s_domain_uses_its_own_interface_item(self):
        with patch.dict(self.policy, domains=["S"]):
            self.seed(interface_book(), domain="S")
            entry = self.get(self.path + "/interfaces").json()
            self.assertEqual(entry["item_name"], "系统故障处理服务")
            self.assertEqual(entry["item_status"], "warning")
        self.get(self.path + "/interfaces", 404)

    def test_m_domain_uses_bm_rules_and_preserves_domain(self):
        self.seed(domain="M")
        self.assertEqual(self.get(self.path + "/assets").json()["review_domain"], "M")
        self.get(self.path.replace("/M/", "/B/") + "/assets", 404)

    def test_container_is_a_separate_file(self):
        content = workbook({"k8s_service": [dict(cluster_name="c1", namespace_name="test", service_name="query")]})
        self.seed(k8s=content)
        self.assertEqual({item["kind"] for item in self.get().json()["items"]}, {"assets", "k8s"})
        self.assertEqual(self.get(self.path + "/k8s/source.xlsx").content, content)
        self.assertEqual(self.get(self.path + "/k8s").json()["items"][0]["fields"]["cluster_name"], "c1")

    def test_empty_container_never_appears(self):
        self.seed(k8s=workbook({"k8s_service": []}))
        self.assertEqual([item["kind"] for item in self.get().json()["items"]], ["assets"])
        self.get(self.path + "/k8s", 404)

    def test_origin_decision_and_evidence_must_still_match(self):
        self.seed()
        current = self.inherit(self.origin)
        path = f"{ROOT}/1/B/{current}/assets"
        with self.sessions.begin() as db:
            run = db.get(ReviewRun, current)
            original = run.merged_report_json
            report = json.loads(original)
            report["check_results"][0]["evidence_run_id"] = current
            run.merged_report_json = json.dumps(report)
        self.get(path, 404)
        with self.sessions.begin() as db:
            db.get(ReviewRun, current).merged_report_json = original
            source = db.get(ReviewRun, self.origin)
            report = json.loads(source.merged_report_json)
            report["check_results"][0]["pass"] = False
            source.merged_report_json = json.dumps(report)
        self.get(path + "/snapshot.xlsx", 404)
        self.assertEqual(self.get().json()["items"], [])

    def test_hidden_and_unreviewed_content_cannot_leave_in_original(self):
        for variant in ("extra", "hidden", "note", "formula", "link", "metadata"):
            with self.subTest(variant=variant):
                book = load_workbook(BytesIO(interface_book()))
                if variant == "extra":
                    book.create_sheet("附表").sheet_state = "hidden"
                elif variant == "hidden":
                    book.active.row_dimensions[2].hidden = True
                elif variant == "note":
                    book.active["B2"].comment = Comment("private", "author")
                elif variant == "formula":
                    book.active["I2"] = "=1+2"
                elif variant == "link":
                    book.active["B2"].hyperlink = "https://example.invalid/"
                else:
                    book.properties.creator = "private"
                data = BytesIO()
                book.save(data)
                book.close()
                content = data.getvalue()
                parsed = parse_workbook(content, "interfaces", "fixture.xlsx", new_review=True)
                with self.assertRaises(ValueError):
                    check_original(content, "interfaces", parsed["comparison"])

    def test_sensitive_values_and_spreadsheet_formulas_are_withheld(self):
        for value in ("=CMD()", "  +cmd", "token:abc", "登录口令：abc", "https://x.invalid/%3Fkey%3Dabc",
                      "user@example.invalid", "13812345678", "curl https://x.invalid", {"formula": "unsafe"}):
            self.assertIsNone(safe_value(value), value)
        self.assertEqual(safe_value("https://example.invalid/query"), "https://example.invalid/query")

    def test_all_downloads_are_scoped_and_session_is_never_a_fallback(self):
        self.seed()
        for suffix in ("", "/source.xlsx", "/snapshot.xlsx"):
            path = self.path + "/assets" + suffix
            self.assertEqual(self.client.get(path).status_code, 401)
            self.assertEqual(self.client.get(path, headers={"Authorization": "Bearer " + OTHER}).status_code, 401)
            with patch.dict(self.policy, domains=["S"]):
                self.get(path, 404)
        self.get("/api/integration/v1/systems", 401)
