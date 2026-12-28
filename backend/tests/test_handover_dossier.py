import json
from pathlib import Path
import sys
from unittest.mock import patch
import zipfile

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from db.models import Base, ReviewItem, ReviewRun, ReviewTask, System
from services.handover_dossier import dossier_documents, handover_dossier
from services import item_materials, source_evidence


@pytest.fixture
def repository(tmp_path, monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    repo = sessionmaker(engine)
    monkeypatch.setattr(source_evidence, "UPLOAD_DIR", tmp_path)
    with repo.begin() as db:
        db.add(System(id=1, system_key="site", system_name="系统甲", normalized_name="系统甲", domain="B"))
    yield repo
    engine.dispose()


def archive(root, repo, members, number=1, parent=None, kind="full"):
    path = root / f"{number}.zip"
    with zipfile.ZipFile(path, "w") as z:
        for index, name in enumerate(members):
            z.writestr(name, f"contents of member {index}")
    rows = [{"item_name": "工程管理", "fields": {}}, {"item_name": "监控服务", "fields": {
        "监控部署": {"value": "已提交监控清单", "found": True, "source": "监控手册.pdf"}}}]
    body = json.dumps({"check_results": rows, "force_pass_base_run_id": parent})
    with repo.begin() as db:
        run = ReviewRun(system_id=1, run_no=number, domain="B", review_domain="B", review_type=kind,
                        system_name="系统甲", status="passed", result_message="ok",
                        merged_report_json=body, raw_report_json=body)
        db.add(run)
        db.flush()
        db.add_all([ReviewItem(system_id=1, run_id=run.id, item_name=row["item_name"],
                               raw_item_json=json.dumps(row)) for row in rows])
        if kind != "force_pass":
            db.add(ReviewTask(task_type="new_full" if kind=="full" else "recheck", system_id=1,
                   review_run_id=run.id, status="succeeded", source_file_path=path.name,
                   source_file_size=path.stat().st_size, source_file_name=path.name, base_run_id=parent))
        return run.id


def test_shared_catalog_exact_files_permissions_and_reader(repository, tmp_path):
    rid = archive(tmp_path, repository, ["1.工程管理/a/部署.pdf", "1.工程管理/b/部署.pdf",
        "2.监控服务/监控手册.pdf", "2.监控服务/接口账号口令.xlsx", "2.监控服务/辅助.txt"])
    with patch.object(item_materials, "_catalog", wraps=item_materials._catalog) as scan:
        data = dossier_documents(repository, rid)
        assert scan.call_count == 1
    assert data["partial"] and "口令" not in str(data)
    docs = data["documents"]
    assert len(docs) == len(set(i["material_id"] for i in docs)) == 3
    assert all("path" not in i and "contents" not in str(i) for i in docs)
    with repository() as db:
        info = handover_dossier(db, rid)
        assert info["created_at"].endswith("Z") and info["review_domain"] == "B"
        assert info["operations"][0]["review_item_id"] == docs[-1]["review_item_id"]
        assert "fields" not in info
        for doc in docs:
            scope = item_materials.snapshot(db, rid, doc["review_item_id"])
            rows = item_materials.listing(scope, source_evidence.preview_deadline())["materials"]
            assert any(i["id"] == doc["material_id"] and i["file_name"] == doc["file_name"] for i in rows)
        assert handover_dossier(db, 999) is None
    assert dossier_documents(repository, 999) is None


def test_recheck_and_manual_choose_existing_material_chain(repository, tmp_path):
    a = archive(tmp_path, repository, ["1.工程管理/部署手册.pdf", "2.监控服务/监控手册.pdf"])
    b = archive(tmp_path, repository, ["1.工程管理/部署手册.pdf"], 2, a, "recheck")
    c = archive(tmp_path, repository, [], 3, b, "force_pass")
    for rid in (b,c):
        data = dossier_documents(repository, rid)
        assert not data["partial"]
        assert [i["evidence_run_no"] for i in data["documents"]] == [2,1]
        assert data["documents"][1]["inherited"]
    (tmp_path/"1.zip").unlink()
    assert dossier_documents(repository, c)["partial"]
    assert not dossier_documents(repository, c)["documents"]


def test_ambiguous_folder_and_mismatched_projection(repository, tmp_path):
    rid = archive(tmp_path, repository, ["1.工程管理/维护手册.pdf", "2.工程管理/维护手册.pdf"])
    assert dossier_documents(repository, rid)["partial"]
    with repository.begin() as db:
        db.query(ReviewItem).filter_by(item_name="工程管理").update({"item_name":"其他"})
    with repository() as db:
        assert all(not o["review_item_id"] for o in handover_dossier(db, rid)["operations"])
    assert dossier_documents(repository, rid)["documents"] == []


def test_malformed_snapshot_fails_closed(repository, tmp_path):
    rid = archive(tmp_path, repository, [])
    with repository.begin() as db:
        db.get(ReviewRun,rid).merged_report_json = "invalid json"
    with repository() as db, pytest.raises(source_evidence.EvidencePreviewError):
        handover_dossier(db,rid)
