"""Read-only workbook projection shared by reviews, extractions and monitoring."""
from __future__ import annotations

import hashlib
import json
import os
import re
from collections import defaultdict
from functools import lru_cache
from io import BytesIO

from fastapi import HTTPException, Response
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import defer

from db.models import K8SWorkbookExtraction, ReviewRun, WorkbookExtraction
from services.asset_ledger import validation
from services.asset_ledger.registry import CURRENT_HEADERS, NEW_OS_TABLES, TABLES, WORKBOOK_TABLES, normalize_header
from services.domain_catalog import stored_review_domain
from services.integration_privacy import bind_id, clean, collect_private_values, restricted
from services.monitor_command_service import generate_monitor_commands
from services.report_export import ReportExportLimitError
from services.review_domain_state import run_domain_condition
from services.source_evidence import EvidencePreviewError, _archive_for_run
from services.topology_image import MAX_BYTES, MAX_PIXELS, RASTER_TYPES, TOPOLOGY_SHEET
from services.workbook_export import build_extractions_xlsx, build_monitor_xlsx
from services.workbook_extraction_service import TEMPLATES, read_topology_picture
from services.workbook_header_view import apply_current_header_view

_EXCLUDED = {"owner", "hardware_vendor_contact", "handler", "database_user", "private_key_file_path",
             "remarks", "notes", "current_issues"}
_HEADERS = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}


def _context(run):
    return {"system_id": run.system_id, "review_run_id": run.id,
            "review_domain": stored_review_domain(run.review_domain, run.domain)}


def _sources(run):
    return select(ReviewRun.id).where(
        ReviewRun.system_id == run.system_id, run_domain_condition(_context(run)["review_domain"]),
        (ReviewRun.id == run.id) | (ReviewRun.run_no < run.run_no),
    )


def _snapshots(db, run):
    # Resolve the stored source before loading any sheet. A cleared source cannot
    # be substituted with the system's latest workbook or a different domain.
    kinds = set(TEMPLATES[_context(run)["review_domain"]]) - {"accounts"}
    for model in (WorkbookExtraction, K8SWorkbookExtraction):
        statement = select(model).options(defer(model.metadata_json)).where(
            model.system_id == run.system_id, model.review_run_id == run.id,
            model.source_run_id.in_(_sources(run)) | (
                model.source_run_id.is_(None) & model.status.in_(("missing", "failed"))
            ),
        )
        if model is WorkbookExtraction:
            statement = statement.options(defer(model.summary_input_json)).where(model.workbook_type.in_(kinds))
        else:
            if "k8s" not in kinds:
                continue
            statement = statement.options(defer(model.comparison_json))
        for book in db.scalars(statement):
            yield getattr(book, "workbook_type", "k8s"), book


def _codes(kind, sheet):
    if kind in ("assets", "k8s") and validation.is_k8s_sheet_name(sheet.get("name")):
        return ["k8s_service"]
    candidates = WORKBOOK_TABLES[kind] + (NEW_OS_TABLES if kind == "devices" else ())
    return [code for code in dict.fromkeys(candidates)
            if code != "user_plan" and validation.find_sheet([sheet], code)]


def _columns(code, headers):
    # Match each column by its registered label, even for partial or reordered
    # historical layouts. Never shift hidden cells into a neighbouring column.
    labels = {normalize_header(label): key for label, key in (*TABLES[code]["fields"], *CURRENT_HEADERS[code])}
    labels.update({normalize_header(label): key for label, key in validation.HEADER_ALIASES.get(code, {}).items()})
    if code == "k8s_service":
        labels[""] = "category"
    seen = set()
    for index, label in enumerate(headers):
        normalized = normalize_header(label)
        key = labels.get(normalized)
        if not key or key in seen or (not normalized and index) or key in _EXCLUDED:
            continue
        if restricted(key) or restricted(str(label)):
            continue
        seen.add(key)
        yield index, {"code": key, "label": str(label or "分类")}


def _private_cells(kind, sheets):
    """Also mask contact names repeated in public fields or the saved summary."""
    names = set()
    for sheet in sheets:
        for code in _codes(kind, sheet):
            headers, rows = validation.table_section(sheet, code)
            for index, label in enumerate(headers):
                if restricted(label):
                    values = {row["values"][index] for row in rows if index < len(row.get("values") or [])
                              and isinstance(row["values"][index], str)}
                    for value in values:
                        names.update(collect_private_values({str(label): value}))
    return names


def _rows(sheet, book, kind, domain, safe_text):
    columns, rows = {}, []
    for code in _codes(kind, sheet):
        headers, section = validation.table_section(sheet, code)
        visible = list(_columns(code, headers))
        columns.update((column["code"], column) for _, column in visible)
        if not visible:
            continue
        for row in section:
            if (row.get("source_review_domain", domain) != domain
                    or row.get("source_run_id", book.source_run_id) != book.source_run_id):
                continue
            values = row.get("values") or []
            fields, withheld = {}, []
            for index, column in visible:
                key = column["code"]
                value = values[index] if index < len(values) else None
                # Never expose stored formulas or cached cell objects.
                if isinstance(value, str):
                    fields[key] = safe_text(value)
                else:
                    fields[key] = value if isinstance(value, (bool, float, int)) else None
                if value is not None and fields[key] != value:
                    withheld.append(key)
            rows.append({"table_code": code, "row_number": row.get("row_number"), "source_run_id": book.source_run_id,
                         "fields": fields, "withheld": withheld,
                         "is_sample": bool(row.get("is_sample") or validation.is_example_row(values))})
    return list(columns.values()), sorted(rows, key=lambda row: row["row_number"] or 0)


def _approved(digest):
    allowed = os.environ.get("AUTH_REVIEW_READ_APPROVED_IMAGES", "").lower().split(",")
    return (isinstance(digest, str) and bool(re.fullmatch("[0-9a-f]{64}", digest))
            and digest in {value.strip() for value in allowed})


def _images(run, sheet):
    for image in sheet.get("images", []):
        digest = image.get("id", "")
        if _approved(digest):
            yield {"image_id": bind_id("image", run.id, digest), "status": "approved",
                   "width": image.get("width"), "height": image.get("height")}
        else:
            yield {"status": "restricted"}


def _summary(db, book, kind, private):
    if kind not in {"assets", "devices"} or not book.summary_status or not book.source_run_id:
        return None
    if book.summary_source_run_id not in (None, book.source_run_id):
        return None
    source = book
    if book.summary_inherited and book.summary_status in ("pending", "generating"):
        source = db.execute(select(WorkbookExtraction.summary_status, WorkbookExtraction.summary_text).where(
            WorkbookExtraction.system_id == book.system_id, WorkbookExtraction.workbook_type == kind,
            WorkbookExtraction.review_run_id == book.source_run_id,
            WorkbookExtraction.source_run_id == book.source_run_id,
        )).one_or_none()
    if source:
        return {"status": source.summary_status, "text": clean(source.summary_text, private_values=private),
                "source_run_id": book.source_run_id}


def tables(db, run, *, header_view="original"):
    result = []
    context = _context(run)
    sources, private = [], set()
    for kind, book in _snapshots(db, run):
        sheets = json.loads(book.sheets_json) if book.source_run_id else []
        # Extraction stores the two sections of 系统信息 only in the comparison
        # snapshot, alongside potential private data. Reapply the same projection.
        if (kind in {"assets", "devices"} and book.source_run_id
                and not any(s.get("name") == "系统信息" for s in sheets)):
            sheets.extend(s for s in json.loads(book.comparison_json) if s.get("name") == "系统信息")
        private.update(_private_cells(kind, sheets))
        sources.append((kind, book, sheets))

    @lru_cache(maxsize=2048)
    def safe_text(text):
        return clean(text, private_values=private)

    for kind, book, sheets in sources:
        changes = json.loads(book.changes_json or "{}")
        if header_view == "current":
            apply_current_header_view([(kind, changes.get("template_version"), sheets)])
        previous = changes.get("from_run_id")
        if previous and db.scalar(_sources(run).where(ReviewRun.id == previous)) is None:
            changes = {"status": "unavailable"}
        delta = {key: changes[key] for key in ("status", "from_run_id", "template_version") if key in changes}
        for key in ("added", "removed", "changed"):
            if key in changes:
                delta[key] = [name for name in changes[key] if name == TOPOLOGY_SHEET or _codes(kind, {"name": name})]
        changes = clean(delta, private_values=private)
        summary = _summary(db, book, kind, private)
        for sheet in sheets or [{}]:
            name = sheet.get("name")
            columns, rows = _rows(sheet, book, kind, context["review_domain"], safe_text)
            images = list(_images(run, sheet)) if name == TOPOLOGY_SHEET and kind == "assets" else []
            if name and not columns and name != TOPOLOGY_SHEET:
                continue
            result.append({**context, "source_run_id": book.source_run_id, "workbook_type": kind,
                           "status": book.status, "sheet_name": name, "columns": columns, "rows": rows,
                           "row_count": len(rows), "images": images, "summary": summary, "changes": changes})
    return sorted(result, key=lambda table: (table["workbook_type"], table["sheet_name"] or ""))


def _sheet(table, *, export=False):
    columns = table["columns"]
    by_code = {}
    if not export and table["rows"]:
        by_code = {key: label for label, key in CURRENT_HEADERS[table["rows"][0]["table_code"]] if label}
    headers = (["原始行号"] if export else []) + [by_code.get(col["code"], col["label"]) for col in columns]
    records = []
    for row in table["rows"]:
        if row["is_sample"] and not export:
            continue
        # A masked URL or host must generate an incomplete monitoring template,
        # never a "ready" command that uses the mask as a live parameter.
        values = [row["row_number"]] if export else []
        for column in columns:
            key = column["code"]
            values.append(None if not export and key in row["withheld"] else row["fields"].get(key))
        records.append({"row_number": row["row_number"], "values": values})
    return {"name": table["sheet_name"], "headers": headers, "rows": records}


def monitor(db, run):
    context = _context(run)
    books = {}
    for table in tables(db, run):
        book = books.setdefault(table["workbook_type"], {"status": table["status"],
                                "source_run_id": table["source_run_id"], "sheets": []})
        book["sheets"].append(_sheet(table))
    payload = generate_monitor_commands({**context, "workbooks": books})
    return [{**context, "category": category["key"], **item}
            for category in payload["categories"] for item in category["items"]]


def xlsx(rows, *, monitor=False):
    """Rebuild from projected records, never copy source files or workbook metadata."""
    try:
        if monitor:
            groups = defaultdict(list)
            for row in rows:
                groups[row["category"]].append(row)
            categories = [{"key": key, "items": items} for key, items in groups.items()]
            content = build_monitor_xlsx({"categories": categories}, "监控参考")
        else:
            books = {}
            for table in rows:
                book = books.setdefault(table["workbook_type"], {"summary": table["summary"], "sheets": []})
                if table["columns"]:
                    book["sheets"].append(_sheet(table, export=True))
            content = build_extractions_xlsx({"workbooks": books}, "审核清单")
    except ReportExportLimitError:
        raise HTTPException(409, "数据超过表格容量，请使用 JSON 分页读取。") from None
    filename = "monitor-commands.xlsx" if monitor else "extractions.xlsx"
    return Response(content, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={**_HEADERS, "Content-Disposition": f'attachment; filename="{filename}"'})


def topology(db, run, image_id, *, verify_source=None):
    missing = HTTPException(404, "该拓扑图不可用。")
    if not _approved(image_id):
        raise missing
    book = db.execute(select(WorkbookExtraction.source_run_id, WorkbookExtraction.metadata_json).where(
        WorkbookExtraction.system_id == run.system_id, WorkbookExtraction.review_run_id == run.id,
        WorkbookExtraction.workbook_type == "assets", WorkbookExtraction.source_run_id.in_(_sources(run)),
    )).one_or_none()
    if not book or not any(image.get("id") == image_id for sheet in json.loads(book.metadata_json)
                           if sheet.get("name") == TOPOLOGY_SHEET for image in sheet.get("images", [])):
        raise missing
    source = db.scalar(select(WorkbookExtraction).where(
        WorkbookExtraction.system_id == run.system_id, WorkbookExtraction.review_run_id == book.source_run_id,
        WorkbookExtraction.workbook_type == "assets", WorkbookExtraction.source_run_id == book.source_run_id,
    ).options(defer(WorkbookExtraction.sheets_json), defer(WorkbookExtraction.comparison_json)))
    if not source or not source.source_file:
        raise missing
    try:
        archive = _archive_for_run(db, db.get(ReviewRun, book.source_run_id))
    except EvidencePreviewError:
        raise missing from None
    result = read_topology_picture(archive, source.source_file, image_id)
    if not result or hashlib.sha256(result[1]).hexdigest() != image_id:
        raise missing
    # Only the visible first frame is approved. Discard metadata, trailing data,
    # additional frames and hidden RGB pixels under transparent regions.
    try:
        with Image.open(BytesIO(result[1]), formats=tuple(RASTER_TYPES)) as image:
            if image.width * image.height > MAX_PIXELS:
                raise missing
            with Image.new("RGB", image.size, "white") as canvas, image.convert("RGBA") as frame:
                canvas.paste(frame, mask=frame)
                output = BytesIO()
                canvas.save(output, format="PNG")
    except (OSError, ValueError, SyntaxError, RuntimeError, EOFError, Image.DecompressionBombError):
        raise missing from None
    if output.tell() > MAX_BYTES or not _approved(image_id):
        raise missing
    if verify_source:
        db.close()
        verify_source([book.source_run_id])
    return Response(output.getvalue(), media_type="image/png", headers=_HEADERS)
