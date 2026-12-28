from io import BytesIO
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from zipfile import ZipFile

from config import settings_scope
from pipeline import ai_extractor, archive_handler
from services.material_trace import observe, page, record, scoring_documents
from services.review_task_runner import run_review_task
from services.review_task_service import claim_next_task
import test_review_tasks as tasks


def inventory():
    archive = BytesIO()
    with ZipFile(archive, "w") as z:
        z.writestr("A/", "")
        for name in ("A/a.txt", "B/a.txt", "A/密码文件.xlsx", "A/old.doc", "A/file.ppt",
                     "A/~$test.docx", "A/empty.txt", "A/read.pdf"):
            z.writestr(name, "" if "empty" in name else "sample")
    return archive.getvalue()


def register(tmp_path):
    token = archive_handler.material_workspace.set(str(tmp_path))
    try:
        return archive_handler.extract_and_filter(inventory())
    finally:
        archive_handler.material_workspace.reset(token)


def test_members_and_cross_item_use_and_redaction(tmp_path):
    with observe() as trace:
        root = register(tmp_path)
        record("workbook", "accounts", [4], {"status": "ready"})
        record("assign", root, [{"rule": {"name": "巡检"}, "dir": {"path": str(Path(root, "A"))}}], {})
        record("parsed", "A/a.txt", {"doc": {"content": "SECRET"}, "blocks": [
            {"content": "SECRET", "source_location": {"line": 1, "sheet": "SECRET"}}]})
        record("parsed", "A/read.pdf", {"blocks": [{"parse_error": "BAD", "hint": "SECRET"}]})
        docs = [dict(file_name="a.txt", path=path, content="abcdef") for path in ("A/a.txt", "B/a.txt")]
        with scoring_documents(docs):
            touched = record("request", "score", "巡检", [], 18, {"字段": {"found": True, "source": "B/a.txt"}})
            record("accepted", touched)
        decision = {"item_name": "巡检", "fields": {"姓名": {"source": "a.txt", "found": True},
                    "说明": {"source": "A/a.txt", "found": True}}}
        record("finish", {"check_results": [decision]})
        snap = trace.snapshot(True)
        assert snap["summary"]["complete"]
        assert snap["summary"]["unresolved"] == snap["summary"]["ambiguous"] == 1
        assert snap["summary"]["usage"] == {"text": 1, "fields_only": 1, "cited": 1, "program": 0}
        assert sum(snap["summary"]["counts"].values()) == 8
        a, b, restricted, legacy, unsupported, temp, empty, pdf = snap["files"]
        assert a["id"] == 2 and "score" in a["uses"] and "cited" in a["uses"]
        assert "fields" in b["uses"] and "score" not in b["uses"] and "clipped" in b["uses"]
        assert restricted["name"] is None and "workbook" in restricted["uses"]
        assert legacy["reason"] == "legacy" and unsupported["reason"] == "unsupported"
        assert temp["state"] == "skipped" and empty["reason"] == "empty"
        assert pdf["state"] == "failed"
        private = json.dumps(snap, ensure_ascii=False)
        assert "密码文件" not in private and "SECRET" not in private


def test_program_matches_are_not_claimed_before_execution_and_gaps_are_distinct():
    with observe() as trace:
        for index in (1, 2, 3):
            record("member", index, f"清单{index}.xlsx", 21, False, False, False)
        record("workbook", "assets", [1], {"status": "ready"})
        record("workbook", "interfaces", [2, 3], {"status": "ambiguous", "error_code": "WORKBOOK_AMBIGUOUS"})
        assert trace.snapshot(False)["summary"]["usage"]["program"] == 0
        record("program", "资产", ["assets", "interfaces"])
        record("program", "盘点", ["assets"])
        record("finish", {"missing_target_items": ["巡检", "巡检"]})
        snap = trace.snapshot(True)
        assert snap["summary"]["gaps"] == ["巡检"]
        assert snap["summary"]["usage"]["program"] == 1
        assert snap["files"][0]["items"] == ["资产", "盘点"]
        assert all(not r["uses"] and r["reason"] == "ambiguous" for r in snap["files"][1:])


def test_catalog_only_is_not_read_and_prompts_identical():
    response = SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content='{"字段":{"found":true}}'))])
    docs = [dict(path=f"{n}.txt", file_name=f"{n}.txt", content="内容" * 4000) for n in range(2)]
    with settings_scope({"MAX_TEXT_LENGTH": 1600}), patch.object(ai_extractor, "create_chat_completion", return_value=response) as api:
        rule = dict(name="测试", required_fields=["字段"])
        original = ai_extractor._extract_fields_once(rule, docs)
        with observe() as trace:
            for i, doc in enumerate(docs):
                trace.member(i, doc["path"], 50, False, False, False)
            actual = ai_extractor._extract_fields_once(rule, docs)
            assert actual == original and api.call_count == 2
            assert api.call_args_list[0].kwargs["messages"] == api.call_args_list[1].kwargs["messages"]
            assert "extract" in trace.rows[0]["uses"] and "extract" not in trace.rows[1]["uses"]
            assert "clipped" in trace.rows[1]["uses"]


def test_pdf_unread_pages_come_only_from_parser_coordinates():
    with observe() as trace:
        for index, name in enumerate(("扫描.pdf", "混合.pdf", "密码文件.pdf"), 1):
            record("member", index, name, 128, False, False, False)
        record("parsed", "扫描.pdf", {"blocks": [{"parse_error": "PDF_NO_TEXT_LAYER"}]})
        for name in ("混合.pdf", "密码文件.pdf"):
            record("parsed", name, {"doc": {"content": "封面"}, "blocks": [
                {"parse_warning": "PDF_PAGE_NO_TEXT", "source_location": {"page": 2}},
                {"parse_warning": "PDF_PAGE_NO_TEXT", "source_location": {}}]})
        blank, mixed, restricted = trace.snapshot(True)["files"]
        assert blank["reason"] == "no_text" and "unread_pages" not in blank
        assert mixed["state"] == "partial" and mixed["unread_pages"] == [2]
        assert "unread_pages" not in restricted and not restricted["name"]


def test_task_snapshot_survives_failure_and_filters(tmp_path):
    case = tasks.ReviewTaskTest()
    case.setUp()
    try:
        for failed in (True, False):
            task_id = case._create_new_task(str(failed) + ".zip")
            assert claim_next_task(case.Session) == task_id

            def run(*args, **kwargs):
                register(tmp_path)
                if failed:
                    raise RuntimeError("unavailable")
                report = case._passing_pipeline()
                record("finish", report)
                return report

            with patch("services.review_task_runner.UPLOAD_DIR", case.upload_dir):
                run_review_task(case.Session, task_id, pipeline_runner=run)
            with case.Session() as db:
                task = db.get(tasks.ReviewTask, task_id)
                assert task.status == ("failed" if failed else "succeeded")
                data = page(db, task_id, None, "", "", "", 2, 3)
                assert data["total"] == 8 and len(data["files"]) == 3
                assert data["summary"]["complete"] is not failed
                assert page(db, task_id, None, "attention", "", "legacy", 1, 10)["total"] == 1
                if not failed:
                    assert page(db, None, task.review_run_id, "", "", "", 2, 3) == data
                    assert page(db, None, 99999, "", "", "", 1, 3) is None
    finally:
        case.tearDown()
