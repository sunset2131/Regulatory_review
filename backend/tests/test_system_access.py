"""Exercise real cookies, migrated tables and production routes in a disposable database."""
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import address_book_router
import asset_ledger_router
import auth_router
import main
import review_task_router
import workbook_extraction_router
from db.auth_models import accounts
from db.models import AddressBookContact, ReviewRun, ReviewTask, ReviewUpload, System, SystemContact
from db.schema import upgrade_schema
from services.authentication import hash_password
from services.request_runtime import RequestRuntimeMiddleware
from services.system_access import request_scope
from services.review_task_runner import ReviewTaskRunError, TaskInput, _check_submitter_access, _persist_result
from services.review_task_service import create_review_task
from services.domain_catalog import category_fields
from directory_fixture import directory_selection

pytestmark = pytest.mark.skipif(not os.getenv("POSTGRES_TEST_ADMIN_URL"), reason="需要临时 PostgreSQL")
ORIGIN = "http://127.0.0.1:9089"


@pytest.fixture
def platform(monkeypatch):
    database = "test_access_" + uuid4().hex
    local = create_engine(os.environ["POSTGRES_TEST_ADMIN_URL"], isolation_level="AUTOCOMMIT")
    with local.connect() as conn:
        conn.exec_driver_sql(f'CREATE DATABASE "{database}"')
    engine = create_engine(local.url.set(database=database))
    try:
        upgrade_schema(engine)
        factory = sessionmaker(engine, expire_on_commit=False)
        for module in (main, asset_ledger_router, address_book_router, workbook_extraction_router, review_task_router):
            monkeypatch.setattr(module, "SessionLocal", factory)
        monkeypatch.setattr(auth_router, "_attempts", {})
        app = FastAPI()
        app.router.routes.extend(main.app.router.routes)
        app.add_middleware(RequestRuntimeMiddleware)
        app.add_middleware(auth_router.AuthenticationMiddleware, session_factory=factory)
        app.state.auth_session_factory = factory
        app.state.runtime_settings = SimpleNamespace(view=lambda: {"groups": [
            {"key": "review_ai", "label": "AI", "fields": [
                {"key": "AI_BASE_URL", "label": "服务地址", "value": "hidden.example", "source": "page",
                 "apply_action": "live", "type": "string", "advanced": False, "pending": True,
                 "file_value": "old.example", "next_value": "new.example"},
                {"key": "AI_API_KEY", "label": "密钥", "value": "secret-token", "secret": True, "secret_configured": True},
                {"key": "AI_MODEL", "label": "模型", "value": "sample-model", "next_value": "sensitive"},
            ]}]})
        with factory.begin() as db:
            db.execute(accounts.insert().values(username="admin", password_hash=hash_password("Admin123"), must_change_password=False))
            for index, owner in enumerate(("admin", "member"), start=1):
                name = owner + "-system"
                system = System(system_key=name, system_name=name, normalized_name=name, domain="B",
                                review_domain="B", **({"owner_username": owner} if index == 2 else {}))
                db.add(system)
                db.flush()
                run = ReviewRun(system_id=system.id, run_no=1, domain_run_no=1, review_type="full",
                    status="failed", domain="B", review_domain="B", result_message="test", system_name=name,
                    merged_report_json='{"summary":{},"check_results":[]}', raw_report_json="{}")
                db.add(run)
                db.flush()
                system.latest_run_id = run.id
                db.add(ReviewTask(task_type="new_full", system_id=system.id, review_run_id=run.id,
                    status="succeeded", source_file_name=name, source_file_path="test", source_file_size=1,
                    submitted_by="member"))
                db.add(ReviewUpload(id=owner, task_type="existing_full", system_id=system.id, file_name="test.zip",
                                    file_size=1, submitted_by=owner))
            for name in ("admin", "member"):
                db.add(ReviewTask(task_type="new_full", status="failed", source_file_name=name + "-orphan",
                                  source_file_path="test", source_file_size=1, submitted_by=name))
            contact = AddressBookContact(name="测试人员", email="shared@example.org")
            db.add(contact)
            db.flush()
            db.add(SystemContact(system_id=1, address_book_contact_id=contact.id, email=contact.email))
        def client():
            return TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}, client=("127.0.0.1", 8091))
        with client() as admin, client() as member:
            assert admin.post("/api/auth/login", json={"username":"admin","password":"Admin123"}).status_code == 200
            assert admin.post("/api/accounts", json={"username":"member","password":"Member123",
                                                     "confirm_password":"Member123"}).status_code == 201
            assert member.post("/api/auth/login", json={"username":"member","password":"Member123"}).status_code == 200
            yield factory, admin, member
    finally:
        engine.dispose()
        with local.connect() as conn:
            conn.exec_driver_sql(f'DROP DATABASE "{database}" WITH (FORCE)')
        local.dispose()


def test_scope_grants_and_revocation(platform):
    factory, admin, member = platform
    def systems(client):
        response = client.get("/api/systems")
        assert response.status_code == 200, response.text
        return [row["id"] for row in response.json()["items"]]
    assert sorted(systems(admin)) == [1, 2]
    assert systems(member) == [2]
    assert member.get("/api/systems", headers={"X-Review-Account":"admin"}).status_code == 401
    assert member.get("/api/milestones").json()["total"] == 2
    entries = member.get("/api/review-tasks?recent=true").json()["items"]
    assert {item["source_file_name"] for item in entries} == {"member-system", "member-orphan"}
    for path in ("review-tasks/1", "review-uploads/admin", "review-runs/1", "review-runs/1/raw",
                 "review-runs/1/report.pdf", "review-runs/1/report.xlsx", "systems/1/contacts",
                 "systems/1/runs", "systems/1/milestones", "systems/1/extractions",
                 "asset-ledger/sync-status/1/B", "asset-ledger/systems/1/domains/B/tables"):
        denied = member.get("/api/" + path)
        assert denied.status_code == 404, (path, denied.status_code, denied.text[:150])
    assert member.get("/api/review-runs/2").status_code == 200
    assert member.get("/api/asset-ledger/history").status_code == 200
    listing = member.get("/api/address-book/contacts").json()["items"]
    assert len(listing) == 1 and not listing[0]["systems"]
    assert member.put("/api/address-book/contacts/1", json={"enabled":False, **{
        key:listing[0][key] for key in ("version", "impact_version")}}).status_code == 403
    assert member.get("/api/accounts").status_code == 403
    access = {"enabled": True, "version": 0, "system_ids": [1]}
    assert member.put("/api/accounts/member", json=access).status_code == 403
    assert admin.put("/api/accounts/admin", json=access).status_code == 403
    assert admin.put("/api/accounts/member", json=access).status_code == 200
    assert admin.put("/api/accounts/member", json=access).status_code == 409
    assert sorted(systems(member)) == [1, 2]
    assert member.get("/api/review-tasks/1").status_code == 200
    with factory() as db:
        _check_submitter_access(db, db.get(ReviewTask, 1))
    assert member.get("/api/review-uploads/admin").status_code == 404
    assert member.put("/api/systems/1/alias", json={"alias":"授权维护"}).status_code == 200
    assert admin.put("/api/accounts/member", json={**access,"version":1,"system_ids":[]}).status_code == 200
    assert systems(member) == [2]
    assert member.get("/api/review-tasks/1").status_code == 404
    assert member.put("/api/systems/1/alias", json={"alias":"越权"}).status_code == 404
    with factory() as db, pytest.raises(ReviewTaskRunError, match="授权已取消"):
        _check_submitter_access(db, db.get(ReviewTask, 1))
    with request_scope(service=True), factory() as db:
        assert db.scalars(select(System.id)).all() == [1]
        assert db.get(System, 1).system_alias == "授权维护"
        assert db.get(ReviewRun, 2) is None
    assert admin.put("/api/accounts/member", json={**access, "version":2,"enabled":False}).status_code == 200
    assert member.get("/api/systems").status_code == 401
    assert member.post("/api/auth/login", json={"username":"member","password":"Member123"}).status_code == 401
    assert admin.get("/api/accounts").status_code == 200
    with factory() as db, pytest.raises(ReviewTaskRunError, match="已停用"):
        _check_submitter_access(db, db.get(ReviewTask, 2))


def test_worker_creates_system_for_original_submitter(platform):
    factory, admin, member = platform
    payload = {"contacts": directory_selection(factory)}
    with request_scope("member"), factory() as db:
        task = create_review_task(db, task_type="new_full", request_payload=payload,
            system_id=None, base_run_id=None, requested_review_domain="B", system_name="新建系统",
            source_file_name="材料.zip", source_file_path="材料.zip", source_file_size=3)
        assert task.submitted_by == "member"
        task.status = "running"
        db.commit()
        item = TaskInput(task.id, task.task_type, None, None, "材料.zip", 3, Path("材料.zip"), payload,
                         requested_domain=task.requested_domain, requested_review_domain=task.requested_review_domain,
                         requested_system_name=task.requested_system_name, material_domain_action=task.material_domain_action)
    report = {"system_name": "新建系统", **category_fields("B"),
              "summary": {"total": 1, "passed": 1, "failed": 0, "average_score": 100, "coverage_rate": 1},
              "check_results": [{"item_name": "资产配置管理", "pass": True, "score": 100}]}
    run, _, sid = _persist_result(factory, item, {"report": report, "extractions": {}})
    with factory() as db:
        assert db.get(System, sid).owner_username == "member"
    with request_scope("another"), factory() as db:
        assert db.get(System, sid) is None and db.get(ReviewRun, run) is None
    for client in (admin, member):
        assert client.get(f"/api/review-runs/{run}").status_code == 200


def test_masking_and_read_only(platform):
    _, admin, member = platform
    assert "hidden.example" in admin.get("/api/settings").text
    payload = member.get("/api/settings")
    assert payload.json()["read_only"] and "********" in payload.text
    assert ".example" not in payload.text and "secret-token" not in payload.text
    address, key, model = payload.json()["groups"][0]["fields"]
    assert address["source"] == "page" and address["apply_action"] == "live" and address["pending"]
    assert address["masked"] and key["masked"] and key["secret_configured"]
    assert model["value"] == "sample-model" and not model["masked"]
    assert all(k not in payload.text for k in ("file_value", "next_value", "sensitive"))
    for method, suffix in (("GET","history"),("GET","asset-handoff"),("POST","asset-handoff/generate"),
                           ("PUT","asset-handoff"),("PATCH","groups/review_ai"),("POST","reload-env"),
                           ("GET","reading-capabilities"), ("POST","groups/document_tools/test")):
        assert member.request(method, "/api/settings/" + suffix).status_code == 403
