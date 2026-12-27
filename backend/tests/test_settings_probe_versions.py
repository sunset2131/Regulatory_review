"""Exercise probe admission through an in-memory ASGI client. No external requests."""
from contextlib import nullcontext
from copy import deepcopy
from pathlib import Path
import sys
from unittest.mock import AsyncMock, Mock

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import settings_router
from services import document_service_client
from services.runtime_settings import probes, runtime, store


@pytest.fixture
def panel(tmp_path, monkeypatch):
    rows = {}
    network = Mock(return_value={"status": "ok"})
    document = AsyncMock(return_value={"status": "ok"})
    monkeypatch.setattr(settings_router, "_probe_clients", {})
    monkeypatch.setattr(store, "load_groups", lambda _db: deepcopy(rows))
    monkeypatch.setattr(runtime, "configure_bootstrap_targets", Mock())
    monkeypatch.setattr(runtime, "validate_target", Mock())
    monkeypatch.setattr(probes, "probe", network)
    monkeypatch.setattr(document_service_client, "probe_document_service_async", document)
    path = tmp_path / "mock-settings"
    path.write_text("AI_BASE_URL=https://old.example.org/v1\nSMTP_HOST=mail-old.example.org\n", encoding="utf-8")
    state = runtime.SettingsRuntime(nullcontext, path, {"SETTINGS_ENCRYPTION_KEY": "fixture-only"})
    app = FastAPI()
    app.state.runtime_settings = state
    app.include_router(settings_router.router, prefix="/api")
    origin = "http://10.10.0.10:8000"
    with TestClient(app, base_url=origin, client=("10.10.0.20", 50900), headers={"origin": origin}) as client:
        yield client, state, rows, network, document


def versions(client, name):
    group = next(item for item in client.get("/api/settings").json()["groups"] if item["key"] == name)
    return {"group_version": group["version"], "effective_version": group["effective_version"],
            "file_version": group["file_version"]}


def submit(client, name, **payload):
    settings_router._probe_clients.clear()
    if name == "document_tools":
        payload["probe"] = "document_service"
    return client.post(f"/api/settings/groups/{name}/test", json=payload)


def assert_conflict(response):
    assert response.status_code == 409
    assert response.headers["cache-control"] == "no-store"
    assert response.json()["detail"]["code"] == "settings_conflict"
    assert "测试" in response.json()["detail"]["message"]
    assert "draft-secret" not in response.text


@pytest.mark.parametrize("group,target,secret,value", [
    ("review_ai", "AI_BASE_URL", "AI_API_KEY", "https://new.example.org/v1"),
    ("mail", "SMTP_HOST", "SMTP_PASSWORD", "mail-new.example.org"),
])
def test_concurrent_target_change_prevents_saved_and_draft_probes(panel, group, target, secret, value):
    client, state, rows, network, _ = panel
    original = versions(client, group)
    rows[group] = {"version": 1, "values_json": {target: value}, "secrets_json": {}}
    edits = {secret: {"action": "set", "value": "draft-secret"}}
    # DB changed while this worker's cached configuration was still old.
    assert_conflict(submit(client, group, mode="draft", **original, changes=edits))
    state._publish(state.environment, deepcopy(rows))
    recipient = {"recipient": "fixture@example.org"} if group == "mail" else {}
    assert_conflict(submit(client, group, mode="saved", **original, **recipient))
    assert_conflict(submit(client, group, mode="draft", **original, changes=edits, **recipient))
    network.assert_not_called()
    runtime.validate_target.assert_not_called()

    latest = versions(client, group)
    assert submit(client, group, mode="draft", **latest, changes=edits, **recipient).status_code == 200
    network.assert_called_once()
    name, values, address = network.call_args.args
    assert (name, values[target], values[secret], address) == (group, value, "draft-secret", recipient.get("recipient"))
    assert not state.live()[secret]
    assert versions(client, group) == latest


@pytest.mark.parametrize("group", ["review_ai", "mail", "document_tools"])
def test_saved_version_must_be_complete_and_current_including_file(panel, group):
    client, state, _, network, document = panel
    current = versions(client, group)
    for key, bad in (("group_version", False), ("effective_version", "old"), ("file_version", "old")):
        assert_conflict(submit(client, group, mode="saved", **{**current, key: bad}))
        assert_conflict(submit(client, group, mode="saved", **{k: v for k, v in current.items() if k != key}))
    state.path.write_text("AI_MODEL=modified-on-disk\n", encoding="utf-8")
    assert_conflict(submit(client, group, mode="saved", **current))
    network.assert_not_called()
    document.assert_not_awaited()


@pytest.mark.parametrize("group", ["review_ai", "mail", "document_tools"])
def test_fresh_and_legacy_saved_probes_remain_available(panel, group):
    client, _, _, network, document = panel
    for version in (versions(client, group), {}):
        assert submit(client, group, mode="saved", changes={}, **version).json()["status"] == "ok"
    if group == "document_tools":
        assert document.await_count == 2
        network.assert_not_called()
        # Draft document-service tests already required versions before this change.
        changes = {"DOCUMENT_SERVICE_URL": {"action": "set", "value": "https://docs.internal"}}
        assert_conflict(submit(client, group, mode="draft", changes=changes))
    else:
        key = "AI_MODEL" if group == "review_ai" else "SMTP_HOST"
        assert submit(client, group, mode="draft", changes={key: {"action": "set", "value": "legacy.example.org"}}).status_code == 200
        assert network.call_count == 3
        document.assert_not_awaited()


def test_mail_probe_detects_linked_notification_change_even_if_mail_row_is_unchanged(panel):
    client, state, rows, network, _ = panel
    saved = versions(client, "mail")
    rows["notifications"] = {
        "version": 1,
        "values_json": {"NOTIFICATION_ENABLED": not state.live()["NOTIFICATION_ENABLED"]},
        "secrets_json": {},
    }
    assert_conflict(submit(client, "mail", mode="saved", recipient="fixture@example.org", **saved))
    network.assert_not_called()
