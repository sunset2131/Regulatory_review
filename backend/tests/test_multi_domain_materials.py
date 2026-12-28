import importlib
import json
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from db.models import Base, ReviewItem, ReviewManualConfirmation, ReviewMilestoneSummary, ReviewNotification, ReviewRun, ReviewTask, System, WorkbookExtraction
from services import force_pass_service
from services.authentication import Session
from services.domain_catalog import ReviewDomainError, category_fields
from services.force_pass_service import force_pass_system
from services.milestone_timeline_service import list_milestones
from services.monitor_command_service import generate_monitor_commands
from services.recheck_service import get_recheck_basis
from services.review_store import get_system_review_summary, get_system_runs, list_system_review_items, list_systems, save_full_review
from services.review_task_runner import TaskInput, _persist_result, run_review_task
from services.review_task_service import ReviewTaskError, claim_next_task, create_review_task, review_task_to_dict
from services.review_upload_service import ReviewUploadError, create_upload
from services.workbook_extraction_service import _merge_workbook_sheets, list_run_extractions, stage_run_extractions
import workbook_extraction_router
from directory_fixture import directory_selection
from review_report_fixture import scoped_report


class MultiDomainMaterialsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.engine = create_engine(f"sqlite:///{Path(self.temp.name).as_posix()}/multi.db", connect_args={"check_same_thread": False})
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(self.engine, expire_on_commit=False)

    def tearDown(self):
        self.engine.dispose()
        self.temp.cleanup()

    def persist(self, category, system_id=None, base_run_id=None, passed=False):
        request = None if system_id else {"contacts": directory_selection(self.Session)}
        with self.Session() as db:
            task = create_review_task(db, task_type="existing_full" if system_id else "new_full",
                                      request_payload=request,
                                      system_id=system_id, base_run_id=base_run_id,
                                      requested_review_domain=category, system_name=None if system_id else "统一系统",
                                      source_file_name="材料.zip", source_file_path="材料.zip", source_file_size=3)
            task.status = "running"
            db.commit()
            task_input = TaskInput(task.id, task.task_type, system_id, task.base_run_id, "材料.zip", 3, Path("材料.zip"),
                                   request or {}, requested_domain=task.requested_domain,
                                   previous_domain=task.previous_domain, requested_review_domain=task.requested_review_domain,
                                   previous_review_domain=task.previous_review_domain, requested_system_name=task.requested_system_name,
                                   material_domain_action=task.material_domain_action)
        report = {"system_name": "ZIP中不同的名称", **category_fields(category),
                  "summary": {"total": 1, "passed": int(passed), "failed": int(not passed), "average_score": 100 if passed else 50, "coverage_rate": 1},
                  "check_results": [{"item_name": "资产配置管理", "pass": passed, "score": 100 if passed else 50}]}
        sheets = [{"name": "物理主机清单", "headers": ["主机名", "VIP"], "rows": [{"row_number": 2, "values": [category, "10.0.0.1"]}]}]
        kind = "devices" if category == "S-OS" else "assets"
        result = _persist_result(self.Session, task_input, {"report": report, "extractions": {kind: {"status": "ready", "sheets": sheets}}})
        if not system_id:
            from db.models import SystemGrant
            with self.Session.begin() as db:
                db.add_all(SystemGrant(username=name, system_id=result[2]) for name in ("reviewer", "alice", "bob"))
        return result

    def test_four_domains_and_domain_local_update_preserve_identity_and_latest_results(self):
        first, _, system_id = self.persist("B")
        with self.Session() as db:
            db.get(System, system_id).system_alias = "修改后的名称"
            db.commit()
        for number, category in enumerate(("M", "S", "S-OS"), 2):
            self.assertEqual(self.persist(category, system_id, passed=True)[1], number)
        last, number, _ = self.persist("B", system_id, first, passed=True)
        self.assertEqual(number, 5)
        with self.Session() as db:
            system = db.get(System, system_id)
            self.assertEqual((system.system_name, system.system_alias, len(system.contacts)), ("统一系统", "修改后的名称", 1))
            resource = list_systems(db)["items"][0]
            self.assertEqual(resource["review_domains"], ["B", "M", "S", "S-OS"])
            self.assertEqual(resource["latest_runs_by_domain"]["B"], last)
            self.assertEqual(resource["overall_status"], "passed")
            self.assertEqual(get_system_runs(db, system_id, "B")["runs"][0]["domain_run_no"], 2)
            self.assertEqual([run["run_no"] for run in get_system_runs(db, system_id, "all")["runs"]], [5, 4, 3, 2, 1])
            self.assertEqual([run.domain_run_no for run in db.scalars(select(ReviewRun).order_by(ReviewRun.id))], [1, 1, 1, 1, 2])
            self.assertEqual(get_system_review_summary(db, system_id)["total"], 4)
            self.assertEqual(list_system_review_items(db, system_id)["total"], 4)
            self.assertEqual(list_system_review_items(db, system_id, status="failed")["total"], 0)
            expected = sorted(resource["latest_runs_by_domain"].values())
            self.assertEqual(list_system_review_items(db, system_id, status="failed")["run_ids"], expected)
            self.assertEqual(list_system_review_items(db, system_id, "B", offset=100)["run_ids"], [last])
            self.assertNotIn(first, expected)
            self.assertEqual(list_system_review_items(db, system_id, limit=1)["items"][0]["run_id"], last)
            self.assertEqual(get_recheck_basis(db, system_id, last, "B")["base_run_id"], last)
            task = db.scalar(select(ReviewTask).where(ReviewTask.review_run_id == last))
            self.assertEqual(review_task_to_dict(task, db.get(ReviewRun, last), system)["material_domain_action"], "update_domain")

    def test_overall_failure_and_progress_keep_each_domain(self):
        first, _, system_id = self.persist("B")
        second, _, _ = self.persist("S", system_id, passed=True)
        with self.Session() as db:
            resource = list_systems(db)["items"][0]
            self.assertEqual(resource["overall_status"], "failed")
            self.assertEqual(resource["domain_statuses"], {"B": "failed", "S": "passed"})
            summary = get_system_review_summary(db, system_id)
            self.assertEqual((summary["total"], summary["passed"], summary["failed"], summary["average_score"]), (2, 1, 1, 75))
            timeline = list_milestones(db, system_id=system_id, review_domain="all")
            self.assertEqual(set(timeline["current_by_domain"]), {"B", "S"})
            self.assertIn("【B】", timeline["summary_text"])
            self.assertEqual(timeline["current_by_domain"]["B"]["review_run_id"], first)
            self.assertEqual(timeline["current_by_domain"]["S"]["review_run_id"], second)
            forced = force_pass_system(db, system_id, "B", first, username="reviewer")
            self.assertEqual((forced["run"]["domain_run_no"], forced["run"]["run_no"]), (2, 3))
            self.assertEqual(forced["system"]["overall_status"], "passed")
            self.assertEqual(list_systems(db)["items"][0]["domain_statuses"], {"B": "passed", "S": "passed"})

    def test_updates_require_domain_latest_baseline_and_recheck_infers_domain(self):
        first, _, system_id = self.persist("B")
        self.persist("S", system_id, passed=True)
        with self.Session() as db:
            task = create_review_task(db, task_type="recheck", system_id=system_id, base_run_id=first,
                                      source_file_name="复审.zip", source_file_path="复审.zip", source_file_size=3)
            self.assertEqual(task.requested_review_domain, "B")
            task.status = "failed"
            db.commit()
        for service, error_class in ((create_review_task, ReviewTaskError), (create_upload, ReviewUploadError)):
            with self.Session() as db:
                kwargs = {"source_file_name": "材料.zip", "source_file_path": "材料.zip", "source_file_size": 3, "requested_review_domain": "B"} if service == create_review_task else {"file_name": "材料.zip", "file_size": 3, "contacts": [], "domain": "B"}
                with self.assertRaises(error_class) as raised:
                    service(db, task_type="existing_full", system_id=system_id, base_run_id=None, **kwargs)
                self.assertEqual(raised.exception.code, "REVIEW_BASE_RUN_REQUIRED")

    def test_merge_preserves_duplicate_headers_and_extends_existing_rows(self):
        merged = []
        _merge_workbook_sheets(merged, [{"name": "清单", "headers": ["名称", None, "名称"], "rows": [{"row_number": 2, "values": ["A", "B", "C"]}]}], "B", 1)
        _merge_workbook_sheets(merged, [{"name": "清单", "headers": ["名称", "名称", "新列"], "rows": [{"row_number": 2, "values": ["D", "E", "F"]}]}], "S", 2)
        self.assertEqual(merged[0]["headers"], ["名称", None, "名称", "新列"])
        self.assertEqual([row["values"] for row in merged[0]["rows"]], [["A", "B", "C", None], ["D", None, "E", "F"]])

    def test_all_extraction_routes_and_monitor_ids_use_latest_domains_without_reports(self):
        first, _, system_id = self.persist("B")
        self.persist("S", system_id, passed=True)
        last, _, _ = self.persist("B", system_id, first)
        with self.Session() as db:
            statements = []
            def capture(_connection, _cursor, statement, _parameters, _context, _many):
                statements.append(statement)
            event.listen(self.engine, "before_cursor_execute", capture)
            try:
                merged = list_run_extractions(db, system_id, review_domain="all")
            finally:
                event.remove(self.engine, "before_cursor_execute", capture)
            self.assertFalse(any("merged_report_json" in statement or "raw_report_json" in statement for statement in statements))
            rows = merged["workbooks"]["assets"]["sheets"][0]["rows"]
            self.assertEqual(len(rows), 2)
            self.assertEqual(rows[0]["source_run_id"], last)
            commands = generate_monitor_commands(merged)
            ids = [item["item_id"] for category in commands["categories"] for item in category["items"]]
            self.assertEqual(len(ids), len(set(ids)))
        app = FastAPI()
        app.include_router(workbook_extraction_router.router, prefix="/api")
        with patch.object(workbook_extraction_router, "SessionLocal", self.Session), TestClient(app) as client:
            base = f"/api/systems/{system_id}"
            for path in ("/extractions/metadata", "/extractions/assets-summary", "/extractions/rows?workbook_type=assets&sheet_name=物理主机清单", "/monitor-commands", "/extractions.xlsx", "/monitor-commands.xlsx"):
                response = client.get(base + path + ("&" if "?" in path else "?") + "review_domain=all")
                self.assertEqual(response.status_code, 200, response.text[:100] if response.status_code != 200 else "")
                if "xlsx" not in path:
                    self.assertEqual(response.json()["review_domain"], "all")

    def test_migration_keeps_assigned_domain_numbers_and_is_idempotent(self):
        first, _, system_id = self.persist("B")
        self.persist("S", system_id)
        last, _, _ = self.persist("B", system_id, first)
        with self.Session() as db:
            db.get(ReviewRun, last).domain_run_no = 7
            db.commit()
        initializer = importlib.import_module("db.init_db")
        with patch.object(initializer, "engine", self.engine):
            initializer._migrate_review_domains()
            initializer._migrate_review_domains()
        with self.Session() as db:
            self.assertEqual(db.get(ReviewRun, last).domain_run_no, 7)
            self.assertEqual(json.loads(db.get(System, system_id).latest_runs_by_domain_json)["B"], last)

    def test_http_summary_items_and_invalid_domain_contract(self):
        import main
        first, _, system_id = self.persist("B")
        self.persist("S", system_id, passed=True)
        with (patch.object(main, "SessionLocal", self.Session),
              patch.object(workbook_extraction_router, "SessionLocal", self.Session),
              patch("auth_router.auth.read_session", return_value=Session("fixture", False, username="reviewer"))):
            client = TestClient(main.app, base_url="https://testserver", cookies={"review_session": "fixture"},
                                headers={"Origin": "https://testserver"})
            base = f"/api/systems/{system_id}"
            try:
                summary = client.get(base + "/review-summary?review_domain=all")
                self.assertEqual(summary.status_code, 200)
                self.assertEqual(summary.json()["total"], 2)
                items = client.get(base + "/review-items?review_domain=B&status=failed&limit=1")
                self.assertEqual(items.status_code, 200)
                self.assertEqual(items.json()["items"][0]["run_id"], first)
                item = items.json()["items"][0]
                self.assertEqual(item["review_item_id"], item["id"])
                evidence = client.get(f"/api/review-runs/{first}/items/{item['review_item_id']}/evidence")
                self.assertEqual(evidence.status_code, 200)
                for suffix in ("/review-summary", "/review-items", "/milestones", "/extractions", "/extractions/metadata", "/monitor-commands"):
                    response = client.get(base + suffix + "?review_domain=bad")
                    self.assertEqual(response.status_code, 400, suffix)
                for invalid in ("bad", "", "all"):
                    params = {"review_domain": invalid, "base_run_id": first}
                    self.assertEqual(client.post(base + "/force-pass", params=params).status_code, 400)
                self.assertEqual(client.get(base + "/extractions", params={"run_id": first, "review_domain": "S"}).status_code, 404)
            finally:
                client.close()

    def _admin_client(self, username):
        import main
        client = TestClient(main.app, base_url="https://testserver", cookies={"review_session": username},
                            headers={"Origin": "https://testserver"})
        self.addCleanup(client.close)
        return client

    def _confirmation_state(self):
        with self.Session() as db:
            return (
                db.execute(select(System.id, System.latest_run_id, System.latest_runs_by_domain_json,
                                  System.review_summary_json).order_by(System.id)).all(),
                db.execute(select(ReviewRun.id, ReviewRun.status).order_by(ReviewRun.id)).all(),
                db.execute(select(ReviewMilestoneSummary.review_run_id, ReviewMilestoneSummary.notification_requested,
                                  ReviewMilestoneSummary.notification_dispatched).order_by(ReviewMilestoneSummary.id)).all(),
                db.query(ReviewNotification).count(), db.query(ReviewItem).count(), db.query(WorkbookExtraction).count(),
                db.query(ReviewManualConfirmation).count(),
            )

    def test_force_pass_http_requires_unambiguous_domain_and_base_id(self):
        import main
        first, _, system_id = self.persist("B")
        path = f"/api/systems/{system_id}/force-pass"
        query = main.app.openapi()["paths"]["/api/systems/{system_id}/force-pass"]["post"]["parameters"]
        self.assertEqual({p["name"] for p in query if p["in"] == "query" and p["required"]},
                         {"review_domain", "base_run_id"})
        body = main.app.openapi()["paths"]["/api/systems/{system_id}/force-pass"]["post"]["requestBody"]
        schema = body["content"]["application/json"]["schema"]
        self.assertFalse(body.get("required", False))
        self.assertEqual(schema["required"], ["reason"])
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["properties"]["reason"]["maxLength"], 500)
        client = self._admin_client("reviewer")
        state = self._confirmation_state()
        with patch.object(main, "run_heavy") as heavy:
            for session, expected in ((None, 401), (Session("limited", True, "reviewer"), 403)):
                with patch("auth_router.auth.read_session", return_value=session):
                    response = client.post(path, params={"review_domain": "B", "base_run_id": first})
                    self.assertEqual(response.status_code, expected)
            heavy.assert_not_called()
        with (patch.object(main, "SessionLocal", self.Session),
              patch("auth_router.auth.read_session", return_value=Session("fixture", False, "reviewer"))):
            for params in ({}, {"review_domain": "B"}, {"base_run_id": first},
                           {"review_domain": ["M", "B"], "base_run_id": first},
                           {"review_domain": "B", "base_run_id": [first + 1, first]}):
                with self.subTest(params=params):
                    response = client.post(path, params=params)
                    self.assertEqual(response.status_code, 400)
                    self.assertIn("刷新", response.text)
            for invalid in ("", "-1", "0", "1.0", "1e0", "xyz", "9" * 5000):
                with self.subTest(invalid=invalid):
                    response = client.post(path, params={"review_domain": "B", "base_run_id": invalid})
                    self.assertEqual(response.status_code, 400)
        self.assertEqual(self._confirmation_state(), state)

    def test_confirmation_rejects_invalid_or_spoofed_input_before_preparation(self):
        import main
        first, _, system_id = self.persist("B")
        path = f"/api/systems/{system_id}/force-pass"
        params = {"review_domain": "B", "base_run_id": first}
        client = self._admin_client("reviewer")
        state = self._confirmation_state()
        with (patch.object(main, "SessionLocal", self.Session),
              patch("auth_router.auth.read_session", return_value=Session("fixture", False, "reviewer")),
              patch.object(force_pass_service, "prepare_run_extractions") as prepare):
            for payload in ([], {}, {"reason": None}, {"reason": False}, {"reason": 1},
                            {"reason": "  \n\t"}, {"reason": "字" * 501}, {"reason": "abc\0"},
                            {"reason": "确认", "username": "admin"}, {"reason": "确认", "created_at": "today"}):
                with self.subTest(payload=payload):
                    response = client.post(path, params=params, json=payload)
                    self.assertEqual(response.status_code, 400, response.text)
            for content in (b"null", b" ", b"{", b'{"reason":"one","reason":"two"}', b'{"reason":"\\ud800"}'):
                response = client.post(path, params=params, content=content, headers={"Content-Type": "application/json"})
                self.assertEqual(response.status_code, 400)
            for extra in ({"username": "other"}, {"reason": "text"}):
                self.assertEqual(client.post(path, params={**params, **extra}).status_code, 400)
            self.assertEqual(client.post(path, params=params, content=b"x").status_code, 415)
            self.assertEqual(client.post(path, params=params, json={"reason": "x" * 9000}).status_code, 413)
            prepare.assert_not_called()
        self.assertEqual(self._confirmation_state(), state)

    def test_confirmation_uses_current_session_for_full_and_compact_detail(self):
        import main
        first, _, system_id = self.persist("B")
        second, _, _ = self.persist("S", system_id)
        client = self._admin_client("reviewer")
        path = f"/api/systems/{system_id}/force-pass"
        reason = "批" * 500
        with (patch.object(main, "SessionLocal", self.Session),
              patch("auth_router.auth.read_session", return_value=Session("private-digest", False, "reviewer"))):
            for domain, base_id, body, expected in (
                ("B", first, {"json": {"reason": "  " + reason + "\n"}}, reason),
                ("S", second, {}, None),
            ):
                response = client.post(path, params={"review_domain": domain, "base_run_id": base_id}, **body)
                self.assertEqual(response.status_code, 200, response.text)
                saved = response.json()
                run_id = saved["run"]["id"]
                self.assertTrue(saved["run"]["created_at"].endswith("Z"))
                self.assertEqual(saved["report"]["manual_confirmation"], {"username": "reviewer", "reason": expected})
                for suffix in ("", "?view=compact"):
                    detail = client.get(f"/api/review-runs/{run_id}" + suffix)
                    self.assertEqual(detail.status_code, 200, detail.text)
                    self.assertEqual(detail.json()["report"]["manual_confirmation"], {"username": "reviewer", "reason": expected})
                    self.assertEqual(detail.json()["run"]["created_at"], saved["run"]["created_at"])
                    self.assertNotIn("private-digest", detail.text)
                self.assertNotIn("manual_confirmation", client.get(f"/api/review-runs/{base_id}").json()["report"])
                self.assertNotIn("manual_confirmation", client.get(f"/api/review-runs/{run_id}/raw").text)
            for endpoint in ("/api/systems", f"/api/systems/{system_id}/runs", f"/api/systems/{system_id}/review-summary",
                             f"/api/systems/{system_id}/review-items"):
                response = client.get(endpoint)
                self.assertEqual(response.status_code, 200)
                self.assertNotIn("manual_confirmation", response.text)
                self.assertNotIn("reviewer", response.text)
                self.assertNotIn(reason, response.text)

    def test_force_pass_http_rejects_unseen_round_and_wrong_scope_without_side_effects(self):
        import main
        first, _, system_id = self.persist("B")
        self.persist("B", system_id, first)
        other_domain, _, _ = self.persist("S", system_id)
        with self.Session() as db:
            other_system = save_full_review(db, {"system_name": "另一个系统", "domain": "B",
                                                  "summary": {"total": 1, "failed": 1}, "check_results": []})
        path = f"/api/systems/{system_id}/force-pass"
        client = self._admin_client("reviewer")
        state = self._confirmation_state()
        with (patch.object(main, "SessionLocal", self.Session),
              patch("auth_router.auth.read_session", return_value=Session("fixture", False, "reviewer")),
              patch.object(force_pass_service, "prepare_run_extractions") as prepare):
            missing = client.post("/api/systems/9999/force-pass", params={"review_domain": "B", "base_run_id": first})
            self.assertEqual(missing.status_code, 404)
            for base_id in (first, other_domain, other_system["run"]["id"], 9999):
                with self.subTest(base_id=base_id):
                    response = client.post(path, params={"review_domain": "B", "base_run_id": base_id})
                    self.assertEqual(response.status_code, 409, response.text)
                    self.assertIn("刷新", response.text)
            prepare.assert_not_called()
        self.assertEqual(self._confirmation_state(), state)

    def test_force_pass_write_failure_rolls_back_items_extractions_and_notification_request(self):
        first, _, system_id = self.persist("B")
        state = self._confirmation_state()
        with (self.Session() as db,
              patch("services.review_store._refresh_system_domain_state", side_effect=RuntimeError("write failed")),
              self.assertRaisesRegex(RuntimeError, "write failed")):
            force_pass_system(db, system_id, "B", first, username="reviewer")
        self.assertEqual(self._confirmation_state(), state)

    def test_confirmation_insert_failure_rolls_back_without_logging_the_private_note(self):
        import main
        first, _, system_id = self.persist("B")
        state = self._confirmation_state()
        note = "internal-note-must-not-appear"

        @event.listens_for(self.engine, "before_cursor_execute")
        def fail_confirmation_write(conn, cursor, statement, parameters, context, many):
            if "INSERT INTO review_manual_confirmations" in statement:
                raise RuntimeError(note)

        with (patch.object(main, "SessionLocal", self.Session),
              patch("auth_router.auth.read_session", return_value=Session("fixture", False, "reviewer")),
              self.assertLogs(main.logger, level="ERROR") as log):
            response = self._admin_client("reviewer").post(
                f"/api/systems/{system_id}/force-pass", params={"review_domain": "B", "base_run_id": first},
                json={"reason": note},
            )
        self.assertEqual(response.status_code, 500)
        self.assertNotIn(note, response.text)
        self.assertNotIn(note, str(log.output))
        self.assertEqual(self._confirmation_state(), state)

    def test_two_admins_force_pass_same_domain_once_even_after_another_domain_advances(self):
        import main
        first, _, system_id = self.persist("B")
        other, _, _ = self.persist("S", system_id)
        path = f"/api/systems/{system_id}/force-pass"
        clients = [self._admin_client(name) for name in ("alice", "bob")]
        ready = threading.Barrier(2, timeout=5)
        begin_write = force_pass_service.begin_write

        def both_prepared(db):
            ready.wait()
            begin_write(db)

        def confirm(client):
            return client.post(path, params={"review_domain": "B", "base_run_id": first},
                               json={"reason": "已复核 " + client.cookies["review_session"]})

        with (patch.object(main, "SessionLocal", self.Session),
              patch("auth_router.auth.read_session", side_effect=lambda _, token: Session(token, False, token)),
              patch.object(force_pass_service, "begin_write", side_effect=both_prepared),
              ThreadPoolExecutor(max_workers=2) as heavy_pool,
              patch("services.request_runtime._heavy_pool", heavy_pool),
              patch("services.request_runtime._heavy_slots", threading.BoundedSemaphore(2)),
              ThreadPoolExecutor(max_workers=2) as workers):
            responses = list(workers.map(confirm, clients))
        self.assertCountEqual([r.status_code for r in responses], [200, 409])
        winner = next(i for i, r in enumerate(responses) if r.status_code == 200)
        actor = ("alice", "bob")[winner]
        confirmed = responses[winner].json()
        self.assertEqual(confirmed["report"]["manual_confirmation"], {"username": actor, "reason": "已复核 " + actor})
        self.assertEqual(confirmed["report"]["force_pass_base_run_id"], first)
        new_id = confirmed["run"]["id"]
        self.assertEqual(confirmed["system"]["latest_runs_by_domain"], {"B": new_id, "S": other})
        with (patch.object(main, "SessionLocal", self.Session),
              patch("auth_router.auth.read_session", return_value=Session("fixture", False, "alice"))):
            self.assertEqual(confirm(clients[0]).status_code, 409)
        with self.Session() as db:
            self.assertEqual(db.query(ReviewRun).count(), 3)
            decision = db.query(ReviewManualConfirmation).one()
            self.assertEqual((decision.review_run_id, decision.username, decision.reason), (new_id, actor, "已复核 " + actor))
            self.assertEqual(db.query(ReviewMilestoneSummary).count(), 3)
            summary = db.query(ReviewMilestoneSummary).filter_by(review_run_id=new_id).one()
            self.assertTrue(summary.notification_requested)
            self.assertFalse(summary.notification_dispatched)
            self.assertEqual(db.query(ReviewNotification).count(), 0)

    def test_source_domain_rows_filter_before_paging_and_search(self):
        first, _, system_id = self.persist("B")
        second, _, _ = self.persist("S", system_id)
        with self.Session() as db:
            for run_id, domain in ((first, "B"), (second, "S")):
                source = db.scalar(select(WorkbookExtraction).where(
                    WorkbookExtraction.review_run_id == run_id,
                    WorkbookExtraction.workbook_type == "assets",
                ))
                source.sheets_json = json.dumps([{
                    "name": "物理主机清单", "headers": ["主机名", "VIP"],
                    "rows": [{"row_number": number + 2, "values": [f"{domain}-{number:03d}", {"formula": "=MIXED_CASE"}, "outside-headers"]
                                                              if number == 1 else [f"{domain}-{number:03d}", "10.0.0.1"]}
                             for number in range(125)],
                }], ensure_ascii=False)
            db.commit()
        app = FastAPI()
        app.include_router(workbook_extraction_router.router, prefix="/api")
        with patch.object(workbook_extraction_router, "SessionLocal", self.Session), TestClient(app) as client:
            path = f"/api/systems/{system_id}/extractions/rows"
            params = {"workbook_type": "assets", "sheet_name": "物理主机清单", "review_domain": "all",
                      "source_review_domain": "S", "limit": 100}
            response = client.get(path, params=params)
            self.assertEqual(response.status_code, 200, response.text[:200])
            data = response.json()
            self.assertEqual((data["row_count"], data["total"], len(data["rows"])), (250, 125, 100))
            self.assertTrue(all(row["source_review_domain"] == "S" for row in data["rows"]))
            next_page = client.get(path, params={**params, "offset": 100}).json()
            self.assertEqual(len(next_page["rows"]), 25)
            self.assertEqual(next_page["rows"][0]["values"][0], "S-100")
            searched = client.get(path, params={**params, "q": "S-12"}).json()
            self.assertEqual((searched["total"], len(searched["rows"])), (5, 5))
            unfiltered = client.get(path, params={**params, "source_review_domain": "all"}).json()
            self.assertEqual(unfiltered["total"], 250)
            all_domains = {**params, "source_review_domain": "all", "limit": 2}
            domain_boundary = client.get(path, params={**all_domains, "offset": 124}).json()
            self.assertEqual([row["source_review_domain"] for row in domain_boundary["rows"]], ["B", "S"])
            formula = client.get(path, params={**all_domains, "q": "mixed_case", "offset": 1}).json()
            self.assertEqual((formula["row_count"], formula["total"], len(formula["rows"])), (250, 2, 1))
            self.assertEqual(formula["rows"][0]["values"], ["S-001", {"formula": "=MIXED_CASE"}])
            extra_cell = client.get(path, params={**all_domains, "q": "outside-headers"}).json()
            self.assertEqual(extra_cell["total"], 0)
            single = {**params, "run_id": first, "review_domain": "B"}
            self.assertEqual(client.get(path, params=single).json()["total"], 0)
            with self.assertRaises(ReviewDomainError):
                workbook_extraction_router._extraction_response(
                    system_id, None, "rows", "assets", "物理主机清单", 0, 100, "", "all", "bad"
                )

    def test_partial_extraction_failure_and_pending_summary_remain_visible(self):
        first, _, system_id = self.persist("B")
        second, _, _ = self.persist("S", system_id)
        with self.Session() as db:
            source = db.scalar(select(WorkbookExtraction).where(WorkbookExtraction.review_run_id == second, WorkbookExtraction.workbook_type == "assets"))
            source.status = "failed"
            source.error_code = "WORKBOOK_INVALID"
            source.error_message = "测试解析失败"
            db.commit()
            merged = list_run_extractions(db, system_id, review_domain="all")
            assets = merged["workbooks"]["assets"]
            self.assertEqual(assets["status"], "stale")
            self.assertEqual(assets["sources"][1]["error"]["code"], "WORKBOOK_INVALID")
            self.assertEqual(assets["summary"]["status"], "pending")
            self.assertEqual(assets["sheets"][0]["rows"][0]["source_extraction_status"], "ready")

    def test_domain_recheck_merges_only_domain_report_and_extractions(self):
        first, _, system_id = self.persist("B")
        second, _, _ = self.persist("S", system_id)
        with self.Session() as db:
            task = create_review_task(db, task_type="recheck", system_id=system_id, base_run_id=first,
                                      requested_review_domain="B", source_file_name="复审.zip", source_file_path="复审.zip", source_file_size=3)
            task.status = "running"
            db.commit()
            task_input = TaskInput(task.id, "recheck", system_id, first, "复审.zip", 3, Path("复审.zip"), {},
                                   requested_domain="B", previous_domain="B", requested_review_domain="B", previous_review_domain="B")
        report = {"system_name": "不同名称", **category_fields("B"), "summary": {"total": 1, "passed": 1, "failed": 0},
                  "check_results": [{"item_name": "资产配置管理", "pass": True, "score": 100}]}
        run_id, _, _ = _persist_result(self.Session, task_input, {"raw_report": report, "merged_report": report, "target_item_names": ["资产配置管理"], "extractions": {}})
        with self.Session() as db:
            current = list_run_extractions(db, system_id, run_id)
            self.assertEqual(current["workbooks"]["assets"]["source_run_id"], first)
            self.assertEqual(get_system_runs(db, system_id, "S")["runs"][0]["id"], second)
            self.assertEqual(get_system_review_summary(db, system_id)["status"], "failed")

    def test_background_execution_adds_domain_then_rechecks_original_domain(self):
        first, _, system_id = self.persist("B")
        uploads = Path(self.temp.name) / "uploads"
        uploads.mkdir()
        (uploads / "材料.zip").write_bytes(b"fixture")
        def pipeline(_content, **kwargs):
            category = kwargs["requested_domain"]
            return scoped_report({"system_name": "ZIP不同的名称", **category_fields(category),
                    "summary": {"total": 1, "passed": 1, "failed": 0},
                    "check_results": [{"item_name": "资产配置管理", "pass": True, "score": 100}]})
        for task_type, category, base in (("existing_full", "S", None), ("recheck", "B", first)):
            with self.Session() as db:
                task = create_review_task(db, task_type=task_type, system_id=system_id, base_run_id=base,
                                          requested_review_domain=category, source_file_name="材料.zip",
                                          source_file_path="材料.zip", source_file_size=7)
                task_id = task.id
            self.assertEqual(claim_next_task(self.Session), task_id)
            with patch("services.review_task_runner.UPLOAD_DIR", uploads), patch("services.review_task_runner._extract_workbooks", return_value={}):
                run_review_task(self.Session, task_id, pipeline_runner=pipeline)
            with self.Session() as db:
                task = db.get(ReviewTask, task_id)
                self.assertEqual(task.status, "succeeded", task.error_message)
                self.assertEqual(db.get(ReviewRun, task.review_run_id).review_domain, category)
        with self.Session() as db:
            self.assertEqual(get_system_review_summary(db, system_id)["status"], "passed")
            self.assertEqual(db.get(System, system_id).system_name, "统一系统")

    def test_full_startup_migrates_old_schema_and_backfills_overall_cache(self):
        first, _, system_id = self.persist("B")
        self.persist("S", system_id, passed=True)
        with self.engine.begin() as connection:
            connection.exec_driver_sql("DROP INDEX ix_review_runs_domain_run_no")
            connection.exec_driver_sql("ALTER TABLE review_runs DROP COLUMN domain_run_no")
            for column in ("review_domains_json", "latest_runs_by_domain_json", "review_summary_json"):
                connection.exec_driver_sql(f"ALTER TABLE systems DROP COLUMN {column}")
        initializer = importlib.import_module("db.init_db")
        with patch.object(initializer, "engine", self.engine), patch.object(initializer, "DATABASE_PATH", Path(self.temp.name) / "multi.db"):
            initializer.init_db()
            initializer.init_db()
        with self.Session() as db:
            system = list_systems(db)["items"][0]
            self.assertEqual(system["overall_status"], "failed")
            self.assertEqual(system["review_domains"], ["B", "S"])
            self.assertEqual(system["latest_runs_by_domain"]["B"], first)
            self.assertEqual(db.get(ReviewRun, first).domain_run_no, 1)


if __name__ == "__main__":
    unittest.main()
