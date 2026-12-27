"""Deterministic clock checks for local, per-process review timings."""
import json
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from services import review_observability as metrics


class ReviewTimingTests(unittest.TestCase):
    def test_repeat_stages_are_accumulated_once_without_sensitive_names(self):
        clock = Mock()
        clock.monotonic.return_value = 10
        with patch.object(metrics, "time", clock), self.assertLogs(metrics.__name__, level="INFO") as logs:
            with metrics.TaskProgress(None, 41) as tracker:
                tracker._flush = Mock()
                clock.monotonic.return_value = 11
                metrics.progress("reading_archive")
                clock.monotonic.return_value = 12
                metrics.progress("parsing", current_file="含姓名的内部文件.docx")
                clock.monotonic.return_value = 14
                metrics.progress("parsing", completed_files=1)
                clock.monotonic.return_value = 16
                metrics.progress("reviewing")
                metrics.finish_progress(42, "failed")
                clock.monotonic.return_value = 18
                metrics.progress("reading_archive", completed_files=2)
                clock.monotonic.return_value = 19
                metrics.finish_progress(41, "succeeded")
                metrics.progress("persisting")
                metrics.finish_progress(41, "failed")
        self.assertNotIn("内部文件", str(logs.output))
        timings = [entry for entry in logs.output if "review_stage_timings" in entry]
        self.assertEqual(len(timings), 1)
        self.assertIn("task_id=41 outcome=succeeded elapsed_ms=9000", timings[0])
        self.assertEqual(json.loads(timings[0].split("stages_ms=")[1]), {
            "initializing": 1000, "reading_archive": 2000, "parsing": 4000, "reviewing": 2000,
        })

    def test_lazy_and_fallback_parsing_are_part_of_the_active_review(self):
        clock = Mock()
        clock.monotonic.return_value = 0
        with patch.object(metrics, "time", clock), self.assertLogs(metrics.__name__, level="INFO") as logs:
            with metrics.TaskProgress(None, 91) as tracker, ThreadPoolExecutor(max_workers=1) as pool:
                tracker._flush = Mock()
                metrics.progress("reviewing")
                clock.monotonic.return_value = 1
                pool.submit(metrics.progress, "parsing", completed_files=3).result()
                pool.submit(metrics.progress, "classifying", current_file=None).result()
                self.assertEqual(tracker.fields["completed_files"], 3)
                self.assertEqual(tracker.fields["phase"], "reviewing")
                clock.monotonic.return_value = 2
                metrics.progress("parsing", completed_files=4)
                metrics.progress("classifying", current_file=None)
                clock.monotonic.return_value = 5
                metrics.progress("persisting")
                clock.monotonic.return_value = 6
                pool.submit(metrics.progress, "reviewing").result()
                self.assertEqual(tracker.fields["phase"], "persisting")
                metrics.finish_progress(91, "succeeded")
        timings = next(row for row in logs.output if "review_stage_timings" in row)
        self.assertEqual(json.loads(timings.split("stages_ms=")[1]), {
            "initializing": 0, "reviewing": 5000, "persisting": 1000,
        })

    def test_unexpected_worker_exit_has_no_false_success(self):
        with self.assertLogs(metrics.__name__, level="INFO") as logs:
            with self.assertRaisesRegex(RuntimeError, "exit"):
                with metrics.TaskProgress(None, 8):
                    raise RuntimeError("exit")
        self.assertIsNone(metrics._tracker)
        self.assertIn("task_id=8 outcome=interrupted", logs.output[-1])

    def test_export_logs_duration_on_failure_without_including_the_error_body(self):
        with self.assertLogs(metrics.__name__, level="INFO") as logs:
            with metrics.report_rendering(54, "pdf"):
                pass
            with self.assertRaises(RuntimeError):
                with metrics.report_rendering(42, "xlsx"):
                    raise RuntimeError("内部材料")
        self.assertIn("run_id=54 format=pdf outcome=succeeded elapsed_ms=", logs.output[0])
        self.assertIn("run_id=42 format=xlsx outcome=failed elapsed_ms=", logs.output[1])
        self.assertNotIn("内部材料", str(logs.output))
