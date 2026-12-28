"""HTTP coverage for the private directory, versioned owner groups and legacy recovery."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import address_book_router
import db.init_db as init_db_module
import main
from auth_router import COOKIE
from db.models import AddressBookContact, Base, ReviewNotification, ReviewRun, System, SystemContact, SystemContactConversion
from services.contact_service import get_enabled_contacts


PERSON = {"name": "欧阳明", "email": "owner@example.invalid", "phone": "13956781234"}


def versions(contact):
    return {key: contact[key] for key in ("version", "impact_version")}


def selection(contact, enabled=True):
    return {"address_book_contact_id": contact["id"], "address_book_version": contact["version"], "enabled": enabled}


class AddressBookTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.path = Path(self.directory.name) / "contacts.db"
        self.engine = create_engine(f"sqlite:///{self.path.as_posix()}", connect_args={"check_same_thread": False})
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(self.engine, expire_on_commit=False, autoflush=False)
        self.actor = SimpleNamespace(username="operator", limited=False, digest="local")
        for target in (patch.object(address_book_router, "SessionLocal", self.Session),
                       patch.object(main, "SessionLocal", self.Session),
                       patch("services.authentication.read_session", return_value=self.actor)):
            target.start()
            self.addCleanup(target.stop)
        self.client = TestClient(main.app, base_url="https://testserver",
                                 headers={"Origin": "https://testserver"}, cookies={COOKIE: "test-only"})
        self.url = "/api/address-book/contacts"
        with self.Session.begin() as db:
            system = System(owner_username="operator", system_key="owner", system_name="测试系统", system_alias="交易平台", normalized_name="测试系统", domain="B")
            db.add(system)
            db.flush()
            self.system_id = system.id
            from db.models import SystemGrant
            db.add(SystemGrant(username="reviewer", system_id=system.id))
        self.group = f"/api/systems/{self.system_id}/contacts"

    def tearDown(self):
        self.client.close()
        self.engine.dispose()
        self.directory.cleanup()

    def create(self, **fields):
        response = self.client.post(self.url, json={**PERSON, **fields})
        self.assertEqual(response.status_code, 201)
        return response.json()

    def assert_error(self, response, status, code):
        self.assertEqual(response.status_code, status)
        self.assertEqual(response.json()["detail"]["code"], code)
        self.assertTrue(response.json()["detail"]["message"])
        self.assertNotIn(PERSON["email"], response.text)
        self.assertNotIn(PERSON["phone"], response.text)

    def test_admin_session_required_for_every_new_route(self):
        self.client.cookies.clear()
        token = "asset-ledger-token-for-unit-tests-only"
        with patch.dict(os.environ, {"AUTH_ASSET_LEDGER_TOKEN": token, "AUTH_INTEGRATION_READ_TOKEN": ""}):
            for method, path in (("get", self.url), ("get", self.url + "/legacy-preview"),
                                 ("post", self.url + "/validate"), ("get", self.group),
                                 ("put", self.group), ("post", self.group + "/restore-legacy")):
                self.assertEqual(self.client.request(method, path).status_code, 401)
                self.assertEqual(self.client.request(method, path, headers={"Authorization": f"Bearer {token}"}).status_code, 403)

    def test_directory_crud_versions_and_reused_id_cannot_revalidate_an_old_selection(self):
        saved = self.create(name=" 欧阳明 ", email=" OWNER@EXAMPLE.INVALID ", phone=" 13956781234 ")
        self.assertEqual({key: saved[key] for key in PERSON}, PERSON)
        self.assertNotIn("role", saved)
        self.assertTrue(saved["selectable"])
        self.assertEqual((saved["systems"], saved["issues"], saved["warnings"]), ([], [], []))
        self.assertTrue(saved["created_at"].endswith("Z"))
        detail = f"{self.url}/{saved['id']}"
        self.assertEqual(self.client.get(detail).json(), saved)
        self.assert_error(self.client.put(detail, json={"enabled": False}), 400, "CONTACT_INVALID")
        self.assert_error(self.client.delete(detail), 400, "CONTACT_INVALID")
        repeated = [*versions(saved).items(), ("version", saved["version"])]
        self.assert_error(self.client.delete(detail, params=repeated), 400, "CONTACT_INVALID")
        updated = self.client.put(detail, json={**versions(saved), "enabled": False}).json()
        self.assertNotEqual(updated["version"], saved["version"])
        self.assertFalse(updated["selectable"])
        self.assertEqual(updated["name"], PERSON["name"])
        self.assert_error(self.client.put(detail, json={**versions(saved), "enabled": True}), 409, "CONTACT_VERSION_STALE")
        self.assert_error(self.client.delete(detail, params=versions(saved)), 409, "CONTACT_VERSION_STALE")
        response = self.client.delete(detail, params=versions(updated))
        self.assertEqual((response.status_code, response.content), (204, b""))
        for response in (self.client.get(detail), self.client.delete(detail, params=versions(saved)),
                         self.client.put(detail, json={**versions(saved), "enabled": True})):
            self.assert_error(response, 404, "CONTACT_NOT_FOUND")
        replacement = self.create()
        self.assertEqual(replacement["id"], saved["id"])
        self.assertNotEqual(replacement["version"], saved["version"])
        self.assert_error(self.client.post(self.url + "/validate", json={"contacts": [selection(saved)]}),
                          409, "CONTACT_SELECTION_STALE")

    def test_required_fields_examples_duplicate_email_and_shared_phone(self):
        invalid = [None, [], {}, {"email": "x@example.invalid"}, {**PERSON, "enabled": 1}, {**PERSON, "id": 3},
                   {**PERSON, "role": "旧客户端"}, {**PERSON, "username": "spoof"}]
        for key, values in (
            ("name", [None, "", "无", "xxx", "待定", "12345", "长" * 256]),
            ("phone", [False, 123456789, [], "123", "12345678", "13800138000", "13812345678", "11111111111",
                       "1" * 65, "010-81234567#abc", "45678912345", "13956781234x"]),
            ("email", ["", "x", "a..b@example.org", "a@example..org", "a@example", "bad\ncc@example.org",
                       "a@-example.invalid", "a@site.invalid,other@site.invalid", "x" * 256]),
        ):
            invalid.extend({**PERSON, key: value} for value in values)
        for payload in invalid:
            with self.subTest(payload=repr(payload)[:12]):
                self.assert_error(self.client.post(self.url, content=json.dumps(payload)), 400, "CONTACT_INVALID")
        self.assert_error(self.client.post(self.url, content="{"), 400, "CONTACT_INVALID")
        duplicate = json.dumps(PERSON)[:-1] + ', "email": "other@example.invalid"}'
        self.assert_error(self.client.post(self.url, content=duplicate), 400, "CONTACT_INVALID")
        first = self.create()
        self.assert_error(self.client.post(self.url, json={**PERSON, "email": "  OWNER@EXAMPLE.INVALID  "}),
                          409, "CONTACT_EMAIL_EXISTS")
        second = self.create(name="François  O’Neil", phone="+86 139 5678 1234", email="other@example.invalid")
        self.assertEqual(second["name"], "François O’Neil")
        self.assertEqual(second["warnings"], [])
        self.assertEqual(self.client.get(f"{self.url}/{first['id']}").json()["warnings"], [])
        self.assertTrue(all(item["selectable"] and not item["warnings"]
                            for item in self.client.get(self.url).json()["items"]))
        self.assert_error(self.client.put(f"{self.url}/{second['id']}", json={**versions(second), **PERSON}),
                          409, "CONTACT_EMAIL_EXISTS")
        for i, phone in enumerate(["(010) 8123 9876 转 102", "021-57893416-653", "95588", "400-798-8123",
                                  "分机：601", "值班号 8146"]):
            self.assertTrue(self.create(email=f"service{i}@example.invalid", phone=phone)["selectable"])

    def test_filters_pagination_legacy_invalid_and_case_conflicts(self):
        first = self.create(email="100%_owner@example.invalid")
        with self.Session.begin() as db:
            db.add(AddressBookContact(email=" 100%_OWNER@EXAMPLE.INVALID ", name="王明", phone="13745896213"))
            db.add(AddressBookContact(email="b@example.invalid", role="归档角色", enabled=False))
        newest = self.client.get(self.url).json()["items"][0]
        self.assertNotIn("role", newest)
        self.assertFalse(newest["selectable"])
        self.assertTrue(newest["issues"])
        for query in ("%_", "100", "owner@example.invalid"):
            self.assertEqual(self.client.get(self.url, params={"q": query}).json()["total"], 2)
        self.assertEqual(self.client.get(self.url, params={"q": "归档角色"}).json()["total"], 0)
        self.assertEqual(self.client.get(self.url, params={"enabled": False}).json()["total"], 1)
        page = self.client.get(self.url, params={"offset": 1, "limit": 1}).json()
        self.assertEqual((page["total"], page["offset"], page["limit"], len(page["items"])), (3, 1, 1, 1))
        self.assertFalse(page["items"][0]["selectable"])
        self.assert_error(self.client.post(self.url + "/validate", json={"contacts": [selection(first)]}),
                          409, "CONTACT_SELECTION_STALE")
        for params in ({"offset": -1}, {"limit": 0}, {"limit": 201}, {"q": "x" * 101}, {"enabled": "invalid"}):
            self.assertEqual(self.client.get(self.url, params=params).status_code, 422)

    def test_old_padded_email_is_a_single_identity_and_its_normalized_address_is_deliverable(self):
        with self.Session.begin() as db:
            db.add(AddressBookContact(name=PERSON["name"], email="\t OWNER@EXAMPLE.INVALID \n", phone=PERSON["phone"]))
        self.assert_error(self.client.post(self.url, json=PERSON), 409, "CONTACT_EMAIL_EXISTS")
        old = self.client.get(self.url).json()["items"][0]
        result = self.client.put(self.group, json={"version": 0, "contacts": [selection(old)]})
        self.assertEqual(result.status_code, 200)
        with self.Session() as db:
            [recipient] = get_enabled_contacts(db, self.system_id)
            self.assertEqual(recipient.email, PERSON["email"])
            self.assertEqual(db.get(AddressBookContact, old["id"]).email, "\t OWNER@EXAMPLE.INVALID \n")

    def test_optional_phone_in_directory_selection_linked_edits_and_delivery(self):
        identity = {"name": PERSON["name"], "email": PERSON["email"]}
        response = self.client.post(self.url, json=identity)
        self.assertEqual(response.status_code, 201)
        owner = response.json()
        self.assertEqual(owner["phone"], "")
        self.assertTrue(owner["selectable"])
        for i, value in enumerate((None, "", "   ")):
            extra = self.create(email=f"extra{i}@example.invalid", phone=value)
            self.assertEqual((extra["phone"], extra["issues"], extra["warnings"]), ("", [], []))
        payload = {"contacts": [selection(owner)]}
        self.assertEqual(self.client.post(self.url + "/validate", json=payload).json(), {"items": [owner]})
        self.assertEqual(self.client.put(self.group, json={**payload, "version": 0}).status_code, 200)
        detail = f"{self.url}/{owner['id']}"
        for fields, expected in ((PERSON, PERSON["phone"]), (identity, PERSON["phone"]),
                                 ({**identity, "phone": "  "}, ""), (PERSON, PERSON["phone"]),
                                 ({**identity, "phone": None}, "")):
            current = self.client.get(detail).json()
            updated = self.client.put(detail, json={**versions(current), **fields}).json()
            self.assertEqual(updated["phone"], expected)
            self.assertTrue(updated["selectable"])
            self.assertEqual(self.client.get(self.group).json()["items"][0]["phone"], expected)
            with self.Session() as db:
                self.assertEqual([p.email for p in get_enabled_contacts(db, self.system_id)], [PERSON["email"]])

    def test_complete_selection_id_version_boolean_only_and_all_invalid_ids_reported(self):
        owner = self.create()
        valid = selection(owner, False)
        validate = self.url + "/validate"
        for entry in ({"email": PERSON["email"]}, {**valid, "name": "冒名"}, {**valid, "phone": "12345"},
                      {**valid, "email": PERSON["email"]}, {**valid, "id": 1}, {**valid, "enabled": 1},
                      {**valid, "enabled": "false"}, {**valid, "address_book_contact_id": True},
                      {**valid, "address_book_contact_id": -1}, {**valid, "address_book_contact_id": "1"},
                      {**valid, "address_book_version": 0}, {**valid, "address_book_version": " "}):
            self.assert_error(self.client.post(validate, json={"contacts": [entry]}), 400, "CONTACT_INVALID")
        for contacts in (None, [], [valid, valid], valid):
            self.assert_error(self.client.put(self.group, json={"contacts": contacts, "version": 0}), 400, "CONTACT_INVALID")
        for patch_body in ({"version": False}, {"version": -1}, {"version": "0"}, {"username": "other"},
                           {"confirm_legacy": "true"}, {"address_book_contact_id": owner["id"]}):
            payload = {"version": 0, "contacts": [valid], **patch_body}
            self.assert_error(self.client.put(self.group, json=payload), 400, "CONTACT_INVALID")
        self.assertEqual(self.client.post(validate, json={"contacts": [valid]}).json(), {"items": [owner]})
        disabled = self.create(email="disabled@example.invalid", enabled=False)
        invalid = [{**valid, "address_book_version": "old"}, {**valid, "address_book_contact_id": 999}, selection(disabled)]
        for response in (self.client.post(validate, json={"contacts": invalid}),
                         self.client.put(self.group, json={"version": 0, "contacts": invalid})):
            self.assert_error(response, 409, "CONTACT_SELECTION_STALE")
            self.assertEqual(response.json()["detail"]["invalid_ids"], [owner["id"], 999, disabled["id"]])
        self.assertEqual(self.client.get(self.group).json(), {"items": [], "version": 0, "can_restore": False})

    def test_impact_version_last_owner_mail_independence_and_immutable_notification(self):
        owner = self.create()
        detail = f"{self.url}/{owner['id']}"
        result = self.client.put(self.group, json={"contacts": [selection(owner)], "version": 0}).json()
        self.assertEqual(result["version"], 1)
        self.assert_error(self.client.delete(detail, params=versions(owner)), 409, "CONTACT_IMPACT_STALE")
        self.assert_error(self.client.put(detail, json={**versions(owner), "enabled": False}), 409, "CONTACT_IMPACT_STALE")
        linked = self.client.get(detail).json()
        self.assertEqual(linked["systems"], [{"id": self.system_id, "display_name": "交易平台"}])
        self.assert_error(self.client.delete(detail, params=versions(linked)), 409, "CONTACT_IN_USE")
        self.assert_error(self.client.put(detail, json={**versions(linked), "enabled": False}), 409, "CONTACT_LAST_OWNER")
        with self.Session.begin() as db:
            [recipient] = get_enabled_contacts(db, self.system_id)
            run = ReviewRun(system_id=self.system_id, run_no=1, review_type="full", status="passed", result_message="测试",
                            domain="B", system_name="测试", merged_report_json="{}", raw_report_json="{}")
            db.add(run)
            db.flush()
            db.add(ReviewNotification(system_id=self.system_id, run_id=run.id, contact_id=recipient.id,
                                      email=recipient.email, status="sent"))
        changed = {**PERSON, "name": "徐明", "email": "new@example.invalid", "phone": "13785624721"}
        edited = self.client.put(detail, json={**versions(linked), **changed}).json()
        current = self.client.get(self.group).json()
        self.assertEqual(current["version"], 2)
        self.assertEqual(current["items"][0]["address_book_version"], edited["version"])
        self.assertEqual({key: current["items"][0][key] for key in changed}, changed)
        self.assert_error(self.client.put(self.group, json={"version": 1, "contacts": [selection(owner)]}),
                          409, "CONTACTS_VERSION_STALE")
        other = self.create(email="other@example.invalid")
        both = [selection(edited, False), selection(other, False)]
        self.assertEqual(self.client.put(self.group, json={"contacts": both, "version": 2}).json()["version"], 3)
        disabled = self.client.put(detail, json={**versions(edited), "enabled": False}).json()
        self.assertFalse(disabled["enabled"])
        group = self.client.get(self.group).json()
        self.assertEqual(group["version"], 4)
        self.assertFalse(group["items"][0]["selectable"])
        self.assertFalse(group["items"][0]["enabled"])
        self.assertEqual(self.client.put(self.group, json={"version": 4, "contacts": [selection(other, False)]}).status_code, 200)
        with self.Session() as db:
            self.assertEqual(get_enabled_contacts(db, self.system_id), [])
            history = db.scalar(select(ReviewNotification))
            self.assertEqual((history.email, history.status, history.contact_id), (PERSON["email"], "sent", None))

    def test_read_only_legacy_preview_confirm_restore_and_no_rewind_after_new_change(self):
        owner = self.create()
        with self.Session.begin() as db:
            for fields in ({"email": " OWNER@EXAMPLE.INVALID ", "phone": "+86 139 5678 1234"},
                           {"email": "unknown@example.invalid"}, {"name": "另一位"}, {"phone": None},
                           {"phone": "13785624721"}, {"phone": "123"}):
                db.add(SystemContact(system_id=self.system_id, **{**PERSON, **fields}, enabled=False, role="历史角色"))
        preview = self.url + "/legacy-preview"
        page = self.client.get(preview, params={"q": "交易", "offset": 1, "limit": 2}).json()
        self.assertEqual((page["total"], len(page["items"])), (6, 2))
        self.assertEqual(page["items"][0]["system_id"], self.system_id)
        self.assertEqual(self.client.get(preview, params={"q": "unknown"}).json()["total"], 1)
        before = self.client.get(self.group).json()
        self.assertEqual([row["legacy_status"] for row in before["items"]],
                         ["candidate", "missing", "conflict", "candidate", "conflict", "incomplete"])
        self.assertEqual(before["items"][0]["candidate"], owner)
        self.assertFalse(any(row["selectable"] for row in before["items"]))
        self.assertTrue(all("role" not in row for row in before["items"]))
        request = {"version": 0, "contacts": [selection(owner)]}
        self.assert_error(self.client.put(self.group, json=request), 409, "CONTACT_LEGACY_CONFIRM_REQUIRED")
        self.assert_error(self.client.put(self.group, json={**request, "confirm_legacy": True, "username": "forged"}),
                          400, "CONTACT_INVALID")
        self.assertEqual(self.client.get(self.group).json(), before)
        with self.Session() as db:
            self.assertIsNone(db.scalar(select(SystemContactConversion)))
            self.assertEqual(get_enabled_contacts(db, self.system_id), [])
        converted = self.client.put(self.group, json={**request, "confirm_legacy": True}).json()
        self.assertTrue(converted["can_restore"])
        self.assertEqual((converted["version"], len(converted["items"])), (1, 1))
        self.assertEqual(self.client.get(preview).json()["total"], 0)
        restore = self.group + "/restore-legacy"
        self.assert_error(self.client.post(restore, json={"version": 0}), 409, "CONTACTS_VERSION_STALE")
        self.actor.username = "reviewer"
        restored = self.client.post(restore, json={"version": 1}).json()
        self.assertFalse(restored["can_restore"])
        self.assertEqual(restored["version"], 2)
        def texts(group):
            return [(item["name"], item["email"], item["phone"], item["enabled"], item["legacy_status"])
                    for item in group["items"]]
        self.assertEqual(texts(restored), texts(before))
        with self.Session() as db:
            self.assertEqual(get_enabled_contacts(db, self.system_id), [])
            self.assertIsNone(db.scalar(select(ReviewNotification)))
            conversion = db.scalar(select(SystemContactConversion))
            self.assertEqual((conversion.version, conversion.username, conversion.restored_by), (1, "operator", "reviewer"))
            self.assertIsNotNone(conversion.restored_at)
            self.assertEqual(len(json.loads(conversion.previous_json)), len(before["items"]))
            self.assertEqual(set(db.scalars(select(SystemContact.role))), {"历史角色"})
        self.assert_error(self.client.post(restore, json={"version": 2}), 409, "CONTACT_RESTORE_UNAVAILABLE")
        self.assertTrue(self.client.put(self.group, json={**request, "version": 2, "confirm_legacy": True}).json()["can_restore"])
        detail = f"{self.url}/{owner['id']}"
        self.client.put(detail, json={**versions(self.client.get(detail).json()), **PERSON, "name": "沈明"})
        self.assertFalse(self.client.get(self.group).json()["can_restore"])
        self.assert_error(self.client.post(restore, json={"version": 4}), 409, "CONTACT_RESTORE_UNAVAILABLE")

    def test_legacy_text_is_independent_and_mismatched_mail_cannot_be_used(self):
        owner = self.create()
        detail = f"{self.url}/{owner['id']}"
        with self.Session.begin() as db:
            db.add(SystemContact(system_id=self.system_id, **PERSON))
        updated = self.client.put(detail, json={**versions(owner), **PERSON, "name": "王明"}).json()
        self.assertEqual(self.client.get(self.group).json()["items"][0]["name"], PERSON["name"])
        self.assertEqual(self.client.delete(detail, params=versions(updated)).status_code, 204)
        self.assertEqual(self.client.get(self.group).json()["items"][0]["legacy_status"], "missing")
        fresh = self.create()
        self.client.put(self.group, json={"version": 0, "contacts": [selection(fresh)], "confirm_legacy": True})
        with self.Session.begin() as db:
            link = db.scalar(select(SystemContact))
            link.email = "different@example.invalid"
        with self.Session() as db:
            self.assertEqual(get_enabled_contacts(db, self.system_id), [])

    def test_commit_failure_rolls_back_group_and_does_not_echo_private_details(self):
        owner = self.create()
        with patch.object(self.Session.class_, "commit", side_effect=SQLAlchemyError(PERSON["email"])):
            result = self.client.put(self.group, json={"version": 0, "contacts": [selection(owner)]})
        self.assert_error(result, 500, "CONTACT_DATABASE_ERROR")
        self.assertEqual(self.client.get(self.group).json()["version"], 0)
        self.assertEqual(self.client.get(self.group).json()["items"], [])

    def test_existing_database_initialization_adds_independent_table(self):
        with self.engine.begin() as connection:
            connection.exec_driver_sql("DROP TABLE address_book_contacts")
        with patch.object(init_db_module, "engine", self.engine), patch.object(init_db_module, "DATABASE_PATH", self.path):
            init_db_module.init_db()
            init_db_module.init_db()
        self.assertIn("address_book_contacts", inspect(self.engine).get_table_names())

    def test_openapi_documents_strict_body_and_versions(self):
        paths = self.client.get("/openapi.json").json()["paths"]
        self.assertEqual(paths[self.url]["get"]["tags"], ["负责人"])
        create = paths[self.url]["post"]["requestBody"]["content"]["application/json"]["schema"]
        self.assertEqual(create["required"], ["name", "email"])
        self.assertNotIn("minLength", create["properties"]["phone"])
        self.assertIn("null", create["properties"]["phone"]["type"])
        self.assertFalse(create["additionalProperties"])
        self.assertNotIn("role", create["properties"])
        self.assertEqual(create["properties"]["phone"]["maxLength"], 64)
        updates = paths[f"{self.url}/{{contact_id}}"]["put"]["requestBody"]["content"]["application/json"]["schema"]
        for schema in updates["oneOf"]:
            self.assertNotIn("phone", schema["required"])
            self.assertTrue({"version", "impact_version"}.issubset(schema["required"]))
            self.assertFalse(schema["additionalProperties"])
        group = paths["/api/systems/{system_id}/contacts"]["put"]["requestBody"]["content"]["application/json"]["schema"]
        self.assertEqual(group["required"], ["contacts", "version"])
        self.assertFalse(group["properties"]["contacts"]["items"]["additionalProperties"])


if __name__ == "__main__":
    unittest.main()
