"""Exercise the administrator API against a disposable PostgreSQL database."""
import base64
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from db.runtime_settings_models import groups
from db.schema import upgrade_schema
from services.runtime_settings import asset_handoff as access
from services.runtime_settings.runtime import SettingsRuntime
from settings_router import router

URL = "/api/settings/asset-handoff"
ORIGIN = "http://10.1.2.3:8000"


@unittest.skipUnless(os.environ.get("POSTGRES_TEST_ADMIN_URL"), "POSTGRES_TEST_ADMIN_URL 未配置")
class HandoffSettingsTests(unittest.TestCase):
    def setUp(self):
        name = "handoff_test_" + uuid4().hex
        admin = create_engine(os.environ["POSTGRES_TEST_ADMIN_URL"], isolation_level="AUTOCOMMIT", hide_parameters=True)
        self.addCleanup(admin.dispose)
        with admin.connect() as db:
            db.exec_driver_sql(f'CREATE DATABASE "{name}"')

        def drop():
            with admin.connect() as db:
                db.exec_driver_sql(f'DROP DATABASE "{name}"')

        self.addCleanup(drop)
        engine = create_engine(admin.url.set(database=name), hide_parameters=True)
        self.addCleanup(engine.dispose)
        upgrade_schema(engine)
        self.sessions = sessionmaker(engine)
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / ".env"
        self.enterContext(patch.dict(os.environ, {
            "SETTINGS_ALLOWED_ORIGINS": ORIGIN, "SETTINGS_ALLOWED_CLIENT_CIDRS": "10.1.2.0/24",
            "AUTH_ASSET_HANDOFF_TOKENS": "obsolete" * 8,
            "AUTH_ASSET_HANDOFF_DOMAINS": "B", "AUTH_ASSET_HANDOFF_CIDRS": "10.1.2.0/24",
            "AUTH_ASSET_HANDOFF_SYSTEM_IDS": "*",
        }))
        self.app = FastAPI()
        self.app.include_router(router, prefix="/api")
        self.app.state.runtime_settings = self.runtime(1)
        self.client = self.enterContext(TestClient(self.app, base_url=ORIGIN, client=("10.1.2.4", 42000)))

    def runtime(self, value):
        key = base64.urlsafe_b64encode(bytes([value]) * 32).decode()
        return SettingsRuntime(self.sessions, self.path, {"PLATFORM_DEPLOYMENT_MODE": "compose",
                                                          "SETTINGS_ENCRYPTION_KEY": key})

    def test_disabled_default_rotation_and_restart(self):
        self.assertIsNone(access.policy(self.app.state.runtime_settings))
        headers = {"origin": ORIGIN}
        self.assertEqual(self.client.post(URL + "/generate", json={}).status_code, 403)
        generated = self.client.post(URL + "/generate", headers=headers, json={})
        token = generated.json()["token"]
        self.assertEqual(len(token), 64)
        self.assertEqual(generated.headers["cache-control"], "no-store")
        self.assertFalse(self.client.get(URL).json()["token_configured"])
        body = dict(access.DEFAULTS, enabled=True, version=0, cidrs=["10.1.2.4"], token=token)
        self.assertEqual(self.client.put(URL, json=body, headers={"origin": "http://foreign.example"}).status_code, 403)
        for invalid in ({"cidrs": []}, {"token": ""}, {"allow_http": "false"}, {"kinds": ["accounts"]},
                        {"all_systems": False, "system_ids": [99]}, {"cidrs": ["10.1.2.4/8"]}):
            self.assertEqual(self.client.put(URL, json={**body, **invalid}, headers=headers).status_code, 422)
        result = self.client.put(URL, json=body, headers=headers)
        self.assertEqual(result.status_code, 200)
        self.assertNotIn(token, result.text)
        self.assertEqual(self.client.put(URL, json=body, headers=headers).status_code, 409)
        self.assertIsNone(access.policy(self.runtime(2)))
        self.app.state.runtime_settings = self.runtime(1)
        self.assertTrue(access.policy(self.app.state.runtime_settings)["token"] == token)
        self.assertNotIn(token, self.client.get(URL).text)
        with self.sessions() as db:
            values = db.execute(select(groups).where(groups.c.key == access.GROUP)).mappings().one()
            self.assertNotIn(token, str(values))
            self.assertTrue(values["secrets_json"][access.SECRET].startswith("v1:"))
        for version, change in enumerate(({"allow_http": True}, {"token": "new-" * 12}, {"enabled": False}), 1):
            body.update(token="", version=version)
            body.update(change)
            self.assertEqual(self.client.put(URL, json=body, headers=headers).status_code, 200)
            policy = access.policy(self.app.state.runtime_settings)
            if version == 3:
                self.assertIsNone(policy)
            else:
                self.assertTrue(policy["token"] == (token if version == 1 else "new-" * 12))
        history = self.client.get("/api/settings/history?group=asset_handoff")
        self.assertEqual(history.json()["total"], 4)
        self.assertNotIn(token, history.text)
        self.assertFalse(self.path.exists())
