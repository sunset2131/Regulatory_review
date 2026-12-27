"""Only internal event details may carry the compact report's item identities."""
import json
import sys
import unittest
from pathlib import Path

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from db.models import Base, ReviewItem
from services.milestone_summary_service import build_milestone_facts
from services.milestone_timeline_service import get_milestone_event, list_milestone_feed, list_milestones
from services.review_store import get_review_run_detail, stage_full_review


class MilestoneItemNavigationTest(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.db = Session(engine)
        self.addCleanup(self.db.close)
        self.system, self.run = stage_full_review(self.db, {
            "system_name": "同名检查项测试系统", "domain": "BM", "review_domain": "B",
            "summary": {"total": 4, "passed": 2, "failed": 2},
            "check_results": [
                {"item_name": "网络核对", "pass": False, "reason": "缺少甲", "review_item_id": 991},
                {"item_name": "网络核对", "pass": True, "review_status": "warning"},
                {"item_name": "网络核对", "pass": False, "reason": "缺少乙", "review_item_id": 992},
                {"item_name": "服务核对", "pass": True},
            ],
        })
        self.db.flush()
        self.event_id = f"run:{self.run.id}"
        self.rows = self.db.scalars(
            select(ReviewItem).where(ReviewItem.run_id == self.run.id).order_by(ReviewItem.id)
        ).all()

    def test_internal_detail_ids_match_the_compact_report_across_result_groups(self):
        detail = get_milestone_event(self.db, self.event_id, system_id=self.system.id)
        report = get_review_run_detail(self.db, self.run.id, include_items=False)["report"]
        ids = [check["review_item_id"] for check in report["check_results"]]
        self.assertEqual(ids, [item.id for item in self.rows])
        self.assertEqual([row["review_item_id"] for row in detail["failed_items"]], [ids[0], ids[2]])
        self.assertEqual([row["review_item_id"] for row in detail["passed_items"]], [ids[1], ids[3]])
        self.assertEqual(detail["warning_items"][0]["review_item_id"], ids[1])
        self.assertIsNone(get_milestone_event(self.db, self.event_id, system_id=self.system.id + 1))

    def test_facts_and_list_responses_do_not_gain_navigation_fields(self):
        get_milestone_event(self.db, self.event_id, system_id=self.system.id)
        for response in (build_milestone_facts(self.run), list_milestones(self.db, system_id=self.system.id),
                         list_milestone_feed(self.db, system_id=self.system.id)):
            self.assertNotIn("review_item_id", json.dumps(response))

    def test_missing_or_misaligned_rows_do_not_reuse_embedded_or_neighbouring_ids(self):
        self.rows[0].item_name = "其他检查项"
        self.db.flush()
        detail = get_milestone_event(self.db, self.event_id)
        self.assertNotIn("review_item_id", json.dumps(detail))
        self.db.delete(self.rows[0])
        self.db.flush()
        detail = get_milestone_event(self.db, self.event_id)
        self.assertNotIn("review_item_id", json.dumps(detail))
        self.assertEqual([item["reason"] for item in detail["failed_items"]], ["缺少甲", "缺少乙"])
