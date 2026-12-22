"""Read-only partner material catalog and approval-bound document views."""
from __future__ import annotations

import hashlib
import lzma
import os
import re
import zipfile
import zlib
from collections import defaultdict
from dataclasses import replace
from threading import Event

from fastapi import HTTPException, Response

from db.models import ReviewRun
from services import evidence_comparison, evidence_markdown, item_materials, material_archive
from services import source_evidence as evidence
from services.domain_catalog import stored_review_domain
from services.integration_privacy import bind_id, clean, restricted

_APPROVALS = "AUTH_REVIEW_READ_APPROVED_MATERIALS"
_ARCHIVE_ERRORS = (OSError, ValueError, EOFError, RuntimeError, zipfile.BadZipFile, lzma.LZMAError, zlib.error)


def _approvals():
    return {digest for part in os.getenv(_APPROVALS, "").split(",")
            if re.fullmatch("[a-f0-9]{64}", digest := part.strip().lower())}


def _restricted():
    return HTTPException(409, detail={"code": "restricted", "message": "材料不可公开或来源已变化。"})


def _allowed(member):
    return member and member["access"] == "ready" and not restricted(member["file"])


def _approved_bytes(member, approved):
    if not approved or not _allowed(member):
        return None
    try:
        content = material_archive._read_member(member)
    except _ARCHIVE_ERRORS:
        return None
    if content and hashlib.sha256(content).hexdigest() in approved:
        return content
    return None


def _approved_entries(versions, approved, deadline):
    """Read a ZIP directory once per item even if it contains thousands of files."""
    result = set()
    if not approved:
        return result
    groups = defaultdict(list)
    for pair in versions:
        for member in pair:
            if _allowed(member):
                groups[member["archive"]].append(member)
    for path, members in groups.items():
        try:
            with path.open("rb") as stream, zipfile.ZipFile(stream) as archive:
                stamp = material_archive._archive_stamp(stream)
                entries = archive.infolist()
                for member in members:
                    index = member["ordinal"]
                    if stamp != member["stamp"] or index >= len(entries):
                        continue
                    entry = entries[index]
                    if material_archive._identity(entry) != member["identity"]:
                        continue
                    digest = hashlib.sha256()
                    with archive.open(entry) as source:
                        while block := source.read(128 * 1024):
                            evidence._remaining(deadline)
                            digest.update(block)
                    if entry.file_size and digest.hexdigest() in approved:
                        result.add((member["source_run_id"], index))
        except _ARCHIVE_ERRORS:
            continue
    return result


def _index(report):
    result = {}
    items = evidence._load_object(report).get("check_results")
    for row in items if isinstance(items, list) else ():
        key = row.get("item_name") if isinstance(row, dict) else None
        if isinstance(key, str):
            result[key] = row if key not in result else {}
    return result


class _Batch:
    """Cache only the current run's chain and ZIP directories for one DB transaction."""

    def __init__(self, db, run, item, data):
        self.catalogs = {}
        self.chain = []
        for row in evidence._evidence_history(db, run, item, data):
            task = row.task
            if not task or ((task.requested_review_domain or task.requested_domain) and
                            stored_review_domain(task.requested_review_domain, task.requested_domain)
                            != stored_review_domain(run.review_domain, run.domain)):
                self.chain = []
                break
            source = db.get(ReviewRun, row.id)
            if row.full and row.id == run.id:
                index = None
            else:
                index = _index(source.merged_report_json if row.full else source.raw_report_json)
            self.chain.append((row, index))
        self.key = (db.get_transaction(), run.id)

    def history(self, item, data):
        rows = []
        for row, index in self.chain:
            saved = data if index is None else index.get(item.item_name, {})
            rows.append(replace(row, fields=evidence._fields(saved), report_item=saved))
        return rows

    def catalog(self, archive, deadline):
        if archive.run_id not in self.catalogs:
            self.catalogs[archive.run_id] = item_materials._catalog(archive, deadline)
        return self.catalogs[archive.run_id]


def _evidence_rows(item, data, history):
    fields = data["fields"]
    # Keep private labelled values in the cleaning context so names repeated
    # verbatim inside an otherwise technical quote cannot escape via this list.
    projected = clean([
        {"field_name": field, "value": entry.get("value"), "evidence": entry.get("evidence")}
        for field, entry in fields.items() if isinstance(entry, dict)
    ])
    visible = {row["field_name"]: row for row in projected if row.get("evidence")}
    for field, entry in data["fields"].items():
        if field not in visible or restricted(field) or not isinstance(entry, dict):
            continue
        quote = evidence._clean_text(entry.get("evidence"))
        path = evidence._relative_source(evidence._clean_text(entry.get("source")))
        if not quote or (path and (restricted(str(path)) or evidence.sensitive_member(str(path)))):
            continue
        origin = evidence._resolve_origin(
            history, data.get("evidence_run_id"), field, entry, path, strict=True,
        ) if path else None
        row = visible[field]
        row.update(evidence_id=evidence._evidence_id(item.id, field, quote),
                   source_run_id=origin[0].id if origin else None,
                   source_run_no=origin[0].run_no if origin else None,
                   preview_status="restricted", markdown_status="restricted", can_compare=False)
        yield row, origin


def _matches(member, origin, batch):
    if not origin or not member["referenced"] or origin[0].id != member["source_run_id"]:
        return False
    # Check this field independently. Another field can cite one exact path even
    # though the current field's bare filename matches several archive entries.
    _, members = batch.catalogs[origin[0].id]
    refs = item_materials._references(members, [(origin[1].as_posix(), origin[2], True)])
    return refs.get(member["file"]) is True


def sources(db, run, item):
    """Return saved quotations even when the archived original is no longer available."""
    if item.run_id != run.id or item.system_id != run.system_id:
        return [], []
    data = evidence._item_data(item)
    batch = db.info.get("integration_materials")
    if batch is None or batch.key != (db.get_transaction(), run.id):
        batch = db.info["integration_materials"] = _Batch(db, run, item, data)
    history = batch.history(item, data)
    entries = list(_evidence_rows(item, data, history))
    quotes = [row for row, _ in entries]
    deadline = evidence.preview_deadline()
    try:
        scope = item_materials.build_scope(run, item, data, history)
        versions = list(item_materials._versions(scope, deadline, catalog=batch.catalog))
        approved = _approved_entries(versions, _approvals(), deadline)
    except evidence.EvidencePreviewError as exc:
        return quotes, [{"status": exc.status, "preview_status": "restricted", "markdown_status": "restricted",
                         "can_compare": False}]
    materials = []
    for number, (member, base) in enumerate(versions, 1):
        row = item_materials._row(scope, member, base)
        # A content digest never approves an uploaded filename or its parent directories.
        public = {"source_run_id": row["evidence_run_id"], "source_run_no": row["evidence_run_no"],
                  "inherited": row["inherited"], "referenced": row["referenced"],
                  "preview_status": "restricted", "markdown_status": "restricted", "can_compare": False}
        if (member["source_run_id"], member["ordinal"]) in approved:
            key = f"{item.id}:{row['id']}"
            public.update(source_id=bind_id("material", run.id, key),
                          file_name=f"材料{number}{member['suffix']}", parse_status=row["parse_status"],
                          preview_status=row["status"], markdown_status=row["markdown_status"],
                          can_compare=row["can_compare"] and (base["source_run_id"], base["ordinal"]) in approved)
            for quote, origin in entries:
                if _matches(member, origin, batch):
                    quote.update(public, source_id=bind_id("material", run.id, f"{key}:{quote['evidence_id']}"))
        materials.append(public)
    return quotes, materials


def _copy_source(workspace, content, suffix, label, quote=None):
    # The worker sees only the exact approved bytes, never a second read from the live ZIP.
    archive = workspace / (label + ".zip")
    name = label + suffix
    with zipfile.ZipFile(archive, "w") as target:
        target.writestr(name, content)
    return evidence.EvidencePreviewSource(archive, name, quote, True)


def _pdf(result, deadline):
    # Flatten pages into a new file. Never pass the input PDF, annotations, metadata,
    # attachments, JavaScript, hidden layers or external links through to the caller.
    payload, _, status = result
    fitz = evidence.fitz
    pixels_left = 50_000_000
    with fitz.open(stream=payload, filetype="pdf") as original, fitz.open() as copy:
        for page in original:
            evidence._remaining(deadline)
            pixels_left -= page.rect.irect.get_area()
            if pixels_left < 0:
                raise _restricted()
            pixmap = page.get_pixmap(alpha=False)
            output = copy.new_page(width=page.rect.width, height=page.rect.height)
            output.insert_image(output.rect, pixmap=pixmap)
        body = copy.tobytes(garbage=4, deflate=True)
    if len(body) > evidence.MAX_SOURCE_MEMBER_BYTES:
        raise _restricted()
    return Response(body, media_type="application/pdf", headers={
        "Cache-Control": "no-store", "X-Evidence-Preview-Status": status,
    })


def _render(workspace, content, previous, member, base, quote, fmt, deadline, cancelled, authorize):
    source = _copy_source(workspace, content, member["suffix"], "material", quote)
    if fmt == "pdf":
        result = evidence.render_evidence_preview_in_worker(source, deadline, cancelled)
        return _pdf(result, deadline) if result else Response(status_code=204)

    def markdown(target):
        result = evidence_markdown.read_in_worker(target, deadline, cancelled, authorize)
        if result is None:
            raise HTTPException(499, "读取已取消。")
        return clean({k: result[k] for k in ("format", "markdown", "warnings")})

    if fmt == "markdown":
        return markdown(source)
    if previous == content:
        return {"status": "identical"}
    left = markdown(_copy_source(workspace, previous, base["suffix"], "baseline"))
    right = markdown(source)
    before, after = left.get("markdown"), right.get("markdown")
    if not isinstance(before, str) or not isinstance(after, str):
        raise _restricted()
    if before == after:
        return {"status": "same_text"}
    return {"status": "changed", "before": left, "after": right, **evidence_comparison.changes(before, after)}


def read(db, run, resource_id, format, *, cancelled=None, authorize=None, verify_sources=None):
    """Resolve in the route's dedicated short read session and release it before conversion."""
    if format not in {"pdf", "markdown", "comparison"}:
        raise HTTPException(422, "未知阅读格式。")
    if format != "pdf" and not evidence.EVIDENCE_MARKDOWN_ENABLED:
        raise HTTPException(404, "正文阅读未启用。")
    match = re.fullmatch(r"([1-9][0-9]{0,17}):(mat_[a-f0-9]{64})(?::([a-f0-9]{24}))?", resource_id)
    if not match:
        raise HTTPException(404, "未找到该材料。")
    item_id, material_id, evidence_id = match.groups()
    cancelled = cancelled or Event()
    approved = _approvals()

    def check():
        if authorize:
            authorize()
        if verify_sources:
            verify_sources([entry.id for entry in history])
        if not approved or approved != _approvals():
            raise _restricted()

    if not approved:
        raise _restricted()
    deadline = evidence.preview_deadline()
    try:
        _, item = evidence._load_run_item(db, run.id, int(item_id))
        data = evidence._item_data(item)
        batch = _Batch(db, run, item, data)
        history = batch.history(item, data)
        scope = item_materials.build_scope(run, item, data, history)
        entries = list(_evidence_rows(item, data, history)) if evidence_id else []
        # Do not hold a reserved read-pool connection during archive I/O or while
        # authorize() obtains a fresh snapshot to check for revoked access.
        db.close()
        check()
        for member, base in item_materials._versions(scope, deadline, catalog=batch.catalog):
            row = item_materials._row(scope, member, base)
            if row["id"] != material_id:
                continue
            quote = None
            if evidence_id:
                quote = next((entry["evidence"] for entry, origin in entries
                              if entry["evidence_id"] == evidence_id and _matches(member, origin, batch)), None)
                if not quote:
                    raise _restricted()
            content = _approved_bytes(member, approved)
            if not content or (format == "pdf" and row["status"] != "ready"):
                raise _restricted()
            previous = None
            if format == "comparison":
                if not row["can_compare"]:
                    return {"status": "inherited" if row["inherited"] else "no_baseline"}
                previous = _approved_bytes(base, approved)
                if not previous:
                    raise _restricted()
            check()
            with evidence._preview_workspace("integration-read-") as workspace:
                result = _render(workspace, content, previous, member, base, quote, format,
                                 deadline, cancelled, check)
            check()
            if isinstance(result, dict):
                result.update(review_run_id=scope.run_id, review_item_id=scope.item_id, source_run_id=member["source_run_id"],
                              source_run_no=member["run_no"])
                if previous:
                    result.update(previous_run_no=base["run_no"], base_run_no=scope.archives[1].run_no)
            return result
    except evidence.EvidencePreviewError as exc:
        headers = {"Retry-After": "5"} if exc.http_status == 429 else None
        raise HTTPException(exc.http_status, detail={"code": exc.status}, headers=headers) from None
    except _ARCHIVE_ERRORS:
        raise _restricted() from None
    raise HTTPException(404, "未找到该材料。")
