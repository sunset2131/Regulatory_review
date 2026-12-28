import asyncio
import json
import time
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import AsyncMock, Mock, patch

import httpx
import pytest
from sqlalchemy import select, func

import test_review_tasks as tasks
from test_material_trace import inventory
from db.models import ReviewRun, ReviewTask
from services import review_recovery as recovery
from services.document_service_client import _Call
from services.review_task_runner import run_review_task
from services.review_task_service import (
    claim_next_task, create_review_task, get_review_task, mark_task_failed, recover_interrupted_tasks,
)


@pytest.fixture()
def queued(monkeypatch):
    case = tasks.ReviewTaskTest()
    case.setUp()
    try:
        monkeypatch.setenv("REVIEW_RECOVERY_ENABLED", "true")
        monkeypatch.setattr("config.UPLOAD_DIR", case.upload_dir)
        monkeypatch.setattr("services.review_task_runner.UPLOAD_DIR", case.upload_dir)
        relative = case._source_file("resume.zip")
        case.path = case.upload_dir / relative
        case.path.write_bytes(inventory())
        with case.Session() as db:
            task = create_review_task(db, task_type="new_full", system_id=None, base_run_id=None,
                                      source_file_name="resume.zip", source_file_path=relative,
                                      source_file_size=case.path.stat().st_size,
                                      request_payload={"contacts": case.selection})
            case.task_id = task.id
            assert task.recovery_json and "contacts" not in task.recovery_json
        monkeypatch.setenv("REVIEW_TASK_ID", str(case.task_id))
        yield case
    finally:
        case.tearDown()


@pytest.mark.parametrize("running", [False, True])
def test_restart_one_winner_and_no_late_writes(queued, running, monkeypatch):
    factory, key = queued.Session, queued.task_id
    if running:
        _, old, expiry = claim_next_task(factory, with_generation=True)
    assert recover_interrupted_tasks(factory) == 1
    with ThreadPoolExecutor(max_workers=2) as pool:
        winners = list(pool.map(lambda _: claim_next_task(factory, with_generation=True), range(2)))
    assert winners.count(None) == 1
    task_id, current, deadline = next(item for item in winners if item)
    assert key == task_id and deadline > time.time()
    if running:
        assert current == old + 1 and deadline == expiry
        monkeypatch.setenv("REVIEW_TASK_GENERATION", str(old))
        mark_task_failed(factory, key, "LATE", "late", generation=old)
        with pytest.raises(recovery.DispatchStopped):
            recovery.before_model(factory)
        run_review_task(factory, key, pipeline_runner=queued._passing_pipeline)
    with factory() as db:
        assert get_review_task(db, key)["recovered"]
        assert db.get(ReviewTask, key).status == "running"
        assert not db.scalar(select(func.count(ReviewRun.id)))
    monkeypatch.setenv("REVIEW_TASK_GENERATION", str(current))
    run_review_task(factory, key, pipeline_runner=queued._passing_pipeline)
    assert recover_interrupted_tasks(factory) == 0
    with factory() as db:
        task = db.get(ReviewTask, key)
        assert task.status == "succeeded" and not task.recovery_json
        assert db.scalar(select(func.count(ReviewRun.id))) == 1


@pytest.mark.parametrize("cause", ["expiry", "file", "policy", "config", "switched", "twice", "model", "disabled"])
def test_never_replay_unsafe_task(queued, monkeypatch, cause):
    factory, key = queued.Session, queued.task_id
    _, current, _ = claim_next_task(factory, with_generation=True)
    if cause == "file":
        queued.path.write_bytes(queued.path.read_bytes().replace(b"sample", b"change"))
    elif cause == "policy":
        monkeypatch.setenv("REVIEW_EVIDENCE_MODE", "off")
    elif cause == "config":
        monkeypatch.setattr("config.AI_MODEL", "changed")
    elif cause == "disabled":
        monkeypatch.setenv("REVIEW_RECOVERY_ENABLED", "false")
    elif cause == "twice":
        recover_interrupted_tasks(factory)
        assert claim_next_task(factory) == key
    elif cause == "model":
        monkeypatch.setenv("REVIEW_TASK_GENERATION", str(current))
        assert recovery.before_model(factory)
    else:
        with factory() as db:
            row = db.get(ReviewTask, key)
            if cause == "expiry":
                row.recovery_json = json.dumps(dict(json.loads(row.recovery_json), deadline=time.time() - 1))
            else:
                row.material_domain_action = "switch_domain"
            db.commit()
    assert recover_interrupted_tasks(factory) == 1
    assert claim_next_task(factory) is None
    with factory() as db:
        row = db.get(ReviewTask, key)
        assert row.error_code == "REVIEW_TASK_INTERRUPTED" and not row.recovery_json and not row.request_payload_json


def test_late_progress_trace_and_success_cannot_replace_the_new_worker(queued, monkeypatch):
    from services.review_observability import TaskProgress
    from services.material_trace import observe, record
    from services.review_task_runner import _load_task_input, _calculate, _persist_result, ReviewTaskRunError

    factory, key = queued.Session, queued.task_id
    _, old, _ = claim_next_task(factory, with_generation=True)
    monkeypatch.setenv("REVIEW_TASK_GENERATION", str(old))
    old_input = _load_task_input(factory, key)
    result = _calculate(old_input, factory, queued._passing_pipeline)
    recover_interrupted_tasks(factory)
    assert claim_next_task(factory) == key
    tracker = TaskProgress(factory, key)
    tracker.advance("parsing", completed_files=77)
    with observe(factory, key):
        record("member", 1, "旧.txt", 1, False, False, False)
        record("save", True)
    with pytest.raises(ReviewTaskRunError):
        _persist_result(factory, old_input, result)
    with factory() as db:
        task = db.get(ReviewTask, key)
        assert task.status == "running" and task.completed_files is None
        assert not task.material_trace_json and task.review_run_id is None
        assert not db.scalar(select(func.count(ReviewRun.id)))


def test_shutdown_does_not_record_worker_failure():
    from services.review_task_manager import ReviewTaskManager

    manager = ReviewTaskManager(None)
    with patch("services.review_task_manager.OwnedProcess") as owned, patch(
            "services.review_task_manager.mark_task_failed") as fail:
        process = owned.return_value.__enter__.return_value
        process.poll.return_value = -15
        with patch("services.review_task_manager.process_runtime_stopping", return_value=True):
            manager._run_process(42, 9)
        fail.assert_not_called()


def test_recheck_archive_after_requeue(queued):
    recover_interrupted_tasks(queued.Session)
    assert claim_next_task(queued.Session) == queued.task_id
    queued.path.write_bytes(b"replaced")
    pipeline = Mock()
    run_review_task(queued.Session, queued.task_id, pipeline_runner=pipeline)
    pipeline.assert_not_called()
    with queued.Session() as db:
        assert db.get(ReviewTask, queued.task_id).error_code == "REVIEW_INPUT_CHANGED"


def test_unknown_dispatch_is_not_retried(queued, monkeypatch):
    from pipeline import ai_client

    key, generation, _ = claim_next_task(queued.Session, with_generation=True)
    monkeypatch.setenv("REVIEW_TASK_GENERATION", str(generation))
    client = Mock()
    client.chat.completions.create.side_effect = TimeoutError()
    with patch.object(ai_client, "get_client", return_value=client), patch("db.session.SessionLocal", queued.Session):
        with pytest.raises(recovery.DispatchStopped):
            ai_client.create_chat_completion(messages=[], temperature=0)
    assert client.chat.completions.create.call_count == 1
    recover_interrupted_tasks(queued.Session)
    assert claim_next_task(queued.Session) is None


@pytest.mark.parametrize("error,fast,attempts", [(httpx.ConnectError, False, 2), (httpx.ReadTimeout, False, 1),
                                                  (httpx.ConnectTimeout, True, 1)])
def test_only_pre_send_network_errors_retry(monkeypatch, error, fast, attempts):
    monkeypatch.setenv("REVIEW_RECOVERY_ENABLED", "true")
    call = _Call("parse", fail_fast=fast)
    call._remaining = lambda: 10
    call._request = AsyncMock(side_effect=error("offline"))
    with patch("asyncio.sleep", new=AsyncMock()), pytest.raises(error):
        asyncio.run(call._file(b"data", "/parse", "application/json", 100, {}))
    assert call._request.await_count == attempts
