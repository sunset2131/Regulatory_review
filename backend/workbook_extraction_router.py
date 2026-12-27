"""Run-scoped standardized workbook extraction APIs."""
import json
import logging
import lzma
import os
import stat
import zipfile
import zlib
from io import BytesIO
from typing import Literal
from xml.etree import ElementTree

from fastapi import APIRouter, HTTPException, Path, Query, Request, Response
from fastapi.responses import JSONResponse
from openpyxl import load_workbook
from sqlalchemy import select
from sqlalchemy.orm import load_only
from starlette.concurrency import run_in_threadpool

from config import REVIEW_MAX_UPLOAD_BYTES, setting, settings_scope
from db.session import SessionLocal
from db.models import K8SWorkbookExtraction, ReviewRun, System, WorkbookExtraction
from services.domain_catalog import ReviewDomainError, category_fields, normalize_review_domain_filter, rule_family, stored_review_domain
from services.material_archive import _member_path
from services.material_workbooks import password_header
from services.report_export import ReportExportLimitError, report_response_headers, sanitize_filename_component, system_display_name
from services.workbook_export import build_extractions_xlsx, build_monitor_xlsx
from services.monitor_command_service import generate_monitor_commands, monitor_sheet_candidate
from services.source_evidence import (
    EvidencePreviewError, EvidencePreviewSource, _archive_for_run, _matching_members,
    _read_source_member, preview_deadline, sensitive_member,
)
from services.topology_image import TOPOLOGY_SHEET, _xml
from services.workbook_extraction_service import (
    MAX_MEMBER_BYTES, MAX_MEMBERS, MAX_TOTAL_BYTES, MAX_SHEETS, MAX_ROWS, MAX_COLUMNS, MAX_CELLS,
    TEMPLATES, workbook_candidates,
    WorkbookRowPage, enqueue_summary_retry, extraction_summary, list_run_extractions, read_topology_picture,
)
from services.request_runtime import run_heavy

router = APIRouter(tags=["标准清单信息"])
logger = logging.getLogger(__name__)
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
HeaderView = Literal["original", "current"]
SourceKind = Literal["assets", "devices", "interfaces", "k8s"]


def _download_snapshot(system_id, run_id, export_type, review_domain=None):
    with SessionLocal() as db:
        options = {"sheet_filter": monitor_sheet_candidate, "keep_sheet_positions": True} if export_type == "monitor-commands" else {}
        result = list_run_extractions(db, system_id, run_id, review_domain=review_domain, **options)
        if result is None:
            raise HTTPException(status_code=404, detail={"code": "SYSTEM_NOT_FOUND", "message": "系统不存在。"})
        if result.get("not_found"):
            raise HTTPException(status_code=404, detail={"code": "REVIEW_RUN_NOT_FOUND", "message": "该系统下审核轮次不存在。"})
        name = system_display_name(db.get(System, system_id))
    try:
        if export_type == "monitor-commands":
            content = build_monitor_xlsx(generate_monitor_commands(result), name)
        else:
            content = build_extractions_xlsx(result, name)
    except ReportExportLimitError as exc:
        raise HTTPException(status_code=422, detail={"code": "XLSX_EXPORT_LIMIT_EXCEEDED", "message": str(exc)}) from exc
    prefix = sanitize_filename_component(name) or f"system-{system_id}"
    scope = "全部域" if result.get("review_domain") == "all" else f"{result.get('review_domain')}-第{result['run_no']}轮"
    filename = f"{prefix}-{scope}-{export_type}.xlsx"
    headers = report_response_headers(filename, result["review_run_id"], "xlsx")
    return Response(content=content, media_type=XLSX_MIME, headers=headers)


@router.get("/systems/{system_id}/monitor-commands.xlsx", summary="下载监控命令参考表")
async def download_monitor_commands(system_id: int, run_id: int | None = Query(None, ge=1), review_domain: str | None = Query(None)):
    return await run_heavy(_download_snapshot, system_id, run_id, "monitor-commands", review_domain)


@router.get("/systems/{system_id}/extractions.xlsx", summary="下载材料提取信息表")
async def download_extractions(system_id: int, run_id: int | None = Query(None, ge=1), review_domain: str | None = Query(None)):
    return await run_heavy(_download_snapshot, system_id, run_id, "extractions", review_domain)


def _sheet_page(db, result, kind, name, page):
    workbook = result["workbooks"].get(kind)
    sheet = next((sheet for sheet in (workbook or {}).get("sheets", []) if sheet["name"] == name), None)
    if sheet is None:
        raise HTTPException(404, detail={"code": "EXTRACTION_SHEET_NOT_FOUND", "message": "工作簿或工作表不存在。"})
    rows = sheet.get("rows", [])
    headers = sheet.get("headers", [])
    if "filtered_row_count" not in sheet:
        # In merged mode the same selector is already applied to each domain before aligning row values.
        page.map_columns(sheet, result["review_domain"], range(len(headers)))
        rows = page.select(rows, result["review_domain"], None, headers)
    payload = {key: value for key, value in result.items() if key != "workbooks"}
    payload.update(workbook_type=kind, sheet_name=name, headers=headers, row_count=page.row_count,
                   total=page.total, offset=page.offset, limit=page.limit, rows=rows,
                   source_review_domain=page.source_domain or "all")
    if sheet.get("headers_projected"):
        payload["headers_projected"] = True
    if page.exclude_samples:
        payload["sample_count"] = page.sample_count
    if page.include_source:
        payload["row_sources"] = page.source_details(db, result, kind, len(headers))
    return payload


def _extraction_response(
    system_id, run_id, mode="full", workbook_type=None, sheet_name=None, offset=0, limit=100, query="",
    review_domain=None, source_review_domain=None, header_view="original", exclude_samples=False, include_source=False,
    exclude_sequence_from_search=False,
):
    source_domain = normalize_review_domain_filter(source_review_domain)
    search = query.strip().casefold()
    try:
        with SessionLocal() as db:
            if mode in {"summary", "rows", "metadata"}:
                sheet_filter = (lambda _kind, sheet: sheet.get("name") == sheet_name) if mode == "rows" else None
                row_page = WorkbookRowPage(
                    offset, limit, search, source_domain, exclude_samples=exclude_samples, include_source=include_source,
                    exclude_sequence_from_search=exclude_sequence_from_search,
                ) if mode == "rows" else None
                result = list_run_extractions(db, system_id, run_id, summary_only=mode == "summary",
                                              metadata_only=mode == "metadata", workbook_type=workbook_type,
                                              review_domain=review_domain, header_view=header_view,
                                              header_sheet_name=sheet_name, sheet_filter=sheet_filter, row_page=row_page)
                if row_page and result and not result.get("not_found"):
                    result = _sheet_page(db, result, workbook_type, sheet_name, row_page)
            else:
                result = list_run_extractions(db, system_id, run_id, review_domain=review_domain)
    except (ReviewDomainError, HTTPException):
        raise
    except Exception:
        logger.exception("读取标准清单提取结果失败: system_id=%s run_id=%s", system_id, run_id)
        raise
    if result is None:
        raise HTTPException(status_code=404, detail={"code": "SYSTEM_NOT_FOUND", "message": "系统不存在。"})
    if result.get("not_found"):
        raise HTTPException(status_code=404, detail={"code": "REVIEW_RUN_NOT_FOUND", "message": "该系统下审核轮次不存在。"})
    category = {key: result[key] for key in ("domain", "review_domain", "system_type")}
    category.update({key: result[key] for key in ("review_domains", "business_domains", "system_types", "source_runs", "domain_run_no") if key in result})
    if mode == "metadata":
        result["summary"] = extraction_summary(result)
        for workbook in result["workbooks"].values():
            workbook["sheets"] = [
                {
                    "name": sheet["name"],
                    "headers": sheet.get("headers", []),
                    "row_count": sheet.get("row_count", len(sheet.get("rows", []))),
                    **({"headers_projected": True} if sheet.get("headers_projected") else {}),
                    **({"images": sheet.get("images", []),
                        "image_preview_restricted": False}
                       if sheet["name"] == TOPOLOGY_SHEET else {}),
                }
                for sheet in workbook["sheets"]
            ]
    elif mode == "summary":
        result = {"system_id": result["system_id"], "review_run_id": result["review_run_id"], "run_no": result["run_no"], "summary": extraction_summary(result)}
    if mode == "full":
        result["summary"] = extraction_summary(result)
    result.update(category)
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@router.get("/systems/{system_id}/extractions")
async def get_system_extractions(system_id: int, run_id: int | None = Query(None, ge=1), review_domain: str | None = Query(None)):
    return await run_heavy(_extraction_response, system_id, run_id, "full", None, None, 0, 100, "", review_domain)


@router.get("/systems/{system_id}/extractions/metadata")
async def get_extraction_metadata(system_id: int, run_id: int | None = Query(None, ge=1), review_domain: str | None = Query(None), header_view: HeaderView = "original"):
    return await run_heavy(_extraction_response, system_id, run_id, "metadata", None, None, 0, 100, "", review_domain, None, header_view)


@router.get("/systems/{system_id}/extractions/rows")
async def get_extraction_rows(
    system_id: int, workbook_type: str = Query(..., pattern="^(interfaces|assets|k8s|devices|accounts)$"),
    sheet_name: str = Query(..., min_length=1, max_length=200), run_id: int | None = Query(None, ge=1),
    offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=200), q: str = Query("", max_length=200),
    review_domain: str | None = Query(None), source_review_domain: str | None = Query(None),
    header_view: HeaderView = "original", exclude_samples: bool = False, include_source: bool = False,
    exclude_sequence_from_search: bool = False,
):
    """内部工作表。示例排除在搜索和分页前按整张表计算。来源列为原始 Excel 列字母或 null。"""
    return await run_heavy(_extraction_response, system_id, run_id, "rows", workbook_type, sheet_name, offset, limit,
                           q, review_domain, source_review_domain, header_view, exclude_samples, include_source,
                           exclude_sequence_from_search)


def _source_snapshot(db, system_id, run_id, kind):
    model = K8SWorkbookExtraction if kind == "k8s" else WorkbookExtraction
    query = select(ReviewRun, model.status, model.source_run_id, model.source_file).join(
        model, model.review_run_id == ReviewRun.id,
    ).options(load_only(
        ReviewRun.id, ReviewRun.system_id, ReviewRun.review_domain, ReviewRun.domain, ReviewRun.review_type,
    )).where(ReviewRun.id == run_id, ReviewRun.system_id == system_id, model.system_id == system_id)
    if model is WorkbookExtraction:
        query = query.where(model.workbook_type == kind)
    return db.execute(query).one_or_none()


def _workbook_source(db, system_id, run_id, kind):
    missing = {"code": "WORKBOOK_SOURCE_NOT_FOUND", "message": "该轮没有可下载的源工作簿。"}
    snapshot = _source_snapshot(db, system_id, run_id, kind)
    if not snapshot or not snapshot.source_file or not snapshot.source_run_id:
        raise HTTPException(404, detail=missing)
    run = snapshot.ReviewRun
    domain = stored_review_domain(run.review_domain, run.domain)
    # Inherited extractions store the original ready run, even after several rechecks.
    if snapshot.status == "inherited" and snapshot.source_run_id != run_id:
        origin = _source_snapshot(db, system_id, snapshot.source_run_id, kind)
    elif snapshot.status == "ready" and snapshot.source_run_id == run_id:
        origin = snapshot
    else:
        raise HTTPException(404, detail=missing)
    if (not origin or origin.status != "ready" or origin.source_run_id != origin.ReviewRun.id
            or origin.source_file != snapshot.source_file
            or stored_review_domain(origin.ReviewRun.review_domain, origin.ReviewRun.domain) != domain):
        raise HTTPException(404, detail=missing)
    family = rule_family(domain)
    path = _member_path(origin.source_file)
    if (kind == "accounts" or kind not in TEMPLATES.get(family, {}) or sensitive_member(path)
            or not workbook_candidates(path, family, kind)):
        raise HTTPException(404, detail=missing)
    return EvidencePreviewSource(_archive_for_run(db, origin.ReviewRun), path, None, exact_path=True)


def _read_workbook_source(source):
    # Use the same protected, exact-path archive reader as evidence preview.
    with source.archive.open("rb") as stream:
        if os.fstat(stream.fileno()).st_size > setting("REVIEW_MAX_UPLOAD_BYTES", REVIEW_MAX_UPLOAD_BYTES):
            raise ValueError("Upload limit exceeded")
        with zipfile.ZipFile(stream) as archive:
            [(name, info)] = _matching_members(archive, source, preview_deadline())
            if any(entry.file_size > MAX_MEMBER_BYTES for entry in archive.infolist()):
                raise ValueError("Archive member limit exceeded")
            content = _read_source_member(archive, info, name)
    # An extra or hidden account sheet cannot be removed from an original-byte download.
    with zipfile.ZipFile(BytesIO(content)) as book:
        entries = book.infolist()
        if len(entries) > MAX_MEMBERS or sum(entry.file_size for entry in entries) > MAX_TOTAL_BYTES:
            raise ValueError("Workbook limit exceeded")
        parts = set()
        for entry in entries:
            part = _member_path(entry.orig_filename).casefold()
            if (part in parts or "vbaproject" in part or stat.S_ISLNK(entry.external_attr >> 16)
                    or entry.flag_bits & 1 or entry.file_size > MAX_MEMBER_BYTES):
                raise ValueError("Unsafe workbook member")
            parts.add(part)
        sheets = _xml(book, "xl/workbook.xml").findall(".//{*}sheet")
        if not sheets or any(sensitive_member("".join(sheet.get("name", "").split())) for sheet in sheets):
            raise ValueError("Unavailable workbook")
    # Inspect hidden and non-template sheets too. Never strip data from an original download.
    workbook = load_workbook(BytesIO(content), read_only=True, keep_links=False)
    try:
        if len(workbook.worksheets) > MAX_SHEETS:
            raise ValueError("Workbook limit exceeded")
        cells = 0
        for sheet in workbook.worksheets:
            sheet.reset_dimensions()
            for number, row in enumerate(sheet.iter_rows(values_only=True), 1):
                cells += len(row)
                if number > MAX_ROWS or len(row) > MAX_COLUMNS or cells > MAX_CELLS:
                    raise ValueError("Workbook limit exceeded")
                if any(isinstance(value, str) and password_header(value) for value in row):
                    raise ValueError("Unavailable workbook")
    finally:
        workbook.close()
    return content


@settings_scope()
def _download_workbook_source(system_id, run_id, kind):
    try:
        with SessionLocal() as db:
            source = _workbook_source(db, system_id, run_id, kind)
        content = _read_workbook_source(source)
    except (EvidencePreviewError, OSError, ValueError, KeyError, EOFError, RuntimeError, ElementTree.ParseError,
            zipfile.BadZipFile, lzma.LZMAError, zlib.error):
        raise HTTPException(409, detail={"code": "WORKBOOK_SOURCE_UNAVAILABLE",
                                         "message": "源工作簿已不可用或无法安全下载，请核对原始材料。"}) from None
    stem = sanitize_filename_component(source.path.rsplit("/", 1)[-1][:-5]) or kind
    headers = report_response_headers(f"{stem}.xlsx", run_id, "xlsx")
    return Response(content=content, media_type=XLSX_MIME, headers=headers)


@router.get("/systems/{system_id}/runs/{run_id}/extractions/source/{kind}.xlsx", summary="下载本轮提取的源工作簿")
async def download_workbook_source(kind: SourceKind, system_id: int = Path(ge=1), run_id: int = Path(ge=1)):
    return await run_heavy(_download_workbook_source, system_id, run_id, kind, wait_timeout=1)


def _topology_picture_response(system_id: int, run_id: int, image_id: str):
    not_found = {"code": "TOPOLOGY_IMAGE_NOT_FOUND", "message": "找不到该轮的拓扑图。"}
    with SessionLocal() as db:
        snapshot = db.execute(select(WorkbookExtraction.source_file, WorkbookExtraction.metadata_json).where(
            WorkbookExtraction.system_id == system_id, WorkbookExtraction.review_run_id == run_id,
            WorkbookExtraction.source_run_id == run_id, WorkbookExtraction.workbook_type == "assets",
        )).one_or_none()
        run = db.get(ReviewRun, run_id, options=[load_only(ReviewRun.id, ReviewRun.system_id)])
        if run is None or run.system_id != system_id or not snapshot or not snapshot.source_file:
            raise HTTPException(404, detail=not_found)
        sheets = json.loads(snapshot.metadata_json or "[]")
        diagram = next((sheet for sheet in sheets if sheet["name"] == TOPOLOGY_SHEET), {})
        if not any(image["id"] == image_id for image in diagram.get("images", [])):
            raise HTTPException(404, detail=not_found)
        try:
            archive = _archive_for_run(db, run)
        except EvidencePreviewError as error:
            raise HTTPException(404, detail={"code": "TOPOLOGY_ARCHIVE_MISSING", "message": "原始材料压缩包已不可用。"}) from error
    result = read_topology_picture(archive, snapshot.source_file, image_id)
    if result is None:
        raise HTTPException(404, detail=not_found)
    descriptor, content = result
    return Response(content=content, media_type=descriptor["media_type"], headers={
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    })


@router.get("/systems/{system_id}/runs/{run_id}/extractions/topology/{image_id}")
async def get_topology_picture(system_id: int, run_id: int, image_id: str = Path(pattern="^[0-9a-f]{64}$")):
    return await run_heavy(_topology_picture_response, system_id, run_id, image_id, wait_timeout=1)


@router.get("/systems/{system_id}/extractions/assets-summary")
async def get_extraction_summary(system_id: int, run_id: int | None = Query(None, ge=1), review_domain: str | None = Query(None)):
    return await run_in_threadpool(_extraction_response, system_id, run_id, "summary", None, None, 0, 100, "", review_domain)


def _monitor_response(system_id, run_id, review_domain=None):
    """只读已提取清单，不调用 AI、不执行命令；缺参返回待填模板。"""
    try:
        with SessionLocal() as db:
            result = list_run_extractions(db, system_id, run_id, review_domain=review_domain,
                                          sheet_filter=monitor_sheet_candidate, keep_sheet_positions=True)
    except ReviewDomainError:
        raise
    except Exception:
        logger.exception("生成监控命令参考失败: system_id=%s run_id=%s", system_id, run_id)
        raise
    if result is None:
        raise HTTPException(status_code=404, detail={"code": "SYSTEM_NOT_FOUND", "message": "系统不存在。"})
    if result.get("not_found"):
        raise HTTPException(status_code=404, detail={"code": "REVIEW_RUN_NOT_FOUND", "message": "该系统下审核轮次不存在。"})
    return JSONResponse(generate_monitor_commands(result), headers={"Cache-Control": "no-store"})


@router.get("/systems/{system_id}/monitor-commands", summary="按审核轮次生成双 Shell 监控参考命令")
async def get_system_monitor_commands(system_id: int, run_id: int | None = Query(None, ge=1), review_domain: str | None = Query(None)):
    return await run_heavy(_monitor_response, system_id, run_id, review_domain)


@router.post("/systems/{system_id}/runs/{run_id}/extractions/assets-summary/retry", status_code=202)
def retry_asset_summary(system_id: int, run_id: int, request: Request):
    manager = getattr(request.app.state, "workbook_summary_manager", None)
    if manager is None or not manager.ready:
        raise HTTPException(status_code=503, detail={"code": "EXTRACTION_SUMMARY_WORKER_UNAVAILABLE", "message": "系统概述后台服务暂不可用。"})
    with SessionLocal() as db:
        result = enqueue_summary_retry(db, system_id, run_id)
        if result is None:
            raise HTTPException(status_code=404, detail={"code": "REVIEW_RUN_NOT_FOUND", "message": "该系统下审核轮次不存在。"})
        if isinstance(result, str):
            raise HTTPException(status_code=409, detail={"code": "ASSET_EXTRACTION_UNAVAILABLE", "message": "该轮没有可用于生成概述的清单内容。"})
        run = db.get(ReviewRun, run_id)
        payload = {"status": result.summary_status, "system_id": system_id, "review_run_id": run_id, **category_fields(stored_review_domain(run.review_domain, run.domain))}
    if payload["status"] == "pending":
        manager.wake()
    return payload
