"""Partner material isolation, version binding and archive approval."""
import hashlib
import json
import sys
import zipfile
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from db.models import Base, ReviewItem, ReviewRun, ReviewTask, System
from services import integration_materials as materials, source_evidence
from services.integration_privacy import unbind_id


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.setattr(source_evidence, "UPLOAD_DIR", tmp_path)
    monkeypatch.setattr(source_evidence, "EVIDENCE_MARKDOWN_ENABLED", True)
    monkeypatch.delenv(materials._APPROVALS, raising=False)
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine, expire_on_commit=False) as session:
        session.add(System(id=1, system_name="测试系统", normalized_name="测试系统", system_key="demo", domain="B"))
        yield session
    engine.dispose()


def review(db, files, *, no=1, base=None, domain="B", fields=None):
    name = "统一服务台"
    if fields is None:
        fields = {
            "指标": {"source": "note.txt", "evidence": "CPU load", "value": 0},
            "负责人": {"source": "note.txt", "evidence": "Alex", "value": "Alex"},
            "状态": {"source": "note.txt", "evidence": "Alex", "value": "Alex"},
        }
    data = {"item_name": name, "fields": fields}
    report = json.dumps({"check_results": [data]})
    run = ReviewRun(id=no, system_id=1, run_no=no, review_type="recheck" if base else "full",
                    status="passed", result_message="ok", domain=domain, review_domain=domain,
                    system_name="测试系统", raw_report_json=report, merged_report_json=report)
    item = ReviewItem(id=no, run_id=no, system_id=1, item_name=name, raw_item_json=json.dumps(data))
    archive = source_evidence.UPLOAD_DIR / f"source-{no}.zip"
    with zipfile.ZipFile(archive, "w") as target:
        for key, content in files.items():
            target.writestr(f"系统/{no}.{name}/{key}", content)
    task = ReviewTask(task_type="recheck" if base else "new_full", status="succeeded",
                      system_id=1, review_run_id=no, base_run_id=base,
                      source_file_name=archive.name, source_file_path=archive.name,
                      source_file_size=archive.stat().st_size)
    db.add_all([run, item, task])
    db.commit()
    return run, item


def approve(monkeypatch, *values):
    monkeypatch.setenv(materials._APPROVALS, ",".join(hashlib.sha256(v).hexdigest() for v in values))


def key(row):
    return unbind_id("material", row["source_id"])[1]


def test_unapproved_lists_only_technical_evidence_and_caches_archive(db):
    run, item = review(db, {"note.txt": b"private note", "联系人手机号.txt": b"contact list"})
    second = ReviewItem(system_id=1, run_id=run.id, item_name="监控服务", raw_item_json="{}")
    db.add(second)
    db.commit()
    with patch.object(materials.material_archive, "_read_member", side_effect=AssertionError), \
            patch.object(materials.item_materials, "_catalog", wraps=materials.item_materials._catalog) as catalog:
        quotes, rows = materials.sources(db, run, item)
        assert materials.sources(db, run, second) == ([], [])
        assert catalog.call_count == 1
    assert quotes[0]["value"] == 0
    assert quotes[0]["evidence"] == "CPU load"
    assert len(rows) == 2
    assert all(row["markdown_status"] == "restricted" and "source_id" not in row for row in rows)
    response = json.dumps([quotes, rows], ensure_ascii=False)
    assert all(word not in response for word in ("Alex", "负责人", "联系人", "note.txt", "private note", "source-1"))


def test_approved_markdown_is_pinned_to_exact_bytes_and_rechecked(db, monkeypatch):
    run, item = review(db, {"note.txt": b"approved", "other.txt": b"hidden", "密码.txt": b"approved"})
    approve(monkeypatch, b"approved")
    quotes, rows = materials.sources(db, run, item)
    visible, = [row for row in rows if "source_id" in row]
    assert visible["referenced"]
    assert visible["preview_status"] == "unsupported_format"
    assert visible["markdown_status"] == "available"
    token = key(quotes[0])
    assert token != key(visible)
    original = source_evidence.UPLOAD_DIR / "source-1.zip"

    def render(source, deadline, cancelled, authorize):
        authorize()
        assert source.archive != original
        with zipfile.ZipFile(original, "w") as target:
            target.writestr("系统/1.统一服务台/note.txt", b"replacement")
        with zipfile.ZipFile(source.archive) as copied:
            assert copied.namelist() == ["material.txt"]
            assert copied.read(source.path) == b"approved"
        return {"markdown": "任意内容\n联系方式 13800138000", "warnings": [], "format": "txt", "request_id": "private"}

    monkeypatch.setattr(materials.evidence_markdown, "read_in_worker", render)
    checks = []
    result = materials.read(db, run, token, "markdown", authorize=lambda: checks.append(True))
    assert len(checks) >= 3
    assert "任意内容" in result["markdown"] and "13800138000" not in result["markdown"]
    assert "request_id" not in result
    with pytest.raises(HTTPException) as changed:
        materials.read(db, run, token, "markdown")
    assert changed.value.status_code == 404


def test_comparison_requires_both_approvals_and_a_valid_chain(db, monkeypatch):
    from config import settings_scope
    from test_document_service_client import service, response, parsed, values

    review(db, {"note.txt": b"old"})
    run, item = review(db, {"note.txt": b"new"}, no=2, base=1)
    approve(monkeypatch, b"new")
    _, rows = materials.sources(db, run, item)
    assert not rows[0]["can_compare"]
    token = key(rows[0])
    with pytest.raises(HTTPException) as error:
        materials.read(db, run, token, "comparison")
    assert error.value.status_code == 409
    approve(monkeypatch, b"old", b"new")
    assert materials.sources(db, run, item)[1][0]["can_compare"]

    def reply(text):
        return response(parsed("txt", text, [{"type": "text", "text": text, "source_location": {
            "origin": "original", "line_number": 1,
        }}], markdown=text))

    def check():
        assert not db.in_transaction()

    with service(reply("old"), reply("new")) as (endpoint, requests), settings_scope(values(endpoint)):
        delta = materials.read(db, run, token, "comparison", authorize=check)
        assert [r.files[0][2] for r in requests] == [b"old", b"new"]
    assert delta["lines"] == [[1, None, "old"], [None, 1, "new"]]
    assert delta["previous_run_no"] == 1 and delta["source_run_no"] == 2
    db.get(ReviewRun, 1).review_domain = "M"
    db.commit()
    with pytest.raises(HTTPException) as denied:
        materials.read(db, run, token, "comparison")
    assert denied.value.status_code == 409
    assert not any("source_id" in r for r in materials.sources(db, run, item)[1])


def test_invalid_item_run_scope_approval_and_disabled_markdown(db, monkeypatch):
    run, item = review(db, {"note.txt": b"marked"})
    other, other_item = review(db, {"note.txt": b"marked"}, no=2, domain="S")
    approve(monkeypatch, b"marked")
    assert materials.sources(db, run, other_item) == ([], [])
    token = key(materials.sources(db, run, item)[1][0])
    for target, resource in ((other, token), (run, "../note.txt"), (run, "1:mat_fake")):
        with pytest.raises(HTTPException) as denied:
            materials.read(db, target, resource, "markdown")
        assert denied.value.status_code == 404
    monkeypatch.setenv(materials._APPROVALS, "unrecognized,*")
    with pytest.raises(HTTPException) as revoked:
        materials.read(db, run, token, "markdown")
    assert revoked.value.status_code == 409
    monkeypatch.setattr(source_evidence, "EVIDENCE_MARKDOWN_ENABLED", False)
    with pytest.raises(HTTPException) as disabled:
        materials.read(db, run, token, "markdown")
    assert disabled.value.status_code == 404


def test_ambiguous_evidence_cannot_borrow_another_fields_exact_match(db, monkeypatch):
    fields = {
        "精确来源": {"source": "a/note.txt", "evidence": "CPU load"},
        "仅有同名来源": {"source": "note.txt", "evidence": "CPU load"},
    }
    run, item = review(db, {"a/note.txt": b"CPU load", "b/note.txt": b"CPU load"}, fields=fields)
    approve(monkeypatch, b"CPU load")
    quotes, rows = materials.sources(db, run, item)
    assert len(rows) == 2 and all("source_id" in row for row in rows)
    assert "source_id" in quotes[0] and "source_id" not in quotes[1]
    forged = key(quotes[0]).rsplit(":", 1)[0] + ":" + quotes[1]["evidence_id"]
    with pytest.raises(HTTPException) as denied:
        materials.read(db, run, forged, "markdown")
    assert denied.value.status_code == 409


def test_pdf_is_a_rebuilt_view_without_metadata_or_attachments(db, monkeypatch):
    fitz = source_evidence.fitz
    with fitz.open() as doc:
        doc.new_page().insert_text((72, 72), "CPU load")
        doc.set_metadata({"author": "testing author"})
        doc.embfile_add("original.txt", b"private")
        content = doc.tobytes()
    fields = {"指标": {"source": "report.pdf", "evidence": "CPU load", "value": 0}}
    run, item = review(db, {"report.pdf": content}, fields=fields)
    approve(monkeypatch, content)
    quote = materials.sources(db, run, item)[0][0]
    response = materials.read(db, run, key(quote), "pdf")
    assert response.media_type == "application/pdf"
    assert response.headers["x-evidence-preview-status"] == "ready"
    assert response.body != content
    with fitz.open(stream=response.body, filetype="pdf") as doc:
        assert not doc.metadata.get("author") and not doc.embfile_count()
        assert doc[0].get_images()


def test_partner_direct_query_to_material_and_revocation(db, monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from auth_router import AuthenticationMiddleware
    from integration_detail_router import router
    from services import integration_queries

    review(db, {"note.txt": b"approved"})
    approve(monkeypatch, b"approved")
    first, second = "X" * 43, "Y" * 43
    for name, value in {
        "TOKENS": f"{first},{second}", "SYSTEM_IDS": "1", "DOMAINS": "B",
        "CIDRS": "10.0.0.0/8", "DETAIL_ENABLED": "true",
        "DETAIL_TOKEN_SHA256": hashlib.sha256(first.encode()).hexdigest(),
    }.items():
        monkeypatch.setenv("AUTH_REVIEW_READ_" + name, value)
    sessions = sessionmaker(db.get_bind())
    monkeypatch.setattr(integration_queries, "SessionLocal", sessions)
    app = FastAPI()
    app.include_router(router, prefix="/api")
    app.add_middleware(AuthenticationMiddleware, session_factory=sessions)
    with TestClient(app, base_url="http://platform.example", client=("10.2.2.2", 50000)) as client:
        client.headers["Authorization"] = f"Bearer {first}"
        result = client.get("/api/integration/v1/reviews?system_id=1")
        assert result.status_code == 200
        check = result.json()["items"][0]["checks"][0]
        path = "/api/integration/v1/materials/" + check["materials"][0]["source_id"]
        assert client.get(path, headers={"Authorization": f"Bearer {second}"}).status_code == 403
        with patch.object(materials.evidence_markdown, "read_in_worker", return_value={
            "markdown": "CPU load", "format": "txt", "warnings": [],
        }):
            result = client.get(path)
            assert result.status_code == 200 and result.json()["markdown"] == "CPU load"
            assert result.headers["Cache-Control"] == "no-store"
            monkeypatch.delenv(materials._APPROVALS)
            assert client.get(path).status_code == 409
