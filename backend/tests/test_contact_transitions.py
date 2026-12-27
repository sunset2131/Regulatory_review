"""The same owner-group invariants on isolated PostgreSQL and historical SQLite copies."""
import os
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import db.init_db as init_module
from db.models import AddressBookContact, Base, ReviewRun, ReviewTask, System, SystemContact, SystemContactConversion
from db.schema import migration_config, require_current_schema, upgrade_schema
from db.sqlite_transfer import transfer
from db.transactions import begin_write
from services.address_book_service import read_contact, save_contact
from services.contact_delivery_lock import lock_contact_changes
from services.contact_service import (
    ContactValidationError, get_enabled_contacts, legacy_preview, list_system_contacts, replace_system_contacts,
    restore_legacy_contacts, stage_replace_system_contacts, validate_contact_selection,
)


def _select(owner, enabled=True):
    return {"address_book_contact_id": owner["id"], "address_book_version": owner["version"], "enabled": enabled}


def _disable(owner):
    return {"version": owner["version"], "impact_version": owner["impact_version"], "enabled": False}


def _seed_legacy(connection):
    # Explicit pre-migration columns. No current ORM defaults may mask missing production columns.
    connection.exec_driver_sql("""
        INSERT INTO systems (id, system_key, system_name, normalized_name, domain, created_at, updated_at)
        VALUES (3, 'demo', '旧系统', '旧系统', 'B', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    """)
    connection.exec_driver_sql("""
        INSERT INTO address_book_contacts (id, name, email, phone, role, enabled, created_at, updated_at)
        VALUES (5, '王明', 'owner@example.invalid', '13956781234', '', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
               (6, '何新', 'OWNER@EXAMPLE.INVALID', '13956781234', '', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
               (7, '许玉', 'unique@example.invalid', '15560981234', '', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    """)
    connection.exec_driver_sql("""
        INSERT INTO system_contacts (id, system_id, name, email, phone, role, enabled, created_at, updated_at)
        VALUES (8, 3, '王明', 'owner@example.invalid', '13956781234', '旧角色', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
               (9, 3, '许玉', 'unique@example.invalid', '15560981234', '', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    """)
    connection.exec_driver_sql("""
        INSERT INTO review_tasks (id, task_type, status, system_id, source_file_name, source_file_path,
                                  source_file_size, created_at, domain_switch_applied)
        VALUES (10, 'existing_full', 'succeeded', 3, 'old.zip', 'old.zip', 8, CURRENT_TIMESTAMP, false)
    """)
    connection.exec_driver_sql("""
        INSERT INTO review_runs (id, system_id, run_no, review_type, status, result_message, domain, system_name,
                                 total, passed, failed, pass_rate, merged_report_json, raw_report_json, created_at,
                                 domain_switch_applied)
        VALUES (11, 3, 1, 'full', 'passed', '完成', 'B', '旧系统', 1, 1, 0, 1, '{}', '{}', CURRENT_TIMESTAMP, false)
    """)


def _legacy_sqlite(path):
    engine = create_engine(f"sqlite:///{path.as_posix()}")
    try:
        Base.metadata.create_all(engine)
        with engine.begin() as connection:
            connection.exec_driver_sql("DROP TABLE system_contact_conversions")
            connection.exec_driver_sql("DROP TABLE system_contacts")
            connection.exec_driver_sql("""
                CREATE TABLE system_contacts (
                    id INTEGER PRIMARY KEY, system_id INTEGER NOT NULL REFERENCES systems(id),
                    name VARCHAR(255), email VARCHAR(255) NOT NULL, role VARCHAR(255), phone VARCHAR(64),
                    enabled BOOLEAN NOT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL
                )
            """)
            for table, column in (("systems", "contacts_version"), ("address_book_contacts", "version"),
                                  ("review_tasks", "contacts_version"), ("review_tasks", "contact_notice"),
                                  ("review_runs", "notification_contacts_version")):
                connection.exec_driver_sql(f"ALTER TABLE {table} DROP COLUMN {column}")
            _seed_legacy(connection)
    finally:
        engine.dispose()


class _Transitions:
    def _start_sessions(self):
        self.Session = sessionmaker(self.engine, expire_on_commit=False, autoflush=False)
        self.addCleanup(self.engine.dispose)

    def _setup_group(self):
        with self.Session() as db:
            system = System(system_key="fixture", system_name="测试系统", normalized_name="测试系统", domain="B")
            db.add(system)
            db.commit()
            system_id = system.id
            people = [save_contact(db, {"name": "施明", "phone": "13956781234", "email": f"test{i}@example.invalid"})
                      for i in (1, 2)]
            replace_system_contacts(db, system_id, [_select(person) for person in people], version=0)
            return system_id, [read_contact(db, person["id"]) for person in people]

    def _race(self, operation):
        barrier = threading.Barrier(2)

        def contender(index):
            with self.Session() as db:
                barrier.wait(timeout=10)
                try:
                    operation(db, index)
                    return "saved"
                except ContactValidationError as exc:
                    self.assertEqual(exc.status_code, 409)
                    return exc.code

        with ThreadPoolExecutor(max_workers=2) as pool:
            return sorted(pool.map(contender, (0, 1)))

    def test_concurrent_last_owner_disables_cannot_both_commit(self):
        system_id, people = self._setup_group()
        result = self._race(lambda db, i: save_contact(db, _disable(people[i]), people[i]["id"]))
        self.assertEqual(result, ["CONTACT_LAST_OWNER", "saved"])
        with self.Session() as db:
            self.assertEqual(len(get_enabled_contacts(db, system_id)), 1)
            self.assertEqual(db.get(System, system_id).contacts_version, 2)

    def test_competing_replacements_and_stale_cached_person(self):
        system_id, owners = self._setup_group()
        result = self._race(lambda db, i: replace_system_contacts(db, system_id, [_select(owners[i])], version=1))
        self.assertEqual(result, ["CONTACTS_VERSION_STALE", "saved"])
        with self.Session() as db:
            [retained] = get_enabled_contacts(db, system_id)
            self.assertEqual(db.get(System, system_id).contacts_version, 2)
            person = db.get(AddressBookContact, retained.address_book_contact_id)
            cached = read_contact(db, person.id)
            db.commit()
            with self.Session() as other:
                save_contact(other, {
                    **{key: cached[key] for key in ("version", "impact_version", "phone", "email")}, "name": "王明",
                }, person.id)
            begin_write(db)
            with self.assertRaises(ContactValidationError) as failed:
                validate_contact_selection(db, [_select(cached)])
            self.assertEqual(failed.exception.code, "CONTACT_SELECTION_STALE")
            db.rollback()
            self.assertEqual(list_system_contacts(db, system_id)["version"], 3)

    def test_one_linked_system_without_a_substitute_blocks_global_disable_and_edit_updates_both(self):
        first, owners = self._setup_group()
        with self.Session() as db:
            second = System(system_key="second", system_name="另一系统", normalized_name="另一系统", domain="S")
            db.add(second)
            db.commit()
            replace_system_contacts(db, second.id, [_select(owners[0], False)], version=0)
            owner = read_contact(db, owners[0]["id"])
            self.assertEqual([row["id"] for row in owner["systems"]], [first, second.id])
            with self.assertRaises(ContactValidationError) as failed:
                save_contact(db, _disable(owner), owner["id"])
            self.assertEqual(failed.exception.code, "CONTACT_LAST_OWNER")
            self.assertEqual(read_contact(db, owner["id"]), owner)
            edited = save_contact(db, {
                **{k: owner[k] for k in ("version", "impact_version", "name", "phone")},
                "email": "changed@example.invalid",
            }, owner["id"])
            for system_id in (first, second.id):
                result = list_system_contacts(db, system_id)
                self.assertEqual(result["version"], 2)
                self.assertEqual(result["items"][0]["email"], edited["email"])
                self.assertEqual(result["items"][0]["enabled"], system_id == first)
                self.assertEqual(result["items"][0]["address_book_version"], edited["version"])
            self.assertEqual(get_enabled_contacts(db, second.id), [])

    def test_delivery_guard_excludes_association_change_and_person_change_without_side_effects(self):
        system_id, people = self._setup_group()
        with self.Session() as recipient, self.Session() as editor:
            with recipient.begin():
                self.assertTrue(lock_contact_changes(recipient, [system_id]))
                for operation in (
                    lambda: replace_system_contacts(editor, system_id, [_select(people[0])], version=1),
                    lambda: save_contact(editor, _disable(people[0]), people[0]["id"]),
                ):
                    with self.assertRaises(ContactValidationError) as failed:
                        operation()
                    self.assertEqual(failed.exception.code, "CONTACT_DELIVERY_BUSY")
                self.assertEqual(read_contact(editor, people[0]["id"]), people[0])
                self.assertEqual(list_system_contacts(editor, system_id)["version"], 1)
            editor.rollback()
            changed = save_contact(editor, _disable(people[0]), people[0]["id"])
            self.assertFalse(changed["enabled"])

    def test_staging_preserves_callers_transaction_and_restore_is_versioned(self):
        system_id, people = self._setup_group()
        with self.Session() as db:
            system = db.get(System, system_id)
            db.add(SystemContact(system_id=system_id, name="旧联系人", email="text@example.invalid", phone=None))
            db.commit()
            begin_write(db)
            stage_replace_system_contacts(db, system_id, [_select(people[0])], version=1,
                                          username="operator", confirm_legacy=True)
            self.assertEqual(system.contacts_version, 2)
            self.assertEqual(db.scalar(select(System.contacts_version)), 2)
            self.assertTrue(list_system_contacts(db, system_id)["can_restore"])
            db.rollback()
            self.assertEqual(system.contacts_version, 1)
            self.assertIsNone(db.scalar(select(SystemContactConversion)))
            self.assertEqual(legacy_preview(db)["total"], 1)
            db.rollback()
            replace_system_contacts(db, system_id, [_select(people[0])], version=1,
                                    username="operator", confirm_legacy=True)
            restored = restore_legacy_contacts(db, system_id, version=2, username="other")
            self.assertEqual(restored["version"], 3)
            self.assertTrue(all(row["address_book_contact_id"] is None for row in restored["items"]))
            self.assertEqual(get_enabled_contacts(db, system_id), [])

    def assert_migrated(self):
        with self.Session() as db:
            self.assertEqual(db.get(System, 3).contacts_version, 0)
            self.assertIsNone(db.get(ReviewRun, 11).notification_contacts_version)
            task = db.get(ReviewTask, 10)
            self.assertIsNone(task.contacts_version)
            self.assertIsNone(task.contact_notice)
            self.assertEqual(get_enabled_contacts(db, 3), [])
            self.assertEqual(db.get(SystemContact, 8).role, "旧角色")
            self.assertEqual([r["legacy_status"] for r in legacy_preview(db)["items"]], ["conflict", "candidate"])
            versions = set(db.scalars(select(AddressBookContact.version)))
            self.assertEqual(len(versions), 3)
            self.assertTrue(all(len(v) == 32 for v in versions))
            self.assertFalse(read_contact(db, 5)["selectable"])
            self.assertTrue(read_contact(db, 7)["selectable"])
            return versions


class ContactSQLiteTests(_Transitions, unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "isolated.db"
        self.engine = create_engine(f"sqlite:///{self.path.as_posix()}", connect_args={"check_same_thread": False})
        self._start_sessions()
        Base.metadata.create_all(self.engine)

    def test_idempotent_legacy_copy_upgrade_no_automatic_link(self):
        self.engine.dispose()
        _legacy_sqlite(self.path)
        with patch.object(init_module, "engine", self.engine), patch.object(init_module, "DATABASE_PATH", self.path):
            init_module.upgrade_legacy_sqlite()
            versions = self.assert_migrated()
            init_module.upgrade_legacy_sqlite()
            self.assertEqual(self.assert_migrated(), versions)
        self.assertIn("address_book_contacts", [fk["referred_table"] for fk in inspect(self.engine).get_foreign_keys("system_contacts")])


@unittest.skipUnless(os.environ.get("POSTGRES_TEST_ADMIN_URL"), "POSTGRES_TEST_ADMIN_URL 未配置")
class ContactPostgreSQLTests(_Transitions, unittest.TestCase):
    def setUp(self):
        self.name = "review_contacts_test_" + uuid4().hex
        self.admin = create_engine(os.environ["POSTGRES_TEST_ADMIN_URL"], isolation_level="AUTOCOMMIT", hide_parameters=True)
        self.addCleanup(self.admin.dispose)
        with self.admin.connect() as connection:
            connection.exec_driver_sql(f'CREATE DATABASE "{self.name}"')
        self.addCleanup(self._drop_temporary_database)
        self.engine = create_engine(self.admin.url.set(database=self.name), hide_parameters=True,
                                    connect_args={"options": "-c lock_timeout=2000"})
        self._start_sessions()
        upgrade_schema(self.engine)

    def _drop_temporary_database(self):
        with self.admin.connect() as connection:
            connection.exec_driver_sql(f'DROP DATABASE "{self.name}"')

    def _downgrade(self):
        with self.engine.begin() as connection:
            config = migration_config()
            config.attributes["connection"] = connection
            command.downgrade(config, "20261227_01")

    def test_existing_database_upgrades_and_refuses_to_discard_conversions(self):
        self._downgrade()
        self.assertNotIn("system_contact_conversions", inspect(self.engine).get_table_names())
        with self.engine.begin() as connection:
            _seed_legacy(connection)
        upgrade_schema(self.engine)
        require_current_schema(self.engine)
        self.assert_migrated()
        with self.engine.connect() as connection:
            self.assertEqual(compare_metadata(MigrationContext.configure(connection), Base.metadata), [])
        with self.Session() as db:
            owner = read_contact(db, 7)
            replace_system_contacts(db, 3, [_select(owner)], version=0, confirm_legacy=True, username="reviewer")
        with self.assertRaisesRegex(RuntimeError, "降级会丢失数据"):
            self._downgrade()
        require_current_schema(self.engine)
        with self.Session() as db:
            self.assertTrue(list_system_contacts(db, 3)["can_restore"])

    def test_old_sqlite_transfer_does_not_edit_source_or_authorize_mail(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "old.db"
            _legacy_sqlite(source)
            before = source.read_bytes()
            preview = transfer(source, self.engine)
            self.assertEqual(preview["tables"]["address_book_contacts"]["count"], 3)
            self.assertEqual(preview["tables"]["system_contact_conversions"]["count"], 0)
            backup = Path(directory) / "backup.db"
            transfer(source, self.engine, apply=True, backup_path=backup)
            self.assertTrue(backup.exists())
            self.assertEqual(source.read_bytes(), before)
            self.assert_migrated()


if __name__ == "__main__":
    unittest.main()
