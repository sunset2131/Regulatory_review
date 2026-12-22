"""Tests for the selected partner, including older integration routes."""
import hashlib
import json
import sys
from pathlib import Path

import pytest
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import integration_router
from auth_router import AuthenticationMiddleware
from db.models import Base, ReviewItem, ReviewRun, System
from services.integration_privacy import bind_id, clean, collect_private_values, restricted, unbind_id


PARTNER = "fixture-partner-" * 3
OTHER = "fixture-other-" * 3
BASE = "/api/integration/v1/"


def auth(token=PARTNER):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def client(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    sessions = sessionmaker(engine)
    Base.metadata.create_all(engine, tables=[System.__table__, ReviewRun.__table__, ReviewItem.__table__])
    with sessions.begin() as db:
        for number, domain in enumerate(("B", "M"), 1):
            db.add(System(id=number, system_key=domain, system_name=domain, system_alias="联系人：王五",
                          normalized_name=domain, domain=domain, review_domain=domain))
            db.add(ReviewRun(id=number, system_id=number, run_no=1, review_type="full", status="passed",
                             result_message="ok", domain=domain, review_domain=domain, system_name=domain,
                             merged_report_json="{}", raw_report_json="{}"))
    monkeypatch.setattr(integration_router, "SessionLocal", sessions)
    app = FastAPI()
    app.include_router(integration_router.router, prefix="/api")
    app.add_middleware(AuthenticationMiddleware, session_factory=sessions)

    @app.get(BASE + "{path:path}")
    def echo(request: Request):
        scope = request.state.integration_scope
        return {"privacy": scope["privacy"], "detail": scope["detail"]}

    monkeypatch.setenv("AUTH_REVIEW_READ_TOKENS", OTHER + "," + PARTNER)
    monkeypatch.setenv("AUTH_REVIEW_READ_SYSTEM_IDS", "*")
    monkeypatch.setenv("AUTH_REVIEW_READ_DOMAINS", "B")
    monkeypatch.setenv("AUTH_REVIEW_READ_CIDRS", "10.0.0.0/8")
    monkeypatch.setenv("AUTH_REVIEW_READ_DETAIL_TOKEN_SHA256", hashlib.sha256(PARTNER.encode()).hexdigest())
    monkeypatch.setenv("AUTH_REVIEW_READ_DETAIL_ENABLED", "true")
    with TestClient(app, base_url="https://example.invalid", client=("10.2.3.4", 12000)) as tc:
        yield tc
    engine.dispose()


def test_only_selected_token_can_use_the_seven_extended_get_routes(client):
    for path in ("reviews", "materials/id_1-a=", "topology/id_2", "extractions",
                 "monitor-commands", "assets/history", "progress"):
        response = client.get(BASE + path, headers=auth())
        assert response.json() == {"privacy": True, "detail": True}
        assert response.headers["cache-control"] == "no-store"
        assert client.get(BASE + path, headers=auth(OTHER)).status_code == 403
    for path in ("reviews/report.pdf", "report.xlsx", "materials/id/more", "progress/"):
        assert client.get(BASE + path, headers=auth()).status_code == 403
    assert client.get(BASE + "reviews").status_code == 401
    assert client.post(BASE + "reviews", headers=auth()).status_code == 403
    assert client.delete(BASE + "progress", headers=auth()).status_code == 403


def test_extension_off_keeps_old_privacy_and_invalid_configuration_is_closed(client, monkeypatch):
    monkeypatch.setenv("AUTH_REVIEW_READ_DETAIL_ENABLED", "false")
    assert client.get(BASE + "reviews", headers=auth()).status_code == 403
    response = client.get(BASE + "systems", headers=auth())
    assert response.json()["total"] == 1 and "王五" not in response.text
    assert client.get(BASE + "systems/2", headers=auth()).status_code == 404
    assert client.get(BASE + "systems", headers=auth(OTHER)).json()["total"] == 2
    monkeypatch.setenv("AUTH_REVIEW_READ_DETAIL_ENABLED", "true")
    for fingerprint in ("", "*", "not-hex", "无效", "abc" * 22):
        monkeypatch.setenv("AUTH_REVIEW_READ_DETAIL_TOKEN_SHA256", fingerprint)
        assert client.get(BASE + "reviews", headers=auth()).status_code == 403


def test_shared_write_credential_is_rejected_in_both_directions(client, monkeypatch):
    monkeypatch.setenv("AUTH_ASSET_LEDGER_TOKEN", PARTNER)
    assert client.get(BASE + "reviews", headers=auth()).status_code == 403
    write = "/api/asset-ledger/systems/1/domains/B/tables/k8s_service/records"
    assert client.post(write, headers=auth()).status_code == 403


def test_clean_preserves_technical_values_and_removes_person_also_from_sibling_text():
    data = {
        "fields": {"联系人": {"value": ["王五", "李四"]}, "CPU": {"value": [0, False, "8核"]}},
        "other": [{"field_name": "接口人", "value": "Alex"}, {"field_name": "阈值", "value": 0}],
        "notes": "CPU 80%\n王五负责\n李四.docx\nAlex\n+86 138 0000 0000\n010-12345678\nabc@example.test\n密码: hidden",
        "extra": {"accessToken": "private", "hardware_vendor_contact": "小明"},
        "details": [{"owner": "张三", "remarks": "张三"}],
    }
    result = clean(data)
    assert result["fields"] == {"CPU": {"value": [0, False, "8核"]}}
    assert result["other"] == [{"field_name": "阈值", "value": 0}]
    assert "CPU 80%" in result["notes"]
    encoded = json.dumps(result, ensure_ascii=False)
    for fragment in ("王五", "李四", "Alex", "138", "12345678", "abc@", "private", "hidden", "小明", "张三"):
        assert fragment not in encoded
    assert "小明" not in clean("小明", private_values=collect_private_values(data))


def test_private_columns_and_keyword_count_use_identical_visibility_rules():
    for label in ("owner", "hardware_vendor_contact", "ownerEmail", "联系电话", "厂商名-负责人&电话&邮箱",
                  "运营维护人员", "部门主管", "DBA", "os_vendor_contact", "口令", "私钥文件路径"):
        assert restricted(label)
    for code, key in (("k8s_service", "owner"), ("physical_host", "hardware_vendor_contact")):
        assert key not in dict(integration_router._visible_table("B", code, privacy=True)[1]).values()
    engine = create_engine("sqlite://")
    with sessionmaker(engine).begin() as db:
        db.execute(text("CREATE TABLE testrows (id integer, remarks text, owner text)"))
        db.execute(text("INSERT INTO testrows VALUES (1, '王五', '王五'), (2, 'CPU 8', NULL), (3, 'CPU 4', NULL)"))
        query = ("SELECT *, 1 AS version, 1 AS source_row_number, 1 AS source_run_id, "
                 "'sheet' AS source_sheet, NULL AS updated_at FROM testrows WHERE 1=1")
        search = integration_router._private_search
        assert search(db, query, {"limit": 1, "offset": 0}, ["remarks"], "王五") == ([], 0)
        rows, total = search(db, query, {"limit": 1, "offset": 1}, ["remarks"], "cpu")
        assert total == 2 and rows[0]["record_id"] == 3
    engine.dispose()


def test_resources_are_opaque_bound_to_kind_and_fail_closed(monkeypatch):
    monkeypatch.delenv("SETTINGS_ENCRYPTION_KEY", raising=False)
    opaque = bind_id("material", 123, "private-file-id")
    assert "private-file-id" not in opaque
    assert unbind_id("material", opaque) == (123, "private-file-id")
    assert clean({"source_id": opaque}, private_values=[opaque[:5]])["source_id"] == opaque
    assert clean({"source_id": "untrusted"})["source_id"] != "untrusted"
    for kind, value in (("image", opaque), ("material", opaque + "!"), ("material", "abc"),
                        ("material", "xxx" + opaque[3:]), ("cursor", "")):
        with pytest.raises(HTTPException) as error:
            unbind_id(kind, value)
        assert error.value.status_code == 404
    monkeypatch.setenv("SETTINGS_ENCRYPTION_KEY", "independent-test-key")
    with pytest.raises(HTTPException):
        unbind_id("material", opaque)
    assert unbind_id("cursor", bind_id("cursor", 1, "page")) == (1, "page")
