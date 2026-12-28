import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from db.models import Base, ReviewRun, ReviewTask, System
from services.document_service_client import DocumentServiceError
from services.review_task_runner import run_review_task
from services.review_observability import TaskProgress, progress
from services.review_store import get_review_run_raw, run_to_dict
from services.review_task_manager import ReviewTaskManager
from services.review_task_service import (
    ReviewTaskError,
    claim_next_task,
    create_review_task,
    get_review_task,
    list_review_tasks,
    mark_task_failed,
    recover_interrupted_tasks,
)
import review_task_router as review_task_router_module
from directory_fixture import directory_selection
from review_report_fixture import scoped_report


class ReviewTaskTest(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        root = Path(self.temp_dir.name)
        self.upload_dir = root / "uploads"
        self.upload_dir.mkdir()
        self.engine = create_engine(
            f"sqlite:///{(root / 'review-tasks.db').as_posix()}",
            connect_args={"check_same_thread": False},
        )
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(self.engine, expire_on_commit=False)
        self.selection = directory_selection(self.Session)

    def tearDown(self):
        self.engine.dispose()
        self.temp_dir.cleanup()

    def test_worker_stage_metrics_follow_processing_outcome_once_per_task(self):
        for outcome in ("succeeded", "failed"):
            task_id = self._create_new_task(f"private-{outcome}.zip")
            with self.assertLogs("services.review_task_service", level="INFO") as queue_logs:
                self.assertEqual(claim_next_task(self.Session), task_id)
            self.assertRegex(queue_logs.output[0], rf"review_task_claimed task_id={task_id} queue_ms=\d+")
            location = self.upload_dir if outcome == "succeeded" else self.upload_dir / "absent"
            with self.assertLogs("services.review_observability", level="INFO") as stage_logs:
                with patch("services.review_task_runner.UPLOAD_DIR", location), TaskProgress(self.Session, task_id):
                    run_review_task(self.Session, task_id, pipeline_runner=self._passing_pipeline)
            entries = [line for line in stage_logs.output if "review_stage_timings" in line]
            self.assertEqual(len(entries), 1)
            self.assertIn(f"task_id={task_id} outcome={outcome}", entries[0])
            self.assertNotIn("private-", entries[0])
            stages = json.loads(entries[0].split("stages_ms=")[1])
            self.assertIn("initializing", stages)
            self.assertEqual("persisting" in stages, outcome == "succeeded")
            with self.Session() as db:
                self.assertEqual(db.get(ReviewTask, task_id).status, outcome)

    def _run_without_periodic_flush(self, task_id, pipeline):
        self.assertEqual(claim_next_task(self.Session), task_id)
        with patch("services.review_task_runner.UPLOAD_DIR", self.upload_dir), TaskProgress(self.Session, task_id) as tracker:
            with patch.object(tracker, "_flush"):
                run_review_task(self.Session, task_id, pipeline_runner=pipeline)

    @staticmethod
    def _ten_items(*_args, **_kwargs):
        progress("parsing", total_files=17, completed_files=16)
        progress("reviewing", total_items=10, completed_items=10)
        return scoped_report({
            "system_name": "进度验证系统", "domain": "B",
            "summary": {"total": 10, "passed": 8, "failed": 2, "pass_rate": 80},
            "check_results": [{"item_name": f"检查项{i}", "pass": i >= 2, "score": 95 if i >= 2 else 0}
                              for i in range(10)],
        })

    def test_terminal_counts_commit_with_result_and_repair_reads_only(self):
        tid = self._create_new_task("complete.zip")
        self._run_without_periodic_flush(tid, self._ten_items)
        with self.Session.begin() as db:
            task = db.get(ReviewTask, tid)
            self.assertEqual(task.status, "succeeded")
            self.assertEqual(db.get(ReviewRun, task.review_run_id).status, "failed")
            self.assertEqual((task.completed_items, task.total_items), (10, 10))
            self.assertEqual((task.completed_files, task.total_files), (16, 17))
            task.completed_items = 8  # Simulate an older throttled write.
        with self.Session.begin() as db:
            for item in (get_review_task(db, tid), list_review_tasks(db, active=False)["items"][0]):
                self.assertEqual((item["completed_items"], item["total_items"]), (10, 10))
            self.assertFalse(db.dirty)
        with self.Session() as db:
            self.assertEqual(db.get(ReviewTask, tid).completed_items, 8)

    def test_terminal_counts_malformed_summary_does_not_break_recent_tasks(self):
        tid = self._create_new_task("malformed.zip")
        self._run_without_periodic_flush(tid, self._ten_items)
        with self.Session.begin() as db:
            run = db.get(ReviewRun, db.get(ReviewTask, tid).review_run_id)
            for cache, report, expected in (
                ("[1]", "{}", 0), ('"bad"', "{}", 0), (None, "[1]", 0), (None, '{"summary": [1]}', 0),
                ('{"warning_count": "3"}', "{}", 3), (None, '{"summary":{"warning_count":2}}', 2),
                ('{"warning_count":true}', "{}", 0), ('{"warning_count":1e309}', "{}", 0),
                ('{"warning_count":-1}', "{}", 0),
            ):
                run.summary_cache_json, run.merged_report_json = cache, report
                for item in (get_review_task(db, tid), list_review_tasks(db, active=False)["items"][0]):
                    self.assertEqual(item["warning_count"], expected)
                    self.assertEqual(item["completed_items"], 10)
                self.assertEqual(run_to_dict(run)["warning_count"], expected)

    def test_terminal_counts_failed_task_keeps_only_observed_progress(self):
        def fail(*args, **kwargs):
            progress("reviewing", total_items=10, completed_items=3, total_files=5, completed_files=0)
            raise RuntimeError("stopped")

        tid = self._create_new_task("failed.zip")
        self._run_without_periodic_flush(tid, fail)
        with self.Session() as db:
            task = db.get(ReviewTask, tid)
            self.assertEqual(task.status, "failed")
            self.assertEqual((task.completed_items, task.total_items), (3, 10))
            self.assertEqual((task.completed_files, task.total_files), (0, 5))
            self.assertIsNone(task.review_run_id)

    def test_recheck_counts_only_returned_targets_and_handles_historical_rows(self):
        full = self._create_new_task("full.zip")
        self._run_without_periodic_flush(full, self._ten_items)
        with self.Session() as db:
            base = db.get(ReviewTask, full)
            tid = create_review_task(
                db, task_type="recheck", system_id=base.system_id, base_run_id=base.review_run_id,
                source_file_name="subset.zip", source_file_path=self._source_file("subset.zip"),
                material_preflight={"scope": "partial", "issues": [{"item_name": "检查项1"}]},
                source_file_size=3,
            ).id

        def subset(*args, **kwargs):
            self.assertEqual(set(kwargs["target_item_names"]), {"检查项0", "检查项1"})
            return {"domain": "B", "review_scope": "partial", "missing_target_items": ["检查项1"],
                    "check_results": [{"item_name": "检查项0", "score": 80, "pass": True}]}

        self._run_without_periodic_flush(tid, subset)
        with self.Session.begin() as db:
            task = db.get(ReviewTask, tid)
            self.assertEqual(task.status, "succeeded")
            self.assertEqual((task.completed_items, task.total_items), (1, 1))
            run = db.get(ReviewRun, task.review_run_id)
            for item in (get_review_task(db, tid), run_to_dict(run), get_review_run_raw(db, run.id)):
                self.assertEqual((item["completed_item_count"], item["expected_item_count"]), (1, 10))
            self.assertEqual(len(json.loads(run.target_item_names_json)), 2)
            for value in [run.raw_report_json, run.merged_report_json]:
                self.assertEqual(json.loads(value)["material_preflight"], get_review_task(db, tid)["material_preflight"])
            task.completed_items, task.total_items, run.summary_cache_json = 0, 1, "{}"
            self.assertEqual(get_review_task(db, tid)["completed_items"], 0)
            task.completed_items, task.total_items = None, None
            missing = get_review_task(db, tid)
            self.assertEqual((missing["completed_items"], missing["total_items"]), (None, None))
            self.assertEqual(missing["expected_item_count"], 10)
            task.completed_items, task.total_items = 0, 0
            self.assertEqual(get_review_task(db, tid)["total_items"], 0)
            task.completed_items, task.total_items = 1, 2
            self.assertEqual(get_review_task(db, tid)["completed_items"], 2)
            for raw in (None, "broken", "{}", "4", '[""]', '["A", 1]', '["A"," A "]', "[]",
                        json.dumps([str(i) for i in range(11)])):
                run.target_item_names_json = raw
                item = get_review_task(db, tid)
                self.assertEqual((item["completed_items"], item["total_items"]), (1, 2), raw)
                self.assertEqual(item["completed_item_count"], 1)
                run_to_dict(run)
                get_review_run_raw(db, run.id)
            run.target_item_names_json = '["A","B"]'
            for field, value in (("requested_review_domain", "M"), ("status", "failed"),
                                 ("status", "running"), ("task_type", "existing_full")):
                original = getattr(task, field)
                setattr(task, field, value)
                invalid = get_review_task(db, tid)
                self.assertEqual((invalid["completed_items"], invalid["expected_item_count"]), (1, 2), field)
                self.assertEqual(invalid["base_run_id"], base.review_run_id)
                for key in ("review_run_id", "run_no", "domain_run_no", "average_score", "review_status", "warning_count"):
                    self.assertIsNone(invalid[key], key)
                setattr(task, field, original)
            task.requested_review_domain = "BM"
            self.assertEqual(get_review_task(db, tid)["review_run_id"], run.id)
            task.requested_review_domain, task.requested_domain = None, None
            self.assertEqual(get_review_task(db, tid)["review_run_id"], run.id)
            run.system_id += 10
            self.assertIsNone(get_review_task(db, tid)["review_run_id"])

    def test_new_full_task_runs_and_commits_result_with_contacts(self):
        relative_path = self._source_file("new-full.zip")
        with self.Session() as db:
            task = create_review_task(
                db,
                task_type="new_full",
                system_id=None,
                base_run_id=None,
                source_file_name="新系统.zip",
                source_file_path=relative_path,
                source_file_size=3,
                request_payload={"contacts": self.selection},
            )
            task_id = task.id

        self.assertEqual(claim_next_task(self.Session), task_id)
        with patch("services.review_task_runner.UPLOAD_DIR", self.upload_dir):
            run_review_task(self.Session, task_id, pipeline_runner=self._passing_pipeline)

        with self.Session() as db:
            task = db.get(ReviewTask, task_id)
            self.assertEqual(task.status, "succeeded")
            self.assertIsNotNone(task.system_id)
            self.assertIsNotNone(task.review_run_id)
            self.assertIsNone(task.request_payload_json)
            run = db.get(ReviewRun, task.review_run_id)
            self.assertEqual(run.review_type, "full")
            self.assertEqual(run.system_id, task.system_id)
            self.assertEqual(len(run.system.contacts), 1)
            self.assertEqual(run.system.contacts[0].email, "owner@example.com")

    def test_stale_selection_preserves_results_without_redirecting_mail(self):
        from db.models import AddressBookContact
        from services.contact_service import replace_system_contacts
        from services.notification_service import send_review_run_notification
        from services.review_task_service import get_review_task

        task_id = self._create_new_task("stale.zip")
        self.assertEqual(claim_next_task(self.Session), task_id)
        with self.Session.begin() as db:
            person = db.get(AddressBookContact, self.selection[0]["address_book_contact_id"])
            person.version = "f" * 32
            person.email = "changed@example.com"
        with patch("services.review_task_runner.UPLOAD_DIR", self.upload_dir):
            run_review_task(self.Session, task_id, pipeline_runner=self._passing_pipeline)
        with self.Session() as db:
            task = get_review_task(db, task_id)
            self.assertEqual(task["status"], "succeeded")
            self.assertIn("负责人", task["contact_notice"])
            run = db.get(ReviewRun, task["review_run_id"])
            self.assertEqual(run.system.contacts, [])
            self.assertIsNone(run.notification_contacts_version)
            self.assertNotIn("example.com", json.dumps(task))
        current = directory_selection(self.Session, "changed@example.com")
        with self.Session() as db:
            replace_system_contacts(db, task["system_id"], current, version=0)
        with self.Session() as db, patch("services.notification_service.NOTIFICATION_ENABLED", True), \
             patch("services.notification_service.send_email") as send_email:
            self.assertEqual(send_review_run_notification(db, task["review_run_id"])["reason"], "contacts_changed")
            send_email.assert_not_called()

    def test_pre_migration_queued_task_does_not_import_text_as_an_owner(self):
        task_id = self._create_new_task("old.zip")
        with self.Session.begin() as db:
            db.get(ReviewTask, task_id).request_payload_json = json.dumps(
                {"contacts": [{"email": "unverified@example.test", "enabled": True}]}
            )
        self.assertEqual(claim_next_task(self.Session), task_id)
        with patch("services.review_task_runner.UPLOAD_DIR", self.upload_dir):
            run_review_task(self.Session, task_id, pipeline_runner=self._passing_pipeline)
        with self.Session() as db:
            task = db.get(ReviewTask, task_id)
            self.assertEqual(task.status, "succeeded")
            self.assertTrue(task.contact_notice)
            self.assertEqual(db.get(System, task.system_id).contacts, [])
            self.assertIsNone(db.get(ReviewRun, task.review_run_id).notification_contacts_version)

    def test_legacy_task_rejects_explicit_empty_category(self):
        with self.Session() as db:
            with self.assertRaises(ReviewTaskError) as raised:
                create_review_task(db, task_type="new_full", system_id=None, base_run_id=None,
                                   source_file_name="test.zip", source_file_path="test.zip",
                                   source_file_size=3, requested_domain="")
            self.assertEqual(raised.exception.code, "REVIEW_DOMAIN_INVALID")

    def test_unknown_name_new_uploads_create_separate_systems(self):
        first_id = self._create_new_task("first-unknown.zip")
        second_id = self._create_new_task("second-unknown.zip")

        unknown_pipeline = lambda *_args, **_kwargs: scoped_report({
            "system_name": "未知系统",
            "domain": "未知",
            "summary": {"total": 1, "passed": 0, "failed": 1, "pass_rate": 0},
            "check_results": [{"item_name": "材料完整性", "pass": False, "score": 0}],
        })
        with patch("services.review_task_runner.UPLOAD_DIR", self.upload_dir):
            self.assertEqual(claim_next_task(self.Session), first_id)
            run_review_task(self.Session, first_id, pipeline_runner=unknown_pipeline)
            self.assertEqual(claim_next_task(self.Session), second_id)
            run_review_task(self.Session, second_id, pipeline_runner=unknown_pipeline)

        with self.Session() as db:
            systems = db.query(System).order_by(System.id).all()
            self.assertEqual(len(systems), 2)
            self.assertNotEqual(systems[0].id, systems[1].id)
            self.assertNotEqual(systems[0].system_key, systems[1].system_key)
            self.assertTrue(systems[0].system_name.startswith("未知系统（first-unknown）-"))
            self.assertTrue(systems[1].system_name.startswith("未知系统（second-unknown）-"))
            self.assertEqual(systems[0].runs[0].run_no, 1)
            self.assertEqual(systems[1].runs[0].run_no, 1)

    def test_unknown_name_recheck_stays_on_original_system(self):
        initial_id = self._create_new_task("unknown-initial.zip")
        unknown_pipeline = lambda *_args, **_kwargs: scoped_report({
            "system_name": "未知系统",
            "domain": "未知",
            "summary": {"total": 1, "passed": 0, "failed": 1, "pass_rate": 0},
            "check_results": [{"item_name": "材料完整性", "pass": False, "score": 0}],
        })
        with patch("services.review_task_runner.UPLOAD_DIR", self.upload_dir):
            self.assertEqual(claim_next_task(self.Session), initial_id)
            run_review_task(self.Session, initial_id, pipeline_runner=unknown_pipeline)

        with self.Session() as db:
            system = db.query(System).one()
            base_run_id = system.latest_run_id
            recheck_path = self._source_file("unknown-recheck.zip")
            recheck = create_review_task(
                db,
                task_type="recheck",
                system_id=system.id,
                base_run_id=base_run_id,
                source_file_name="unknown-recheck.zip",
                source_file_path=recheck_path,
                source_file_size=3,
            )
            recheck_id = recheck.id

        def passing_recheck(*_args, **_kwargs):
            return {
                "system_name": "未知系统",
                "domain": "未知",
                "summary": {"total": 1, "passed": 1, "failed": 0, "pass_rate": 100},
                "check_results": [{"item_name": "材料完整性", "pass": True, "score": 100}],
            }

        with patch("services.review_task_runner.UPLOAD_DIR", self.upload_dir):
            self.assertEqual(claim_next_task(self.Session), recheck_id)
            run_review_task(self.Session, recheck_id, pipeline_runner=passing_recheck)

        with self.Session() as db:
            systems = db.query(System).all()
            self.assertEqual(len(systems), 1)
            self.assertEqual(systems[0].id, system.id)
            self.assertEqual(systems[0].runs[-1].review_type, "recheck")
            self.assertEqual(systems[0].runs[-1].run_no, 2)
            self.assertTrue(systems[0].system_name.startswith("未知系统（unknown-initial）-"))

    def test_claim_is_fifo_and_never_claims_while_one_is_running(self):
        first_id = self._create_new_task("first.zip")
        second_id = self._create_new_task("second.zip")

        self.assertEqual(claim_next_task(self.Session), first_id)
        self.assertIsNone(claim_next_task(self.Session))
        mark_task_failed(self.Session, first_id, "REVIEW_PIPELINE_FAILED", "失败")
        self.assertEqual(claim_next_task(self.Session), second_id)

    def test_existing_system_change_during_processing_preserves_review_with_mail_on_hold(self):
        from services.contact_service import replace_system_contacts

        system_id = self._system_with_run(status="failed")
        relative_path = self._source_file("review.zip")
        with self.Session() as db:
            replace_system_contacts(db, system_id, self.selection, version=0)
            task = create_review_task(
                db, task_type="existing_full", system_id=system_id, base_run_id=None,
                source_file_name="review.zip", source_file_path=relative_path, source_file_size=3,
            )
            task_id = task.id
            self.assertEqual(task.contacts_version, 1)
        self.assertEqual(claim_next_task(self.Session), task_id)
        changed = directory_selection(self.Session, "other@example.com")
        with self.Session() as db:
            replace_system_contacts(db, system_id, changed, version=1)
        with patch("services.review_task_runner.UPLOAD_DIR", self.upload_dir):
            run_review_task(self.Session, task_id, pipeline_runner=self._passing_pipeline)
        with self.Session() as db:
            task = db.get(ReviewTask, task_id)
            self.assertEqual(task.status, "succeeded")
            self.assertIn("负责人", task.contact_notice)
            run = db.get(ReviewRun, task.review_run_id)
            self.assertEqual(run.run_no, 2)
            self.assertIsNone(run.notification_contacts_version)
            self.assertEqual([row.email for row in run.system.contacts], ["other@example.com"])

    def test_same_system_rejects_a_second_active_task(self):
        system_id = self._system_with_run(status="failed")
        relative_path = self._source_file("existing.zip")
        with self.Session() as db:
            create_review_task(
                db,
                task_type="existing_full",
                system_id=system_id,
                base_run_id=None,
                source_file_name="existing.zip",
                source_file_path=relative_path,
                source_file_size=3,
            )
        with self.Session() as db:
            with self.assertRaises(ReviewTaskError) as raised:
                create_review_task(
                    db,
                    task_type="existing_full",
                    system_id=system_id,
                    base_run_id=None,
                    source_file_name="duplicate.zip",
                    source_file_path=relative_path,
                    source_file_size=3,
                )
        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(raised.exception.code, "REVIEW_TASK_ALREADY_ACTIVE")

    def test_recovery_fails_queued_and_running_tasks(self):
        first_id = self._create_new_task("running.zip")
        second_id = self._create_new_task("queued.zip")
        self.assertEqual(claim_next_task(self.Session), first_id)

        self.assertEqual(recover_interrupted_tasks(self.Session), 2)
        with self.Session() as db:
            for task_id in (first_id, second_id):
                task = db.get(ReviewTask, task_id)
                self.assertEqual(task.status, "failed")
                self.assertEqual(task.error_code, "REVIEW_TASK_INTERRUPTED")
                self.assertIsNotNone(task.finished_at)

    def test_stale_recheck_fails_without_creating_a_run(self):
        system_id = self._system_with_run(status="failed")
        with self.Session() as db:
            system = db.get(System, system_id)
            base_run_id = system.latest_run_id
            relative_path = self._source_file("recheck.zip")
            task = create_review_task(
                db,
                task_type="recheck",
                system_id=system_id,
                base_run_id=base_run_id,
                source_file_name="recheck.zip",
                source_file_path=relative_path,
                source_file_size=3,
            )
            task_id = task.id

        self.assertEqual(claim_next_task(self.Session), task_id)
        with self.Session() as db:
            system = db.get(System, system_id)
            newer = self._new_run(system, run_no=2, status="failed")
            db.add(newer)
            db.flush()
            system.latest_run_id = newer.id
            db.commit()

        pipeline_called = False

        def pipeline(*_args, **_kwargs):
            nonlocal pipeline_called
            pipeline_called = True
            return self._passing_pipeline()

        with patch("services.review_task_runner.UPLOAD_DIR", self.upload_dir):
            run_review_task(self.Session, task_id, pipeline_runner=pipeline)

        with self.Session() as db:
            task = db.get(ReviewTask, task_id)
            self.assertEqual(task.status, "failed")
            self.assertEqual(task.error_code, "RECHECK_BASE_RUN_STALE")
            self.assertIsNone(task.review_run_id)
            self.assertEqual(db.query(ReviewRun).filter_by(system_id=system_id).count(), 2)
        self.assertFalse(pipeline_called)

    def test_parse_service_failure_keeps_safe_error_for_initial_and_recheck_tasks(self):
        system_id = self._system_with_run(status="failed")
        with self.Session() as db:
            system = db.get(System, system_id)
            baseline = system.latest_run_id
        for task_type in ("new_full", "recheck"):
            with self.subTest(task_type=task_type):
                source = self._source_file(f"{task_type}-service-error.zip")
                with self.Session() as db:
                    task = create_review_task(
                        db, task_type=task_type, system_id=system_id if task_type == "recheck" else None,
                        base_run_id=baseline if task_type == "recheck" else None, source_file_name=source,
                        source_file_path=source, source_file_size=3,
                        request_payload={"contacts": self.selection} if task_type == "new_full" else None,
                    )
                    task_id = task.id
                self.assertEqual(claim_next_task(self.Session), task_id)

                def failed_service(*_args, **kwargs):
                    self.assertEqual("target_item_names" in kwargs, task_type == "recheck")
                    raise DocumentServiceError("DOCUMENT_SERVICE_RESPONSE_INVALID", 200, "a" * 32)

                with patch("services.review_task_runner.UPLOAD_DIR", self.upload_dir):
                    run_review_task(self.Session, task_id, pipeline_runner=failed_service)

                with self.Session() as db:
                    failed = db.get(ReviewTask, task_id)
                    self.assertEqual(failed.status, "failed")
                    self.assertEqual(failed.error_code, "DOCUMENT_SERVICE_RESPONSE_INVALID")
                    self.assertIn("a" * 32, failed.error_message)
                    self.assertIsNone(failed.review_run_id)
                    self.assertEqual(db.query(ReviewRun).count(), 1)

    def test_submission_route_returns_202_and_safe_task_resource(self):
        class Manager:
            accepting = True

            def __init__(self):
                self.wake_count = 0

            def wake(self):
                self.wake_count += 1

        manager = Manager()
        app = FastAPI()
        app.state.review_task_manager = manager
        app.include_router(review_task_router_module.router, prefix="/api")

        with (
            patch.object(review_task_router_module, "SessionLocal", self.Session),
            patch.object(review_task_router_module, "UPLOAD_DIR", self.upload_dir),
            TestClient(app) as client,
        ):
            response = client.post(
                "/api/review/full",
                files={"file": ("materials.zip", b"zip", "application/zip")},
                data={"contacts_json": json.dumps(self.selection)},
            )
            self.assertEqual(response.status_code, 202)
            self.assertEqual(response.headers["location"], "/api/review-tasks/1")
            task = response.json()["task"]
            self.assertEqual(task["status"], "queued")
            self.assertEqual(task["task_type"], "new_full")
            self.assertNotIn("source_file_path", task)
            self.assertNotIn("request_payload_json", task)
            self.assertEqual(manager.wake_count, 1)

            active = client.get("/api/review-tasks", params={"active": "true"})
            self.assertEqual(active.status_code, 200)
            self.assertEqual([item["id"] for item in active.json()["items"]], [1])

    def test_blocked_worker_does_not_prevent_reading_existing_reports(self):
        system_id = self._system_with_run(status="failed")
        relative_path = self._source_file("background.zip")
        with self.Session() as db:
            task = create_review_task(
                db,
                task_type="existing_full",
                system_id=system_id,
                base_run_id=None,
                source_file_name="background.zip",
                source_file_path=relative_path,
                source_file_size=3,
            )
            task_id = task.id

        started = threading.Event()
        release = threading.Event()
        finished = threading.Event()

        def blocking_pipeline(*_args, **_kwargs):
            started.set()
            self.assertTrue(release.wait(timeout=5))
            return self._passing_pipeline()

        def runner(session_factory, current_task_id, notification_scheduler=None):
            with patch("services.review_task_runner.UPLOAD_DIR", self.upload_dir):
                run_review_task(
                    session_factory,
                    current_task_id,
                    notification_scheduler=notification_scheduler,
                    pipeline_runner=blocking_pipeline,
                )
            finished.set()

        manager = ReviewTaskManager(self.Session, task_runner=runner)
        manager.start()
        try:
            manager.wake()
            self.assertTrue(started.wait(timeout=5))
            with self.Session() as db:
                system = db.get(System, system_id)
                existing_run = db.get(ReviewRun, system.latest_run_id)
                self.assertEqual(existing_run.run_no, 1)
                self.assertEqual(existing_run.status, "failed")
            release.set()
            self.assertTrue(finished.wait(timeout=5))
        finally:
            release.set()
            manager.stop(wait=True)

        with self.Session() as db:
            task = db.get(ReviewTask, task_id)
            self.assertEqual(task.status, "succeeded")
            self.assertNotEqual(task.review_run_id, task.base_run_id)

    def _create_new_task(self, filename: str) -> int:
        relative_path = self._source_file(filename)
        with self.Session() as db:
            task = create_review_task(
                db,
                task_type="new_full",
                system_id=None,
                base_run_id=None,
                source_file_name=filename,
                source_file_path=relative_path,
                source_file_size=3,
                request_payload={"contacts": self.selection},
            )
            return task.id

    def _source_file(self, filename: str) -> str:
        directory = self.upload_dir / "review-tasks"
        directory.mkdir(exist_ok=True)
        path = directory / filename
        path.write_bytes(b"zip")
        return path.relative_to(self.upload_dir).as_posix()

    def _system_with_run(self, status: str) -> int:
        with self.Session() as db:
            system = System(
                system_key="task-system_S",
                system_name="任务系统",
                normalized_name="任务系统",
                domain="S",
            )
            db.add(system)
            db.flush()
            run = self._new_run(system, run_no=1, status=status)
            db.add(run)
            db.flush()
            system.latest_run_id = run.id
            system.latest_status = status
            db.commit()
            return system.id

    @staticmethod
    def _new_run(system: System, run_no: int, status: str) -> ReviewRun:
        report = {
            "system_name": system.system_name,
            "domain": system.domain,
            "summary": {"total": 1, "passed": 0, "failed": 1},
            "check_results": [{"item_name": "监控服务", "pass": False, "score": 0}],
            "coverage": {},
        }
        return ReviewRun(
            system_id=system.id,
            run_no=run_no,
            review_type="full",
            status=status,
            result_message="未通过",
            domain=system.domain,
            system_name=system.system_name,
            total=1,
            passed=0,
            failed=1,
            pass_rate=0,
            merged_report_json=json.dumps(report, ensure_ascii=False),
            raw_report_json=json.dumps(report, ensure_ascii=False),
        )

    @staticmethod
    def _passing_pipeline(*_args, **_kwargs) -> dict:
        return scoped_report({
            "system_name": "新任务系统",
            "domain": "S",
            "summary": {
                "total": 1,
                "passed": 1,
                "failed": 0,
                "pass_rate": 100,
                "average_score": 100,
            },
            "check_results": [{"item_name": "监控服务", "pass": True, "score": 100}],
            "coverage": {},
        })


if __name__ == "__main__":
    unittest.main()
