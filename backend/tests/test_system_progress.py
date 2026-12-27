"""The system table is independent of the event window and of cached identities."""
from datetime import datetime, timedelta
from pathlib import Path
import sys
import unittest

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from db.models import Base, ReviewRun, ReviewTask, System
from services.milestone_timeline_service import list_milestones
from services.review_store import get_system_runs, list_systems


class SystemProgressTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://")
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        self.db = sessionmaker(self.engine)()
        self.addCleanup(self.db.close)
        self.now = datetime(2026, 12, 20)

    def system(self, name):
        item = System(system_name=name, system_key=name, normalized_name=name, domain="B")
        self.db.add(item)
        self.db.flush()
        return item.id

    def run_row(self, system_id, number, domain, *, status="passed", failed=0, manual=False):
        row = ReviewRun(
            system_id=system_id, run_no=number, domain_run_no=number, review_type="force_pass" if manual else "full",
            domain=domain, system_name="系统", status=status, result_message="不应出现在总表",
            total=5, failed=failed, passed=5 - failed, average_score=0 if failed else 100,
            merged_report_json='{"private":"report secret"}', raw_report_json="{}",
            created_at=self.now + timedelta(minutes=number),
        )
        self.db.add(row)
        return row

    def task(self, system_id, domain, status="failed"):
        row = ReviewTask(
            system_id=system_id, requested_domain=domain, requested_system_name="测试系统",
            task_type="existing_full" if system_id else "new_full", status=status,
            material_domain_action="add_domain", source_file_name="hidden.zip", source_file_size=8,
            source_file_path="hidden.zip", request_payload_json='{"private":"task secret"}',
            error_message="不应出现在总表",
        )
        self.db.add(row)
        return row

    def test_two_domains_three_rounds_and_failed_add_do_not_confuse_processing_and_review(self):
        first = self.system("测试系统")
        self.run_row(first, 1, "BM", status="failed", failed=5)
        manual = self.run_row(first, 2, "B", failed=3, manual=True)
        rejected = self.run_row(first, 3, "OS", status="failed", failed=2)
        self.db.flush()
        previous = self.task(first, "BM", "succeeded")
        previous.review_run_id = manual.id
        previous.created_at = self.now
        failed = self.task(first, "M")
        failed.created_at = self.now + timedelta(hours=1)
        running = self.task(first, "OS", "running")
        self.task(None, "S")  # same name is not an identity
        self.db.commit()
        [resource] = list_systems(self.db)["items"]
        self.assertEqual(resource["review_domains"], ["B", "S-OS"])
        self.assertEqual(resource["latest_runs_by_domain"], {"B": manual.id, "S-OS": rejected.id})
        self.assertEqual(resource["run_count"], 3)
        self.assertEqual(resource["latest_tasks_by_domain"]["B"]["id"], previous.id)
        b = resource["domain_summaries"]["B"]
        self.assertEqual((b["review_type"], b["status"], b["failed"], b["average_score"]), ("force_pass", "passed", 3, 0))
        self.assertEqual(resource["domain_statuses"], {"B": "passed", "S-OS": "failed"})
        self.assertEqual((resource["latest_task"]["id"], resource["latest_task"]["review_domain"]), (failed.id, "M"))
        self.assertEqual((resource["active_task"]["id"], resource["active_task"]["review_domain"]), (running.id, "S-OS"))
        self.assertEqual(list_systems(self.db, review_domain="M")["items"], [])
        self.assertEqual(list_milestones(self.db, system_id=first, review_domain="S-OS")["total"], 2)
        self.assertEqual(list_milestones(self.db, system_id=first)["total"], 5)
        for forbidden in ("secret", "hidden.zip", "不应出现在总表"):
            self.assertNotIn(forbidden, str(resource))

    def test_untrusted_summary_shape_cannot_hide_another_domain_or_replace_identity(self):
        first, second = self.system("甲"), self.system("乙")
        failed = self.run_row(first, 1, "B", status="failed", failed=3)
        old = self.run_row(first, 2, "M", manual=True, failed=1)
        old.average_score, old.total, old.passed = 90, 10, 9
        self.run_row(second, 1, "S")
        self.db.flush()
        system = self.db.get(System, first)
        for raw in ('[1]', 'true', 'null', '"text"', '42', 'bad',
                    '{"id":999,"review_domains":[],"system_name":"wrong","extra":"private",'
                    '"overall_status":[],"overall_score":"bad","overall_warning_count":false}'):
            system.review_summary_json = raw
            rows = list_systems(self.db)["items"]
            self.assertEqual(len(rows), 2)
            for item in (next(x for x in rows if x["id"] == first), get_system_runs(self.db, first)["system"]):
                self.assertEqual(item["system_name"], "甲")
                self.assertEqual(item["review_domains"], ["B", "M"])
                self.assertEqual(item["latest_runs_by_domain"], {"B": failed.id, "M": old.id})
                self.assertEqual(item["overall_score"], 60)
                self.assertEqual(item["overall_status"], "failed")
                self.assertIsNone(item.get("overall_warning_count"))
                self.assertIsNone(item.get("overall_coverage_rate"))
                self.assertNotIn("extra", item)
        system.review_summary_json = '{"overall_score":0,"overall_warning_count":0,"overall_coverage_rate":0}'
        row = get_system_runs(self.db, first)["system"]
        self.assertEqual([row[k] for k in ("overall_score", "overall_warning_count", "overall_coverage_rate")], [0, 0, 0])
        for value in (1, -1, 75):
            system.review_summary_json = '{"overall_coverage_rate":' + str(value) + '}'
            row = get_system_runs(self.db, first)["system"]
            self.assertEqual(row.get("overall_coverage_rate"), 1 if value == 1 else None)
        system.review_summary_json = None
        failed.average_score = None
        failed.review_type, failed.status = "force_pass", "passed"
        row = get_system_runs(self.db, first)["system"]
        self.assertEqual(row["overall_status"], "passed")
        self.assertEqual(row["overall_score"], 90)

    def test_more_than_a_thousand_events_no_cross_system_cache_and_fixed_query_count(self):
        left, right = self.system("甲"), self.system("乙")
        correct = self.run_row(left, 1, "B")
        for i in range(1, 1003):
            latest = self.run_row(right, i, "M", failed=1, status="failed")
        self.db.flush()
        self.db.get(System, left).latest_runs_by_domain_json = '{"B":%d}' % latest.id
        for i in range(125):
            other = self.system(f"系统-{i}")
            self.run_row(other, 1, "S")
        self.db.commit()
        statements = []
        event.listen(self.engine, "before_cursor_execute", lambda db, cursor, sql, *_: statements.append(sql))
        rows = list_systems(self.db)["items"]
        self.assertEqual(len(rows), 127)
        self.assertEqual(len(statements), 3)
        for forbidden in ("raw_report_json", "merged_report_json", "request_payload_json", "source_file_path"):
            self.assertNotIn(forbidden, " ".join(statements))
        indexed = {row["id"]: row for row in rows}
        self.assertEqual(indexed[left]["latest_runs_by_domain"], {"B": correct.id})
        header = get_system_runs(self.db, left, "all")["system"]
        self.assertEqual(header["latest_runs_by_domain"], {"B": correct.id})
        self.assertEqual(header["domain_summaries"], indexed[left]["domain_summaries"])
        self.assertEqual(indexed[right]["run_count"], 1002)
        self.assertEqual(indexed[right]["latest_runs_by_domain"], {"M": latest.id})

    def test_unreviewed_system_has_no_invented_result(self):
        key = self.system("空记录")
        self.db.get(System, key).latest_status = "passed"
        self.db.commit()
        [only] = list_systems(self.db)["items"]
        self.assertEqual((only["domain_summaries"], only["domain_statuses"], only["run_count"]), ({}, {}, 0))
        self.assertIsNone(only["active_task"])
        self.assertIsNone(only["latest_task"])
