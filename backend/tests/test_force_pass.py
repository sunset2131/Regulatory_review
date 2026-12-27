import json
import sys
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from db.models import Base, ReviewItem, ReviewRun, ReviewTask, System
from directory_fixture import add_linked_owner
from services.force_pass_service import ForcePassError, force_pass_system
from services.milestone_summary_service import build_milestone_facts, ensure_milestone_summary
from services.notification_service import send_review_run_notification
from services.review_store import FORCE_PASS_MESSAGE, get_review_run_detail, get_review_run_raw


class ForcePassServiceTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite:///:memory:")
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(self.engine, expire_on_commit=False)

    def tearDown(self):
        self.engine.dispose()

    def test_force_pass_creates_passed_run_and_keeps_item_results(self):
        with self.Session() as db:
            system_id, base_id = self._system_with_failed_run(db)
            result = force_pass_system(db, system_id, "S", base_id, username="reviewer")

            self.assertEqual(result["system"]["latest_status"], "passed")
            self.assertEqual(result["run"]["review_type"], "force_pass")
            self.assertEqual(result["run"]["status"], "passed")
            self.assertEqual(result["run"]["result_message"], FORCE_PASS_MESSAGE)
            self.assertTrue(result["report"]["force_pass"])
            self.assertEqual(result["report"]["force_pass_base_run_id"], base_id)

            system = db.get(System, system_id)
            self.assertEqual(system.latest_status, "passed")
            self.assertEqual(system.latest_run_id, result["run"]["id"])

            run = db.get(ReviewRun, result["run"]["id"])
            self.assertEqual(run.run_no, 2)
            items = db.execute(select(ReviewItem).where(ReviewItem.run_id == run.id)).scalars().all()
            self.assertEqual(len(items), 1)
            self.assertFalse(items[0].passed)
            self.assertEqual(items[0].score, 40)
            self.assertEqual(run.failed, 1)

    def test_report_fields_cannot_forge_or_overwrite_confirmation(self):
        with self.Session() as db:
            system_id, base_id = self._system_with_failed_run(db)
            base = db.get(ReviewRun, base_id)
            forged = {"username": "invented", "reason": "synthetic"}
            payload = json.loads(base.merged_report_json)
            payload.update(manual_confirmation=forged, force_pass=True, force_pass_base_run_id=1234)
            base.merged_report_json = base.raw_report_json = json.dumps(payload)
            db.commit()
            self.assertNotIn("manual_confirmation", get_review_run_detail(db, base.id)["report"])
            self.assertNotIn("manual_confirmation", get_review_run_raw(db, base.id)["raw_report"])
            self.assertNotIn("force_pass", get_review_run_detail(db, base.id)["report"])
            self.assertFalse(build_milestone_facts(base)["force_pass"])

            saved = force_pass_system(db, system_id, "S", base_id, username="actual", reason="核对原件")
            run = db.get(ReviewRun, saved["run"]["id"])
            self.assertNotIn("manual_confirmation", run.merged_report_json)
            self.assertNotIn("manual_confirmation", run.raw_report_json)
            run.merged_report_json = json.dumps({**json.loads(run.merged_report_json), "manual_confirmation": forged})
            base.review_type = "force_pass"  # 历史人工轮没有独立的确认记录。
            db.commit()
            for include_items in (True, False):
                self.assertNotIn("manual_confirmation", get_review_run_detail(db, base.id, include_items=include_items)["report"])
                detail = get_review_run_detail(db, run.id, include_items=include_items)
                self.assertEqual(detail["report"]["manual_confirmation"], {"username": "actual", "reason": "核对原件"})

    def test_confirmation_is_private_to_admin_detail_not_ai_mail_or_export(self):
        import main
        import pymupdf
        from openpyxl import load_workbook

        actor, note = "reviewer_private", "internal-decision-only"
        with self.Session() as db:
            system_id, base_id = self._system_with_failed_run(db)
            add_linked_owner(db, system_id, "ops@example.org")
            db.commit()
            result = force_pass_system(db, system_id, "S", base_id, username=actor, reason=note)
            run_id = result["run"]["id"]
            run = db.get(ReviewRun, run_id)
            facts = build_milestone_facts(run)
            self.assertTrue(facts["force_pass"])
            self.assertEqual(facts["force_pass_base_run_id"], base_id)
            self.assertEqual(get_review_run_detail(db, run_id)["report"]["manual_confirmation"]["reason"], note)
            visible = [run.raw_report_json, run.merged_report_json, run.summary_cache_json,
                       json.dumps(facts), json.dumps(build_milestone_facts(run, result["report"]))]

        with (patch.object(main, "SessionLocal", self.Session),
              patch("services.notification_service.NOTIFICATION_ENABLED", True),
              patch("services.notification_service.send_email", return_value={"status": "sent"}) as send):
            pdf = main._download_review_run_pdf(run_id).body
            workbook = load_workbook(BytesIO(main._download_review_run_xlsx(run_id).body))
            visible.extend(str(cell.value) for sheet in workbook for row in sheet for cell in row)
            workbook.close()
            with self.Session() as db:
                self.assertEqual(send_review_run_notification(db, run_id)["status"], "sent")
            mail = send.call_args.kwargs
            self.assertIn("人工确认", mail["subject"])
            visible.extend([mail["subject"], mail["html_body"]])
            for content in (pdf, mail["attachments"][0]["content_bytes"]):
                with pymupdf.open(stream=content, filetype="pdf") as document:
                    text = "".join(page.get_text() for page in document)
                    self.assertIn("人工确认通过", text)
                    visible.append(text)
        for value in (actor, note):
            self.assertNotIn(value, "".join(visible))

    def test_force_pass_rejected_when_already_passed(self):
        with self.Session() as db:
            system_id, base_id = self._system_with_failed_run(db, status="passed")
            with self.assertRaises(ForcePassError) as ctx:
                force_pass_system(db, system_id, "S", base_id, username="reviewer")
            self.assertEqual(ctx.exception.status_code, 400)

    def test_force_pass_requires_positive_integer_and_explicit_failure(self):
        with self.Session() as db:
            system_id, base_id = self._system_with_failed_run(db, status="unknown")
            for invalid in (None, 0, -1, True, 1.0, "1"):
                with self.subTest(invalid=invalid), self.assertRaises(ForcePassError) as caught:
                    force_pass_system(db, system_id, "S", invalid, username="reviewer")
                self.assertEqual(caught.exception.status_code, 400)
            with self.assertRaises(ForcePassError) as caught:
                force_pass_system(db, system_id, "S", base_id, username="reviewer")
            self.assertEqual(caught.exception.status_code, 400)
            self.assertEqual(db.query(ReviewRun).count(), 1)

    def test_force_pass_returns_canonical_os_category_for_legacy_report(self):
        with self.Session() as db:
            system_id, base_id = self._system_with_failed_run(db)
            base_run = db.get(ReviewRun, base_id)
            base_run.domain = "S"
            base_run.review_domain = "S-OS"
            db.commit()
            with self.assertRaises(ForcePassError) as caught:
                force_pass_system(db, system_id, "S", base_id, username="reviewer")
            self.assertEqual(caught.exception.status_code, 409)
            result = force_pass_system(db, system_id, "S-OS", base_id, username="reviewer")
            for payload in (result["system"], result["run"], result["report"]):
                self.assertEqual((payload["domain"], payload["review_domain"], payload["system_type"]), ("S", "S-OS", "OS纳管"))

    def test_force_pass_finds_legacy_rows_by_canonical_review_domain(self):
        for legacy, domain in (("BM", "B"), ("OS", "S-OS")):
            with self.subTest(domain=domain), self.Session() as db:
                system_id, base_id = self._system_with_failed_run(db, domain=legacy)
                result = force_pass_system(db, system_id, domain, base_id, username="reviewer")
                self.assertEqual(result["run"]["review_domain"], domain)

    def test_force_pass_rejected_when_review_task_active(self):
        with self.Session() as db:
            system_id, base_id = self._system_with_failed_run(db)
            db.add(ReviewTask(
                task_type="existing_full",
                status="queued",
                system_id=system_id,
                source_file_name="a.zip",
                source_file_path="review-tasks/a.zip",
                source_file_size=12,
            ))
            db.commit()
            with self.assertRaises(ForcePassError) as ctx:
                force_pass_system(db, system_id, "S", base_id, username="reviewer")
            self.assertEqual(ctx.exception.status_code, 409)

    def test_force_pass_notification_respects_disabled_flag(self):
        with self.Session() as db:
            system_id, base_id = self._system_with_failed_run(db)
            add_linked_owner(db, system_id, "ops@example.com")
            db.commit()
            result = force_pass_system(db, system_id, "S", base_id, username="reviewer")

        with patch("services.notification_service.NOTIFICATION_ENABLED", False), \
             patch("services.notification_service.build_review_pdf", return_value=b"%PDF"), \
             patch("services.notification_service.send_email") as send_email:
            send_email.return_value = {"status": "sent"}
            with self.Session() as db:
                summary = send_review_run_notification(db, result["run"]["id"])
            self.assertEqual(summary["reason"], "notification_disabled")
            send_email.assert_not_called()

    def test_notification_uses_current_system_alias_and_includes_milestone(self):
        with self.Session() as db:
            system_id, _ = self._system_with_failed_run(db)
            system = db.get(System, system_id)
            system.system_alias = "当前展示系统名"
            add_linked_owner(db, system_id, "ops@example.com")
            run = db.query(ReviewRun).filter_by(system_id=system_id).one()
            milestone = ensure_milestone_summary(db, run, notification_requested=True)
            milestone.status = "ready"
            milestone.summary_text = "当前材料：本轮材料。\n\n已通过项：无。\n\n未通过项：监控服务未通过。\n\n整改要求：补充监控联系人。"
            db.commit()
            run_id = run.id

        with patch("services.notification_service.NOTIFICATION_ENABLED", True), \
             patch("services.notification_service.build_review_pdf", return_value=b"%PDF") as build_pdf, \
             patch("services.notification_service.send_email") as send_email:
            send_email.return_value = {"status": "sent"}
            with self.Session() as db:
                result = send_review_run_notification(db, run_id)
            self.assertEqual(result["status"], "sent")
            kwargs = send_email.call_args.kwargs
            self.assertIn("当前展示系统名", kwargs["subject"])
            self.assertIn("当前展示系统名", kwargs["html_body"])
            self.assertIn("交维进度说明", kwargs["html_body"])
            self.assertIn("整改要求：补充监控联系人。", kwargs["html_body"])
            self.assertIn("当前展示系统名", build_pdf.call_args.args[1]["system_name"])
            self.assertEqual(build_pdf.call_args.kwargs["progress"]["status"], "ready")

    def test_notification_marks_unavailable_milestone_when_summary_generation_failed(self):
        with self.Session() as db:
            system_id, _ = self._system_with_failed_run(db)
            add_linked_owner(db, system_id, "ops@example.com")
            run = db.query(ReviewRun).filter_by(system_id=system_id).one()
            milestone = ensure_milestone_summary(db, run, notification_requested=True)
            milestone.status = "failed"
            milestone.error_code = "MILESTONE_AI_REQUEST_FAILED"
            db.commit()
            run_id = run.id

        with patch("services.notification_service.NOTIFICATION_ENABLED", True), \
             patch("services.notification_service.build_review_pdf", return_value=b"%PDF") as build_pdf, \
             patch("services.notification_service.send_email") as send_email:
            with self.Session() as db:
                send_review_run_notification(db, run_id)
            body = send_email.call_args.kwargs["html_body"]
            self.assertIn("进度说明生成失败", body)
            self.assertIn("监控服务", body)
            self.assertEqual(build_pdf.call_args.kwargs["progress"]["status"], "failed")

    def test_pdf_report_contains_milestone_paragraphs(self):
        import pymupdf
        from services.pdf_report import build_review_pdf

        progress_text = "当前材料：本轮材料。\n\n已通过项：系统架构已通过。\n\n未通过项：监控服务未通过。\n\n整改要求：补充监控联系人。"
        with self.Session() as db:
            system_id, _ = self._system_with_failed_run(db)
            run = db.query(ReviewRun).filter_by(system_id=system_id).one()
            report = json.loads(run.merged_report_json)

        pdf_bytes = build_review_pdf(run, report, progress={"status": "ready", "text": progress_text})
        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as document:
            extracted = "\n".join(page.get_text() for page in document)
        self.assertIn("交维进度说明", extracted)
        self.assertIn("整改要求：补充监控联系人。", extracted)

    def _system_with_failed_run(self, db, status="failed", domain="S") -> tuple[int, int]:
        system = System(
            system_key=f"force-pass_{domain}",
            system_name="强制通过系统",
            normalized_name="强制通过系统",
            domain=domain,
        )
        db.add(system)
        db.flush()
        report = {
            "system_name": system.system_name,
            "domain": system.domain,
            "summary": {"total": 1, "passed": 0, "failed": 1, "pass_rate": 0, "average_score": 40},
            "check_results": [{
                "item_name": "监控服务",
                "pass": False,
                "score": 40,
                "reason": "缺失字段",
                "missing_fields": ["监控联系人"],
            }],
            "coverage": {},
        }
        run = ReviewRun(
            system_id=system.id,
            notification_contacts_version=system.contacts_version,
            run_no=1,
            review_type="full",
            status=status,
            result_message="未通过" if status != "passed" else "通过",
            domain=system.domain,
            system_name=system.system_name,
            total=1,
            passed=0 if status != "passed" else 1,
            failed=1 if status != "passed" else 0,
            pass_rate=0,
            average_score=40,
            merged_report_json=json.dumps(report, ensure_ascii=False),
            raw_report_json=json.dumps(report, ensure_ascii=False),
        )
        db.add(run)
        db.flush()
        system.latest_run_id = run.id
        system.latest_status = status
        db.commit()
        return system.id, run.id
