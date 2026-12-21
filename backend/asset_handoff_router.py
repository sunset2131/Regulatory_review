"""Service-only read access to reviewed asset snapshots."""
import hashlib
import lzma
import zipfile
import zlib
from xml.etree import ElementTree

from fastapi import APIRouter, HTTPException, Query, Request, Response
from sqlalchemy import select

from config import settings_scope
from db.models import ReviewRun
from db.session import SessionLocal
from services.asset_handoff import candidates, verified_sheets
from services.asset_handoff_fields import excluded_fields, project_page, snapshot_copy
from services.asset_handoff_source import check_original
from services.request_runtime import run_heavy
from services.source_evidence import EvidencePreviewError
from workbook_extraction_router import XLSX_MIME, _read_workbook_source, _workbook_source

router = APIRouter(prefix="/integration/v1/asset-handoffs", tags=["审核资产只读交接"])
_ITEM = "/{system_id}/{review_domain}/{run_id}/{kind}"
_RUNS = select(ReviewRun.id, ReviewRun.system_id, ReviewRun.review_domain).where(
    ReviewRun.review_type.in_(("full", "recheck")), ReviewRun.status.in_(("passed", "failed")),
)


def _missing():
    return HTTPException(404, detail={"code": "HANDOFF_NOT_FOUND", "message": "没有可交接的审核快照。"})


def _authorized(request, system_id, domain, kind=None, *, source=False):
    scope = getattr(request.state, "integration_scope", None)
    if not scope or not getattr(request.state, "asset_handoff", False):
        raise HTTPException(403, detail={"code": "AUTH_SERVICE_SCOPE", "message": "需要交接服务凭证。"})
    ids = scope["system_ids"]
    if (kind is not None and kind not in scope["kinds"]) or (source and not scope["allow_source"]):
        raise _missing()
    if ((system_id is not None and ids is not None and system_id not in ids)
            or domain is not None and domain not in scope["domains"]):
        raise _missing()
    stmt = _RUNS.where(ReviewRun.review_domain.in_(scope["domains"]))
    if ids is not None:
        stmt = stmt.where(ReviewRun.system_id.in_(ids))
    if system_id is not None:
        stmt = stmt.where(ReviewRun.system_id == system_id)
    if domain is not None:
        stmt = stmt.where(ReviewRun.review_domain == domain)
    return stmt


@router.get("")
def list_handoffs(request: Request, system_id: int | None = Query(None, ge=1, le=2147483647),
                  review_domain: str | None = None, before_run_id: int | None = Query(None, ge=1, le=2147483647),
                  limit: int = Query(20, ge=1, le=50)):
    stmt = _authorized(request, system_id, review_domain)
    if before_run_id is not None:
        stmt = stmt.where(ReviewRun.id < before_run_id)
    with SessionLocal() as db:
        runs = db.execute(stmt.order_by(ReviewRun.id.desc()).limit(limit + 1)).all()
        scope = request.state.integration_scope
        items = [entry for entry in candidates(db, runs[:limit]) if entry["kind"] in scope["kinds"]]
        if not scope["allow_source"]:
            for entry in items:
                entry["source_policy"] = "restricted"
        return {"schema_version": 1, "items": items,
                "next_before_run_id": runs[limit - 1].id if len(runs) > limit else None}


def _read(db, stmt, run_id, kind):
    runs = db.execute(stmt.where(ReviewRun.id == run_id)).all()
    entry = next((item for item in candidates(db, runs) if item["kind"] == kind), None)
    if not entry:
        raise _missing()
    sheets = verified_sheets(db, entry)
    if not sheets:
        raise HTTPException(409, detail={"code": "HANDOFF_SNAPSHOT_UNAVAILABLE", "message": "审核快照校验失败。"})
    return entry, sheets


def _page(stmt, run_id, kind, offset, limit):
    with SessionLocal() as db:
        entry, sheets = _read(db, stmt, run_id, kind)
    rows, total = project_page(kind, sheets, offset, limit)
    return {"schema_version": 1, **entry, "excluded_fields": excluded_fields(kind), "items": rows,
            "total": total, "offset": offset, "limit": limit}


@router.get(_ITEM)
async def handoff_rows(request: Request, system_id: int, review_domain: str, run_id: int, kind: str,
                       offset: int = Query(0, ge=0, le=1000000), limit: int = Query(100, ge=1, le=200)):
    stmt = _authorized(request, system_id, review_domain, kind)
    page = await run_heavy(_page, stmt, run_id, kind, offset, limit, wait_timeout=1)
    if not request.state.integration_scope["allow_source"]:
        page["source_policy"] = "restricted"
    return page


@settings_scope()
def _download(stmt, run_id, kind, original):
    try:
        with SessionLocal() as db:
            entry, sheets = _read(db, stmt, run_id, kind)
            if original:
                if entry["source_policy"] == "restricted":
                    raise ValueError("Restricted original")
                source = _workbook_source(db, entry["system_id"], entry["source_run_id"], kind)
        if original:
            content = _read_workbook_source(source)
            if hashlib.sha256(content).hexdigest() != entry["source_sha256"]:
                raise ValueError("Source mismatch")
            check_original(content, kind, sheets)
        else:
            content = snapshot_copy(kind, sheets)
    except (EvidencePreviewError, OSError, ValueError, KeyError, EOFError, RuntimeError, ElementTree.ParseError,
            zipfile.BadZipFile, lzma.LZMAError, zlib.error):
        raise HTTPException(409, detail={"code": "HANDOFF_FILE_UNAVAILABLE",
                                         "message": "文件受限、不可用或校验失败。"}) from None
    digest = hashlib.sha256(content).hexdigest()
    label = "source" if original else "snapshot"
    return Response(content, media_type=XLSX_MIME, headers={
        "Content-Disposition": f'attachment; filename="{kind}-{run_id}-{label}.xlsx"',
        "ETag": f'"{digest}"', "X-Content-SHA256": digest, "X-Source-SHA256": entry["source_sha256"],
        "X-Content-Type-Options": "nosniff",
    })


@router.get(_ITEM + "/source.xlsx")
async def handoff_source(request: Request, system_id: int, review_domain: str, run_id: int, kind: str):
    stmt = _authorized(request, system_id, review_domain, kind, source=True)
    return await run_heavy(_download, stmt, run_id, kind, True, wait_timeout=1)


@router.get(_ITEM + "/snapshot.xlsx")
async def handoff_copy(request: Request, system_id: int, review_domain: str, run_id: int, kind: str):
    stmt = _authorized(request, system_id, review_domain, kind)
    return await run_heavy(_download, stmt, run_id, kind, False, wait_timeout=1)
