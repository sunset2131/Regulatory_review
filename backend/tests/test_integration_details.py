"""Exercise the actual public router without any preliminary discovery calls."""
import hashlib
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from auth_router import AuthenticationMiddleware
from db.models import Base, ReviewItem, ReviewManualConfirmation, ReviewRun, ReviewTask, System, WorkbookExtraction
from integration_detail_router import router
from services import integration_queries, integration_reviews
from services.integration_privacy import bind_id
from services.system_service import normalize_system_name

BASE = "/api/integration/v1"
TOKEN = "detail-tests-" * 4
OTHER = "other-tests-" * 4


class DetailRoutes(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(self.engine, expire_on_commit=False)
        with self.sessions.begin() as db:
            for sid in (1, 2):
                name = "系统" + str(sid)
                db.add(System(id=sid, system_key=name, system_name=name, normalized_name=normalize_system_name(name),
                              system_alias="Alpha" if sid == 1 else "Beta", domain="B"))
            self.add_run(db, 1, "BM")
            self.add_run(db, 2, "M")
            self.add_run(db, 3, "B")
            self.add_run(db, 4, "B", 2)
            db.add(ReviewTask(task_type="existing_full", status="running", system_id=1, requested_review_domain="B",
                              source_file_name="internal.zip", source_file_path="secret", source_file_size=9))
            db.add(ReviewTask(task_type="existing_full", status="running", system_id=1, requested_review_domain="M",
                              source_file_name="internal.zip", source_file_path="secret", source_file_size=9))
            rows = [{"row_number": n, "values": ["host-" + str(n), "192.0.2.10", "不应输出"]} for n in range(1, 7)]
            book = [{"name": "物理主机清单", "headers": ["主机名称", "业务IP", "硬件维保联系人及电话"], "rows": rows}]
            db.add(WorkbookExtraction(system_id=1, review_run_id=3, source_run_id=3, status="ready",
                                      workbook_type="assets", sheets_json=json.dumps(book)))
        app = FastAPI()
        app.include_router(router, prefix="/api")
        app.add_middleware(AuthenticationMiddleware, session_factory=self.sessions)
        self.enterContext(patch.dict(os.environ, {
            "AUTH_REVIEW_READ_TOKENS": TOKEN + "," + OTHER, "AUTH_REVIEW_READ_SYSTEM_IDS": "1",
            "AUTH_REVIEW_READ_DOMAINS": "B", "AUTH_REVIEW_READ_CIDRS": "10.0.0.0/8",
            "AUTH_REVIEW_READ_DETAIL_ENABLED": "true",
            "AUTH_REVIEW_READ_DETAIL_TOKEN_SHA256": hashlib.sha256(TOKEN.encode()).hexdigest(),
        }))
        self.enterContext(patch.object(integration_queries, "SessionLocal", self.sessions))
        self.client = self.enterContext(TestClient(app, base_url="https://example.test", client=("10.1.2.3", 9000)))
        self.headers = {"Authorization": "Bearer " + TOKEN}

    def add_run(self, db, rid, domain, sid=1):
        fields = {"阈值": {"found": True, "value": 0}, "开关": {"value": False}, "节点": {"value": ["a", "b"]},
                  "系统负责人": {"value": "不应输出"}, "电话": {"value": "13912345678"}}
        data = {"fields": fields, "item_name": "监控服务", "pass": False, "review_status": "failed",
                "reason": "不应输出", "score": 45, "missing_fields": ["订阅"]}
        report = {"check_results": [data], "summary": {"warning_count": 0}}
        db.add(ReviewRun(id=rid, system_id=sid, domain=domain, run_no=rid, system_name="fixture",
                         status="failed", review_type="recheck" if rid == 3 else "full", result_message="failed",
                         average_score=45, total=2, passed=1, failed=1, raw_report_json=json.dumps(report),
                         merged_report_json=json.dumps(report)))
        db.flush()
        db.add(ReviewItem(id=rid * 10, run_id=rid, system_id=sid, item_name="监控服务", passed=False, score=45,
                          reason="负责人：不应输出", raw_item_json=json.dumps(data), fields_json=json.dumps(fields)))
        db.add(ReviewItem(id=rid * 10 + 1, run_id=rid, system_id=sid, item_name="资产配置管理", score=90, passed=True,
                          raw_item_json='{"scored_by":"program","workbook_validation":{"status":"passed","advisories_total":51,"advisories":[]}}'))

    def get(self, path="reviews", status=200, **params):
        r = self.client.get(BASE + "/" + path, headers=self.headers, params=params)
        self.assertEqual(r.status_code, status, r.text[:300])
        self.assertNotIn("不应输出", r.text)
        self.assertNotIn("13912345678", r.text)
        return r.json()

    def test_one_request_inline_fields_assets_and_denials(self):
        @event.listens_for(self.engine, "before_cursor_execute")
        def read_only(conn, cursor, stmt, *args):
            self.assertTrue(stmt.strip().upper().startswith("SELECT"), stmt[:80])
        for options in ({}, {"system_name": "系统1"}, {"system_name": "Al pha"}):
            result = self.get(**options)
            self.assertEqual(result["overview"]["active_tasks"], 1)
            group, = result["items"]
            self.assertEqual(group["run"]["review_run_id"], 3)
            check, assets = group["checks"]
            self.assertEqual(check["review_item_id"], 30)
            self.assertEqual([x["value"] for x in check["fields"]], [0, False, ["a", "b"]])
            self.assertTrue(check["withheld"])
            self.assertEqual(assets["workbook_refs"][0]["workbook_type"], "assets")
            self.assertTrue(assets["workbook_validation"]["truncated"])
            self.assertEqual(assets["detail_status"], "partial")
            self.assertEqual(group["workbooks"][0]["rows"][0]["fields"]["host_name"], "host-1")
        self.get(status=404, system_name="系统2")
        self.get(status=404, review_run_id=2)
        self.get(status=404, review_item_id=40)
        self.get(status=422, system_id=1, system_name="alpha")
        self.get(status=422, view="summary", item_name="监控服务")
        self.get(status=422, scope="history", review_run_id=1)
        self.get(status=422, system_nam="typo")
        self.assertEqual(self.get(review_item_id=10)["items"][0]["run"]["review_domain"], "B")
        self.assertEqual(len(self.get(report_view="raw")["items"][0]["checks"]), 1)
        self.assertEqual(len(self.get(priority="high")["items"][0]["checks"]), 1)
        self.assertNotIn("checks", self.get(view="summary")["items"][0])

    def test_manual_confirmation_remains_a_boolean_without_internal_audit_data(self):
        with self.sessions.begin() as db:
            run = db.get(ReviewRun, 3)
            run.review_type, run.status = "force_pass", "passed"
            run.merged_report_json = json.dumps({**json.loads(run.merged_report_json), "force_pass_base_run_id": 1})
            db.add(ReviewManualConfirmation(review_run_id=run.id, username="private_reviewer", reason="private-comment"))
        detail = self.get(review_run_id=3)
        report = detail["items"][0]["report"]
        self.assertIs(report["manual_confirmation"], True)
        self.assertEqual(report["force_pass_base_run_id"], 1)
        for data in (detail, self.get(report_view="raw"), self.get(view="summary"), self.get("progress", event_id="run:3")):
            self.assertNotIn("private_reviewer", str(data))
            self.assertNotIn("private-comment", str(data))

    def test_history_and_inner_paging_while_latest_changes(self):
        with patch.object(integration_reviews, "CHUNK_BYTES", 50):
            request = {"scope": "history", "limit": 1}
            first = self.get(**request)
            cursor = first["next_cursor"]
            self.assertTrue(cursor)
            self.get(status=409, cursor=cursor, limit=1)
            self.get(status=409, cursor=cursor + "x", **request)
            with self.sessions.begin() as db:
                self.add_run(db, 5, "B")
            seen = first["items"]
            while cursor:
                self.assertLess(len(seen), 20)
                result = self.get(cursor=cursor, **request)
                seen.extend(result["items"])
                cursor = result["next_cursor"]
            self.assertEqual([c["review_item_id"] for g in seen for c in g["checks"]], [30, 31, 10, 11])
            self.assertEqual([r["row_number"] for g in seen for b in g["workbooks"] for r in b["rows"]], list(range(1, 7)))

    def test_task_progress_follows_only_authorized_linked_scope(self):
        with self.sessions.begin() as db:
            db.get(ReviewRun, 3).target_item_names_json = '["监控服务","不应输出"]'
            for tid, domain, rid in ((3, "B", 3), (4, "M", 1), (5, "B", 2)):
                db.add(ReviewTask(id=tid, task_type="recheck", status="succeeded", system_id=1,
                                  requested_review_domain=domain, review_run_id=rid,
                                  completed_items=1, total_items=2, source_file_name="internal.zip",
                                  source_file_path="secret", source_file_size=9))
        for query in ({"task_id": 3}, {"event_id": "run:3"}):
            row = self.get("progress", **query)["items"][0]
            self.assertEqual((row["completed_items"], row["total_items"]), (2, 2))
            self.assertNotIn("target_item_names", row)
        for tid in (4, 5):
            self.get("progress", task_id=tid, status=404)
        with self.sessions.begin() as db:
            self.assertEqual(db.get(ReviewTask, 3).completed_items, 1)
            db.get(ReviewTask, 3).total_items = None
        self.assertIsNone(self.get("progress", task_id=3)["items"][0].get("total_items"))
        with self.sessions.begin() as db:
            db.get(ReviewRun, 3).target_item_names_json = '{"bad": "shape"}'
        self.assertEqual(self.get("progress", task_id=3)["items"][0]["completed_items"], 1)

    def test_progress_extractions_and_files(self):
        records = self.get("progress")["items"]
        self.assertTrue(all(x["review_domain"] == "B" for x in records))
        self.assertEqual(self.get("progress", task_id=1)["items"][0]["kind"], "task")
        self.assertEqual(self.get("progress", event_id="run:3")["items"][0]["review_run_id"], 3)
        self.get("progress", event_id="run:2", status=404)
        self.assertEqual(self.get("extractions", system_name="Alpha", q="host-1")["items"][0]["row_count"], 1)
        self.assertTrue(self.get("monitor-commands", category="host")["items"])
        self.get("assets/history", status=503)
        self.get("materials/" + bind_id("material", 2, "hidden"), status=404)
        self.get("topology/" + bind_id("image", 4, "hidden"), status=404)
        self.get("extractions", format="xlsx", status=422)
        response = self.client.get(BASE + "/extractions?format=xlsx&review_run_id=3", headers=self.headers)
        self.assertTrue(response.content.startswith(b"PK"))
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_overview_counts_each_system_once_and_cursor_rechecks_scope(self):
        with patch.dict(os.environ, {"AUTH_REVIEW_READ_SYSTEM_IDS": "*", "AUTH_REVIEW_READ_DOMAINS": "B,M"}):
            result = self.get(view="summary", limit=1)
            self.assertEqual(result["overview"]["sample_count"], 2)
            self.assertEqual(result["items"][0]["system"]["run_counts"], {"B": 2, "M": 1})
            cursor = result["next_cursor"]
            self.assertTrue(cursor)
            with self.sessions.begin() as db:
                self.add_run(db, 5, "B")
            self.assertEqual(self.get(view="summary", limit=1, cursor=cursor)["items"][0]["review_domain"], "M")
        self.get(status=409, view="summary", limit=1, cursor=cursor)

    def test_scope_precedes_name_conflict_and_filtering(self):
        with self.sessions.begin() as db:
            db.get(System, 2).system_alias = "Alpha"
        self.assertEqual(len(self.get(system_name="Alpha")["items"]), 1)
        with patch.dict(os.environ, {"AUTH_REVIEW_READ_SYSTEM_IDS": "*"}):
            self.assertEqual(self.get(status=409, system_name="Alpha")["detail"]["system_ids"], [1, 2])
        self.assertEqual(self.get("progress", q="不应输出")["items"], [])
        self.assertEqual(self.get("extractions", q="不应输出")["items"], [])

    def test_all_new_paths_require_only_selected_token_and_get(self):
        for path in ("reviews", "extractions", "monitor-commands", "progress", "assets/history",
                     "materials/example", "topology/example"):
            url = BASE + "/" + path
            self.assertEqual(self.client.get(url, headers={"Authorization": "Bearer " + OTHER}).status_code, 403)
            self.assertEqual(self.client.post(url, headers=self.headers).status_code, 403)
        for suffix in ("pdf", "xlsx"):
            self.get("report." + suffix, status=403)
