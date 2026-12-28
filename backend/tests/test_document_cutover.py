"""Exercise the upgrade against a private PostgreSQL database."""
import json

import pytest
from alembic import command
from sqlalchemy import select

from test_document_service_settings import (
    DOCUMENT_CREDENTIAL, HEADERS, KEY, ROOT, TOKEN_FIELD, URL_FIELD, SettingsRuntime,
    _changes, _group, _set, app, groups, sessions, store,
)
from db.schema import migration_config, upgrade_schema
from services.runtime_settings.catalog import FIELDS


ENCODING = "ZIP_FILENAME_ENCODING"
RETIRED = {
    "LIBREOFFICE_PATH", "ANTIWORD_PATH", "ANTIWORD_MAP",
    "OFFICE_AUTOMATION_ENABLED", "OFFICE_AUTOMATION_TIMEOUT",
}


def _transition(connection, down=False):
    config = migration_config()
    config.attributes["connection"] = connection
    if down:
        command.downgrade(config, "20261212_01")
    else:
        command.upgrade(config, "20261212_02")


def test_new_catalog():
    assert FIELDS.keys().isdisjoint(RETIRED | {"MATERIAL_PRIVACY_REDACTION_ENABLED"})
    reading = {
        "READING_ENABLED", "READING_IMAGES", "READING_EDGE", "READING_QUALITY",
        "READING_COUNT", "READING_DEDUP", "READING_WORD_HEADERS", "READING_PDF_DPI",
        "READING_PDF_PAGES", "READING_ROWS", "READING_COLUMNS", "READING_BREAKS", "READING_FORMAT",
    }
    document = {key for key, field in FIELDS.items() if field.group == "document_tools"}
    assert document == {URL_FIELD, TOKEN_FIELD} | reading
    assert {key for key in document if FIELDS[key].secret} == {TOKEN_FIELD}
    assert FIELDS[ENCODING].group == "review"


# Start at the reversible boundary. The later search retirement explicitly forbids downgrade.
@pytest.mark.parametrize("sessions", ["20261212_01"], indirect=True)
@pytest.mark.parametrize("existing", [None, {}, {ENCODING: "big5"}])
def test_encoding_cutover_is_atomic_and_preserves_bindings(sessions, request, tmp_path, existing):
    engine = sessions.kw["bind"]
    service = "http://document-service:8000"
    credential = store.encrypt_value(DOCUMENT_CREDENTIAL, json.dumps({"url": service, "token": "web-test-token"}), KEY)
    old = {URL_FIELD: service, ENCODING: "gb18030", **dict.fromkeys(RETIRED, "retired")}
    with engine.begin() as connection:
        connection.execute(groups.insert().values(key="document_tools", version=3, values_json=old,
                                                  secrets_json={TOKEN_FIELD: credential}))
        if existing is not None:
            connection.execute(groups.insert().values(key="review", version=5,
                                                      values_json={"MAX_TEXT_LENGTH": 3500, **existing}, secrets_json={}))
    with engine.connect() as connection:
        with connection.begin() as transaction:
            _transition(connection)
            transaction.rollback()
        assert connection.scalar(select(groups.c.values_json).where(groups.c.key == "document_tools")) == old
    with engine.begin() as connection:
        _transition(connection)
    with sessions() as db:
        rows = store.load_groups(db)
    assert rows["document_tools"]["version"] == 4
    assert rows["document_tools"]["values_json"] == {URL_FIELD: service}
    assert rows["document_tools"]["secrets_json"] == {TOKEN_FIELD: credential}
    assert rows["review"]["version"] == (1 if existing is None else 5 if existing else 6)
    expected = "big5" if existing else "gb18030"
    assert rows["review"]["values_json"][ENCODING] == expected
    if existing is not None:
        assert rows["review"]["values_json"]["MAX_TEXT_LENGTH"] == 3500
    # Exercise the historical boundary before starting the current authentication layer.
    with engine.begin() as connection:
        _transition(connection, down=True)
        assert connection.scalar(select(groups.c.values_json).where(groups.c.key == "document_tools"))[ENCODING] == expected
        _transition(connection)
    # A restored file setting must also stay absent when downgrading.
    with engine.connect() as connection, connection.begin() as tx:
        values = dict(rows["review"]["values_json"])
        values.pop(ENCODING)
        connection.execute(groups.update().where(groups.c.key == "review").values(values_json=values))
        _transition(connection, down=True)
        assert ENCODING not in connection.scalar(select(groups.c.values_json).where(groups.c.key == "document_tools"))
        tx.rollback()
    upgrade_schema(engine)
    upgrade_schema(engine)
    application, client = request.getfixturevalue("app")
    path = tmp_path / ".env"
    path.write_text("ZIP_FILENAME_ENCODING=utf-8\n", encoding="utf8")
    process = {"SETTINGS_ENCRYPTION_KEY": KEY}
    runtime = SettingsRuntime(sessions, path, process)
    application.state.runtime_settings = runtime
    assert runtime.live()[TOKEN_FIELD] == "web-test-token"
    assert runtime.live()[ENCODING] == expected
    assert SettingsRuntime(sessions, path, {**process, ENCODING: "gbk"}).live()[ENCODING] == "gbk"
    saved = client.get(ROOT)
    doc = _group(saved)
    review = next(group for group in saved.json()["groups"] if group["key"] == "review")
    for key in RETIRED | {ENCODING}:
        response = client.patch(ROOT + "/groups/document_tools", headers=HEADERS, json=_changes(doc, {key: _set("bad")}))
        assert response.status_code == 422
    url = ROOT + "/groups/review"
    assert client.patch(url, headers=HEADERS, json=_changes(review, {ENCODING: _set("invalid!!")})).status_code == 422
    restore = _changes(review, {ENCODING: {"action": "restore_file"}})
    assert client.patch(url, headers=HEADERS, json=restore).status_code == 200
    assert client.patch(url, headers=HEADERS, json=restore).status_code == 409
    assert SettingsRuntime(sessions, path, process).live()[ENCODING] == "utf-8"
