"""Incremental selection survives upload, confirmation, queueing and review."""
import importlib
import io
import json
import sys
import zipfile
from pathlib import Path
from unittest.mock import Mock

import pytest
from alembic import command
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import review_task_router as router
from db.models import Base, ReviewRun, ReviewTask, ReviewUpload
from db.schema import migration_config
from directory_fixture import directory_selection
from review_report_fixture import scoped_report
from services import review_task_runner as runner, review_upload_service as uploads
from services.review_store import get_review_run_detail, save_full_review, save_full_review_for_system
from services.review_task_service import claim_next_task, recover_interrupted_tasks


def report(name="应用", domain="B"):
    return scoped_report({
        "system_name": name, "domain": domain,
        "summary": {"total": 1, "passed": 1, "failed": 0},
        "check_results": [{"item_name": "监控服务", "pass": True, "score": 100}],
    })


@pytest.fixture
def api(tmp_path, monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine)
    monkeypatch.setattr(router, "SessionLocal", sessions)
    for module in (router, runner, uploads):
        monkeypatch.setattr(module, "UPLOAD_DIR", tmp_path)
    app = FastAPI()
    app.state.review_task_manager = Mock(accepting=True)
    app.include_router(router.router, prefix="/api")
    try:
        with sessions() as db:
            base = save_full_review(db, report())["run"]
        with TestClient(app) as client:
            yield client, sessions, {
                "task_type": "existing_full", "system_id": base["system_id"], "domain": "B",
                "base_run_id": base["id"], "material_domain_action": "update_domain",
                "incremental": True, "file_name": "应用.zip",
            }
    finally:
        engine.dispose()


def submit(client, payload, *, office=False):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        archive.writestr("监控服务/说明.txt", "本轮材料")
        if office:
            archive.writestr("旧版.xls", b"legacy")
    content = stream.getvalue()
    created = client.post("/api/review-uploads", json={**payload, "file_size": len(content)})
    assert created.status_code == 201, created.text
    upload = created.json()["upload"]
    assert upload["incremental"] is payload.get("incremental", False)
    url = f"/api/review-uploads/{upload['id']}"
    received = client.put(f"{url}/content", content=content)
    assert received.status_code == (200 if office else 202), received.text
    return url, received.json()


def test_strict_opt_in_requires_existing_domain_and_explicit_baseline(api):
    client, sessions, payload = api
    with sessions() as db:
        other = save_full_review(db, report("其他系统"))["run"]
    for change in (
        *({"incremental": value} for value in ("true", 1, 0, None, [], {})),
        {"base_run_id": None}, {"domain": None, "material_domain_action": None},
        {"domain": "M", "base_run_id": None, "material_domain_action": "add_domain"},
        {"domain": "M", "base_run_id": None, "material_domain_action": "switch_domain",
         "source_review_domain": "B", "source_base_run_id": payload["base_run_id"]},
        {"task_type": "recheck", "material_domain_action": None},
        {"task_type": "new_full", "system_id": None, "base_run_id": None,
         "contacts": directory_selection(sessions), "material_domain_action": None},
    ):
        reply = client.post("/api/review-uploads", json={**payload, "file_size": 128, **change})
        assert reply.status_code == 400, reply.text
        assert reply.json()["detail"]["code"] == "REVIEW_INCREMENTAL_INVALID"
    for change, code in (({"base_run_id": other["id"]}, "REVIEW_BASE_RUN_STALE"),
                         ({"domain": "M"}, "REVIEW_BASE_RUN_DOMAIN_MISMATCH")):
        reply = client.post("/api/review-uploads", json={**payload, "file_size": 128, **change})
        assert reply.status_code == 409 and reply.json()["detail"]["code"] == code
    with sessions() as db:
        assert db.scalar(select(ReviewUpload.id)) is None


def test_office_confirmation_and_private_manifest_round_trip(api, monkeypatch):
    client, sessions, payload = api
    with sessions.begin() as db:
        base = db.get(ReviewRun, payload["base_run_id"])
        base.incremental_manifest_json = '{"private":"previous"}'
        original_report = json.loads(base.merged_report_json)
    # A newer run in a different domain must not displace the selected domain's baseline.
    with sessions() as db:
        save_full_review_for_system(db, payload["system_id"], report(domain="M"))
    url, pending = submit(client, payload, office=True)
    assert pending["upload"]["status"] == "awaiting_confirmation"
    assert uploads.recover_interrupted_uploads(sessions) == 0
    assert client.get(url).json()["upload"]["incremental"] is True
    queued = client.post(f"{url}/confirm").json()
    assert queued["upload"]["incremental"] is queued["task"]["incremental"] is True
    assert queued["task"]["material_preflight"] == pending["upload"]["material_preflight"]
    task_id = queued["task"]["id"]
    assert client.post(f"{url}/confirm").json()["task"]["id"] == task_id
    assert claim_next_task(sessions) == task_id
    seen = {}

    def pipeline(content, *, requested_domain, parsed_workbooks, incremental_base, manifest_out):
        seen.update(incremental_base)
        manifest_out["private"] = "fresh"
        return report()

    monkeypatch.setattr(runner, "run_pipeline", pipeline)
    runner.run_review_task(sessions, task_id, pipeline_runner=pipeline)
    assert seen == {"run_id": payload["base_run_id"], "run_no": 1, "report": original_report,
                    "manifest": {"private": "previous"}}
    final = client.get(f"/api/review-tasks/{task_id}").json()["task"]
    recent = client.get("/api/review-tasks?recent=true").json()
    assert final["status"] == "succeeded" and final["review_scope"] == "full"
    assert final["incremental"] is recent["items"][0]["incremental"] is True
    with sessions() as db:
        current = db.get(ReviewRun, final["review_run_id"])
        assert json.loads(current.incremental_manifest_json) == {"private": "fresh"}
        assert json.loads(current.merged_report_json)["check_results"][0]["evidence_run_id"] == current.id
        for public in (pending, queued, final, recent, current.raw_report_json, current.merged_report_json,
                       get_review_run_detail(db, current.id)):
            assert "private" not in str(public)
            assert "manifest" not in str(public)


@pytest.mark.parametrize("choice", ["omitted", "disabled", "new_full"])
def test_standard_full_review_records_snapshot_without_reading_baseline(api, monkeypatch, choice):
    client, sessions, payload = api
    if choice == "omitted":
        del payload["incremental"]
    elif choice == "disabled":
        payload["incremental"] = False
    else:
        payload = {"task_type": "new_full", "domain": "B", "file_name": "新应用.zip",
                   "contacts": directory_selection(sessions)}
    _, queued = submit(client, payload)
    assert queued["task"]["incremental"] is False
    task_id = claim_next_task(sessions)

    def pipeline(content, *, requested_domain, parsed_workbooks, manifest_out):
        manifest_out["private"] = "baseline"
        return report("新应用")

    monkeypatch.setattr(runner, "run_pipeline", pipeline)
    runner.run_review_task(sessions, task_id, pipeline_runner=pipeline)
    with sessions() as db:
        task = db.get(ReviewTask, task_id)
        assert task.status == "succeeded"
        assert json.loads(db.get(ReviewRun, task.review_run_id).incremental_manifest_json) == {"private": "baseline"}


def test_old_partial_manual_and_broken_bases_cannot_supply_reusable_decisions(api):
    _, sessions, payload = api
    with sessions() as db:
        run = db.get(ReviewRun, payload["base_run_id"])
        original = run.merged_report_json
        run.incremental_manifest_json = '{"private": "test"}'
        for kind, raw in (("recheck", original), ("force_pass", original), ("full", "{}"),
                          ("full", "broken"), ("full", "[]"), ("full", json.dumps(report(domain="M")))):
            run.review_type, run.merged_report_json = kind, raw
            basis = runner._incremental_base(run, "B")
            assert basis["report"] == basis["manifest"] == {}
        run.merged_report_json = original
        for broken in (None, "[]", "broken"):
            run.incremental_manifest_json = broken
            assert runner._incremental_base(run, "B")["manifest"] == {}


def test_stale_baseline_rejected_before_queue_and_at_submission(api):
    client, sessions, payload = api
    url, _ = submit(client, payload, office=True)
    with sessions() as db:
        save_full_review_for_system(db, payload["system_id"], report())
    for reply in (client.post(f"{url}/confirm"), client.post("/api/review-uploads", json={**payload, "file_size": 128})):
        assert reply.status_code == 409 and reply.json()["detail"]["code"] == "REVIEW_BASE_RUN_STALE"
    with sessions() as db:
        assert db.scalar(select(ReviewTask.id)) is None


def test_baseline_changed_during_review_aborts_write(api):
    client, sessions, payload = api
    _, queued = submit(client, payload)
    task_id = claim_next_task(sessions)
    assert task_id == queued["task"]["id"]

    def pipeline(content, **kwargs):
        with sessions() as db:
            save_full_review_for_system(db, payload["system_id"], report())
        return report()

    runner.run_review_task(sessions, task_id, pipeline_runner=pipeline)
    task = client.get(f"/api/review-tasks/{task_id}").json()["task"]
    assert task["incremental"] is True and task["error_code"] == "REVIEW_BASE_RUN_STALE"
    assert task["review_run_id"] is None
    with sessions() as db:
        assert db.query(ReviewRun).count() == 2


def test_interrupted_task_retains_selection(api):
    client, sessions, payload = api
    _, queued = submit(client, payload)
    assert recover_interrupted_tasks(sessions) == 1
    task = client.get(f"/api/review-tasks/{queued['task']['id']}").json()["task"]
    assert task["incremental"] is True and task["error_code"] == "REVIEW_TASK_INTERRUPTED"


@pytest.mark.parametrize("path", ["legacy_sqlite", "alembic"])
def test_migration_defaults_and_preserves_reports(api, monkeypatch, path):
    client, sessions, payload = api
    url, _ = submit(client, payload, office=True)
    initializer = importlib.import_module("db.init_db")
    with sessions() as db:
        engine = db.get_bind()
        report_json = db.get(ReviewRun, payload["base_run_id"]).merged_report_json
    with engine.begin() as connection:
        connection.exec_driver_sql("ALTER TABLE review_uploads DROP COLUMN incremental")
        connection.exec_driver_sql("ALTER TABLE review_runs DROP COLUMN incremental_manifest_json")
    if path == "legacy_sqlite":
        monkeypatch.setattr(initializer, "engine", engine)
        for _ in range(2):
            initializer._migrate_upload_fields()
            initializer._migrate_review_progress()
    else:
        with engine.begin() as connection:
            connection.exec_driver_sql("CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY)")
            connection.exec_driver_sql("INSERT INTO alembic_version VALUES ('20261228_01')")
            config = migration_config()
            config.attributes["connection"] = connection
            command.upgrade(config, "20261228_02")
            command.downgrade(config, "20261228_01")
            command.upgrade(config, "20261228_02")
    assert client.get(url).json()["upload"]["incremental"] is False
    with sessions() as db:
        run = db.get(ReviewRun, payload["base_run_id"])
        assert run.incremental_manifest_json is None and run.merged_report_json == report_json
