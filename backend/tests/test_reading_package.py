import io
import json
import zipfile

import pytest
from test_document_service_client import REQUEST_ID, TOKEN, error, response, service, values
from services import reading_package as reading
from services.document_service_client import DocumentServiceError


def sample(extra=None):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as package:
        package.writestr("manifest.json", json.dumps({
            "format": "txt", "protocol_version": "1.0", "status": "complete", "request_id": REQUEST_ID,
            "blocks": [{"type": "text", "text": "ok"}], "assets": [], "occurrences": [], "sheets": [], "warnings": [],
        }))
        package.writestr("document.md", "ok")
        package.writestr("assets/", "")
        if extra:
            package.writestr(extra, "bad")
    return out.getvalue()


def test_authenticated_package(tmp_path):
    path = tmp_path / "test.txt"
    path.write_text("ok")
    caps = {"protocol_version": "1.0", "request_id": REQUEST_ID, "formats": ["txt"], "limits": {}, "codecs": {}}
    with service(response(caps), response(sample(), media_type="application/zip")) as (endpoint, calls):
        data, rid = reading.read(path, values(endpoint), 8)
        assert rid == REQUEST_ID and zipfile.is_zipfile(io.BytesIO(data))
        assert calls[0].headers["Authorization"] == "Bearer " + TOKEN
        assert json.loads(calls[1].files[1][2])["images"]["mode"] == "off"


def test_fallback_is_explicit(tmp_path):
    with service(response(b"", 404, media_type="text/plain"), error("UNAUTHORIZED", 401)) as (endpoint, calls):
        assert reading.read(tmp_path / "test.txt", values(endpoint), 8) is None
        with pytest.raises(DocumentServiceError, match="UNAUTHORIZED"):
            reading.read(tmp_path / "test.txt", values(endpoint), 8)
        assert all(not c.files for c in calls)


def test_package_bound_to_source():
    for name, kind, rid in [("../bad", "txt", REQUEST_ID), (None, "pdf", REQUEST_ID), (None, "txt", "f"*32)]:
        with pytest.raises(ValueError):
            reading.verified_package(sample(name), kind, rid)


def test_instance_limits():
    caps = {"limits": {"reading_rows": 500, "reading_columns": 200, "reading_image_count": 8}}
    opt = reading.options_for("xlsx", {"READING_BREAKS": False, "READING_COLUMNS": 100}, caps)
    assert opt["xlsx"]["maxRowsPerSheet"] == 500
    assert opt["xlsx"]["maxColumnsPerSheet"] == 100
    assert opt["xlsx"]["lineBreaks"] == "space"
    assert opt["images"]["maxCount"] == 8
    assert "docx" not in opt and "pdf" not in opt
