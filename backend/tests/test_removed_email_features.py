import asyncio
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

from fastapi import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import main


class RemovedEmailFeaturesTests(unittest.TestCase):
    def test_notification_status_and_handover_routes_are_not_registered(self):
        paths = {
            route.path
            for route in main.app.routes
            if hasattr(route, "path")
        }

        self.assertNotIn("/api/review-runs/{run_id}/notifications", paths)
        self.assertFalse(any(path.startswith("/api/handover-email") for path in paths))
        self.assertFalse(any("/handover-email" in path for path in paths))
        self.assertFalse(any("system-information-profile" in path for path in paths))

    def test_force_pass_defers_email_until_progress_summary_is_ready(self):
        async def receive():
            return {"type": "http.request", "body": b""}

        request = Request({
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/api/systems/1/force-pass",
            "raw_path": b"/api/systems/1/force-pass",
            "query_string": b"review_domain=S&base_run_id=41",
            "headers": [],
            "server": ("testserver", 80),
            "client": ("testclient", 50000),
            "root_path": "",
            "app": main.app,
            "path_params": {"system_id": 1},
            "state": {"auth_session": SimpleNamespace(username="reviewer")},
        }, receive)
        session_factory = MagicMock()
        session_factory.return_value.__enter__.return_value = object()
        session_factory.return_value.__exit__.return_value = False

        with patch.object(main, "SessionLocal", session_factory), patch.object(
            main,
            "force_pass_system",
            return_value={"run": {"id": 42}, "message": "temporary"},
        ) as force_pass:
            response = asyncio.run(main.force_pass_system_review(1, request))
            result = json.loads(response.body)
            force_pass.assert_called_once_with(session_factory.return_value.__enter__.return_value, 1, "S", 41,
                                              username="reviewer", reason=None)
        self.assertNotIn("notification", result)
        self.assertEqual(result["message"], "已人工确认通过。")


if __name__ == "__main__":
    unittest.main()
