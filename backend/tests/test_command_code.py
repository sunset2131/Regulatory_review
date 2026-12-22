import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from openai.types.chat import ChatCompletion

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import config
from pipeline import ai_client, ai_extractor
from services import handover_profile, process_worker
from services.ai_execution import ModelRequestError
from services.runtime_settings import boundary, probes


URL = "https://api.commandcode.ai/provider/v1"
MODEL = "z-ai/glm-5.3-flash"
HEADER = "CommandCode-Session-Id"


class CommandCodeTests(unittest.TestCase):
    def setUp(self):
        ai_client.reset_runtime_state()
        self.addCleanup(ai_client.reset_runtime_state)
        self.values = dict(AI_BASE_URL=URL, AI_API_KEY="mock-key", AI_MODEL=MODEL,
                           AI_THINKING_TYPE="enabled", AI_REASONING_EFFORT="low", AI_MAX_RETRIES=3)
        self.enterContext(config.settings_scope(self.values))
        self.requests = []
        self.endpoint = boundary.Endpoint("api.commandcode.ai", 443, "192.0.2.1")
        self.enterContext(patch.object(boundary, "validate_target", return_value=self.endpoint))
        self.enterContext(patch.object(boundary, "ai_http_client", side_effect=lambda endpoint:
                                       httpx.Client(transport=httpx.MockTransport(self.reply))))
        self.responses = []

    def reply(self, request):
        self.requests.append(request)
        status, content = self.responses.pop(0)
        data = ({"id": "test", "created": 1, "object": "chat.completion", "model": MODEL,
                 "choices": [{"index": 0, "finish_reason": "stop",
                              "message": {"role": "assistant", "content": content}}]} if status == 200
                else {"error": {"message": content}})
        return httpx.Response(status, stream=httpx.ByteStream(json.dumps(data).encode()),
                              headers={"content-type": "application/json"})

    def check_request(self, request):
        self.assertEqual(str(request.url), URL + "/chat/completions")
        self.assertEqual(request.headers["Authorization"], "Bearer mock-key")
        self.assertRegex(request.headers[HEADER], r"^[a-f0-9]{32}$")
        self.assertNotIn("x-opencode-session", request.headers)
        body = json.loads(request.content)
        self.assertEqual(body["model"], MODEL)
        self.assertTrue({"thinking", "reasoning_effort", "extra_headers"}.isdisjoint(body))
        return body

    def test_provider_scope_and_legacy_options(self):
        self.assertIn(HEADER, ai_client.provider_headers("https://API.COMMANDCODE.AI:443/provider/v1/"))
        for url in ("http://api.commandcode.ai/provider/v1", URL + "?x=1", URL + "#fragment",
                    URL + "/other", URL.replace(".ai/", ".ai.example/"), URL.replace(".ai/", ".ai:8443/"),
                    URL.replace("api.", "user@api."), "https://api.xiaomimimo.com/v1",
                    "https://open.bigmodel.cn/api/paas/v4", "https://opencode.ai/inference/go/openai/v1"):
            with self.subTest(url=url):
                self.assertNotIn(HEADER, ai_client.provider_headers(url))
                self.assertEqual(ai_client.review_chat_extra_body(url),
                                 {"thinking": {"type": "enabled"}, "reasoning_effort": "low"})

    def test_probe_creates_independent_sessions(self):
        self.responses = [(200, "OK"), (200, "OK")]
        for _ in range(2):
            self.assertEqual(probes._probe_ai("review_ai", self.values)["status"], "ok")
        for request in self.requests:
            self.assertEqual(self.check_request(request)["messages"], [{"role": "user", "content": "Reply with OK."}])
        self.assertNotEqual(self.requests[0].headers[HEADER], self.requests[1].headers[HEADER])

    def test_worker_preserves_session_across_format_fallback_and_parse_retry(self):
        def dispatch(kwargs, **metadata):
            with tempfile.TemporaryDirectory() as temp:
                source, output = Path(temp) / "in.json", Path(temp) / "out.json"
                source.write_text(json.dumps(kwargs), encoding="utf-8")
                process_worker._run("ai", str(source), str(output))
                result = json.loads(output.read_text(encoding="utf-8"))
            if "error_type" in result:
                raise ModelRequestError(result)
            return ChatCompletion.model_validate(result["response"])

        self.responses = [(400, "response_format unsupported"), (200, "not JSON"),
                          (200, '{"field":{"found":false}}'), (200, '{"field":{"found":false}}')]
        with patch("services.ai_execution.execute_model_request", side_effect=dispatch):
            for _ in range(2):
                ai_extractor.extract_fields({"required_fields": ["field"]}, [{"path": "sample", "content": "test"}])
        bodies = [self.check_request(request) for request in self.requests]
        self.assertEqual(["response_format" in body for body in bodies], [True, False, False, False])
        ids = [request.headers[HEADER] for request in self.requests]
        self.assertEqual(len(set(ids[:3])), 1)
        self.assertNotEqual(ids[2], ids[3])

    def test_handover_still_requires_its_own_allowlist(self):
        candidates = [{"value": "test", "evidence": "sample"}]
        values = dict(HANDOVER_PROFILE_AI_BASE_URL=URL, HANDOVER_PROFILE_AI_MODEL=MODEL,
                      HANDOVER_PROFILE_AI_API_KEY="mock-key", HANDOVER_PROFILE_AI_TIMEOUT=10,
                      HANDOVER_PROFILE_LEASE_SECONDS=60, HANDOVER_PROFILE_AI_ALLOWED_CIDRS="10.0.0.0/8")
        with config.settings_scope(values):
            self.assertIsNone(handover_profile._resolve_with_internal_ai(candidates))
        self.assertFalse(self.requests)
        self.responses = [(200, '{"index":0}')]
        with config.settings_scope({**values, "HANDOVER_PROFILE_AI_ALLOWED_CIDRS": "192.0.2.1/32"}):
            self.assertEqual(handover_profile._resolve_with_internal_ai(candidates), candidates[0])
        self.check_request(self.requests[0])
