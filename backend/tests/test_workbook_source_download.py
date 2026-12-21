"""Source workbook API tests using generated XLSX files, temporary ZIPs and in-memory SQLite."""
import sys
import tempfile
import unittest
import warnings
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from urllib.parse import unquote
from zipfile import ZipFile, ZipInfo

from fastapi import FastAPI
from fastapi.testclient import TestClient
from openpyxl import Workbook
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import workbook_extraction_router as api
from auth_router import AuthenticationMiddleware
from config import settings_scope
from db.models import Base, ReviewRun, ReviewTask, System, WorkbookExtraction
from services.workbook_extraction_service import TEMPLATES, extract_workbooks, stage_run_extractions


def workbook(hidden=None):
    book = Workbook()
    book.active.title = "系统信息"
    book.active.append(["系统名称"])
    book.active.append(["源文件测试"])
    if hidden:
        book.create_sheet(hidden).sheet_state = "hidden"
        book[hidden].append(["登录密码＊"])
    buffer = BytesIO()
    book.save(buffer)
    book.close()
    return buffer.getvalue()


class WorkbookSourceTests(unittest.TestCase):
    def setUp(self):
        root = self.enterContext(tempfile.TemporaryDirectory())
        self.archive = Path(root) / "source.zip"
        self.name = "原始材料/" + TEMPLATES["B"]["assets"]
        self.content = workbook()
        self.write((self.name, self.content))
        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.session = sessionmaker(engine)
        self.enterContext(patch.object(api, "SessionLocal", self.session))
        self.enterContext(patch("services.source_evidence.UPLOAD_DIR", Path(root)))
        app = FastAPI()
        app.include_router(api.router, prefix="/api")
        self.client = self.enterContext(TestClient(app))
        self.seed("B")

    def write(self, *entries):
        with ZipFile(self.archive, "w") as archive:
            for name, content in entries:
                archive.writestr(name, content)

    def seed(self, domain):
        parsed = extract_workbooks(self.archive.read_bytes(), domain)
        with self.session.begin() as db:
            system = System(system_key="sources_" + domain, system_name="下载测试", normalized_name="下载测试",
                            domain=domain[0], review_domain=domain)
            db.add(system)
            db.flush()
            self.system = system.id
            for number, review_type in enumerate(("full", "recheck"), 1):
                run = ReviewRun(system_id=self.system, run_no=number, domain_run_no=number, review_type=review_type,
                                status="passed", result_message="通过", system_name="下载测试", domain=domain[0],
                                review_domain=domain, raw_report_json="{}", merged_report_json="{}")
                db.add(run)
                db.flush()
                if number == 1:
                    self.origin = run.id
                    stage_run_extractions(db, run, parsed)
                    db.add(ReviewTask(task_type="new_full", status="succeeded", system_id=self.system,
                                      review_run_id=run.id, source_file_name=self.archive.name,
                                      source_file_path=self.archive.name, source_file_size=self.archive.stat().st_size))
                else:
                    self.current = run.id
                    stage_run_extractions(db, run, inherit_from_run_id=self.origin)

    def get(self, kind="assets", *, system=None, run=None):
        return self.client.get(f"/api/systems/{system or self.system}/runs/{run or self.current}/extractions/source/{kind}.xlsx")

    def update(self, run_id, **values):
        with self.session.begin() as db:
            row = db.scalar(select(WorkbookExtraction).where(
                WorkbookExtraction.review_run_id == run_id, WorkbookExtraction.workbook_type == "assets",
            ))
            for key, value in values.items():
                setattr(row, key, value)

    def test_ready_and_inherited_download_exact_bytes_as_attachment(self):
        for run in (self.origin, self.current):
            result = self.get(run=run)
            self.assertEqual(result.status_code, 200, result.text if result.status_code != 200 else "")
            self.assertEqual(result.content, self.content)
            self.assertEqual(result.headers["content-type"], api.XLSX_MIME)
            self.assertEqual(result.headers["cache-control"], "private, no-store")
            self.assertEqual(result.headers["x-content-type-options"], "nosniff")
            self.assertIn("8.1 系统资产表.xlsx", unquote(result.headers["content-disposition"]))

    def test_application_authentication_is_required(self):
        app = FastAPI()
        app.include_router(api.router, prefix="/api")
        app.add_middleware(AuthenticationMiddleware, session_factory=self.session)
        with TestClient(app) as client:
            url = f"/api/systems/{self.system}/runs/{self.origin}/extractions/source/assets.xlsx"
            self.assertEqual(client.get(url).status_code, 401)

    def test_interfaces_k8s_and_devices_have_dedicated_snapshot_sources(self):
        self.write(*[("单域/" + TEMPLATES["S"][kind], self.content) for kind in ("interfaces", "k8s")])
        self.seed("S")
        for kind in ("interfaces", "k8s"):
            self.assertEqual(self.get(kind).content, self.content)
        self.write((TEMPLATES["OS"]["devices"], self.content))
        self.seed("S-OS")
        self.assertEqual(self.get("devices").content, self.content)
        self.assertEqual(self.get("accounts").status_code, 422)

    def test_wrong_system_unavailable_row_and_domain_fail_closed(self):
        self.assertEqual(self.get(system=999).status_code, 404)
        self.assertEqual(self.get(run=999).status_code, 404)
        self.assertEqual(self.get("interfaces").status_code, 404)
        self.assertEqual(self.get("accounts").status_code, 422)
        with self.session.begin() as db:
            db.get(ReviewRun, self.current).review_domain = "M"
        self.assertEqual(self.get().status_code, 404)
        self.assertEqual(self.get(run=self.origin).status_code, 200)

    def test_only_original_ready_source_can_back_an_inherited_download(self):
        for values in ({"status": "stale"}, {"status": "failed"}, {"status": "ready"},
                       {"source_file": None}, {"source_file": "其他材料/" + self.name},
                       {"source_run_id": self.current}):
            with self.subTest(values=values):
                self.update(self.current, **values)
                self.assertEqual(self.get().status_code, 404)
                self.update(self.current, status="inherited", source_file=self.name, source_run_id=self.origin)
        self.update(self.origin, status="stale")
        self.assertEqual(self.get().status_code, 404)

    def test_no_fallback_to_basename_traversal_or_sensitive_folders(self):
        self.write(("另一个目录/" + self.name, self.content))
        self.assertEqual(self.get().status_code, 409)
        for name in ("../" + self.name, "C:/绝对路径/" + self.name, "11.后台账号/" + self.name,
                     TEMPLATES["OS"]["accounts"], TEMPLATES["B"]["interfaces"]):
            with self.subTest(name=name):
                self.update(self.origin, source_file=name)
                self.write((name, self.content))
                self.assertIn(self.get(run=self.origin).status_code, {404, 409})

    def test_archive_absent_duplicate_symlink_invalid_and_hidden_account_sheet(self):
        self.archive.unlink()
        self.assertEqual(self.get().status_code, 409)
        self.archive.write_bytes(b"not a zip")
        self.assertEqual(self.get().status_code, 409)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            self.write((self.name, self.content), (self.name, self.content))
        self.assertEqual(self.get().status_code, 409)
        link = ZipInfo(self.name)
        link.external_attr = 0o120777 << 16
        self.write((link, self.content))
        self.assertEqual(self.get().status_code, 409)
        self.write((self.name, workbook("后台账号")))
        self.assertEqual(self.get().status_code, 409)
        self.write((self.name, workbook("备注附表")))
        self.assertEqual(self.get().status_code, 409)
        self.write((self.name, b"not a workbook"))
        self.assertEqual(self.get().status_code, 409)

    def test_archive_and_member_limits(self):
        with settings_scope({"REVIEW_MAX_UPLOAD_BYTES": 1}):
            self.assertEqual(self.get().status_code, 409)
        with patch("services.source_evidence.MAX_SOURCE_MEMBER_BYTES", 1):
            self.assertEqual(self.get().status_code, 409)
        with patch.object(api, "MAX_TOTAL_BYTES", 1):
            self.assertEqual(self.get().status_code, 409)


if __name__ == "__main__":
    unittest.main()
