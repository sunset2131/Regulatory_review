"""Task-local observations. Never persist text, model messages or raw parser errors."""
from collections import Counter, defaultdict
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path, PurePosixPath
from threading import RLock
import json
import logging
import re

from sqlalchemy import select, update

from db.models import ReviewTask
from services.review_recovery import worker_filter

log = logging.getLogger(__name__)
_active = ContextVar("material_trace", default=None)
_scoring_docs = ContextVar("scoring_docs", default=())
STATES = ("ready", "partial", "failed", "skipped", "unprocessed")


@contextmanager
def observe(factory=None, task_id=None):
    trace = Trace(factory, task_id)
    token = _active.set(trace)
    try:
        yield trace
    finally:
        _active.reset(token)


@contextmanager
def scoring_documents(docs):
    token = _scoring_docs.set(docs)
    try:
        yield
    finally:
        _scoring_docs.reset(token)


def scoring_limit(item, limit):
    from services.evidence_policy import clipped
    used = 0
    for doc in _scoring_docs.get():
        used += len(f"--- {doc['file_name']} ---\n") + len(doc["content"])
        if used > limit:
            clipped(item, doc.get("path"))
        used += 2


def record(event, *args):
    trace = _active.get()
    if trace is None:
        return
    try:
        with trace.lock:
            return getattr(trace, event)(*args)
    except Exception:
        trace.incomplete = True
        log.warning("material_observation_incomplete event=%s", event)


def display_path(path):
    from services.source_evidence import sensitive_member
    from services.material_privacy import redact_material_text

    if sensitive_member(path) or re.search(r"password|credential|secret|token|passwd|私钥|密钥", path, re.I):
        return None
    return redact_material_text(re.sub(r"[\x00-\x1f\x7f]", "", path))[-240:]


def _add(row, key, value, limit=16):
    if value and value not in row[key] and len(row[key]) < limit:
        row[key].append(value)


def _location(loc):
    if not isinstance(loc, dict):
        return {}
    return {k: v for k, v in loc.items() if k in ("page", "row", "line", "column")
            and type(v) is int and 0 <= v < 10000000}


class Trace:
    def __init__(self, factory, task_id):
        self.factory, self.task_id = factory, task_id
        self.lock = RLock()
        self.rows = {}
        self.paths = defaultdict(list)
        self.names = defaultdict(list)
        self.kinds = {}
        self.incomplete = False
        self.parsed_count = 0
        self.unresolved = Counter()
        self.gaps = []
        self.ambiguous = 0
        self.attempts = 0

    def member(self, index, path, size, ignored, legacy, placeholder):
        path = str(PurePosixPath(path))
        suffix = PurePosixPath(path).suffix.lower()
        reason = ("legacy" if legacy else "ignored" if ignored else "placeholder" if placeholder else
                  "empty" if not size else "unsupported" if suffix not in (".docx", ".xlsx", ".pdf", ".txt") else None)
        row = dict(id=index, name=display_path(path), size=size, items=[], uses=[], citations=[],
                   state="failed" if reason == "empty" else "skipped" if reason else "unprocessed",
                   reason=reason, requests=[], blocks=0, locations=[])
        self.paths[path].append(row)
        self.names[PurePosixPath(path).name].append(row)
        self.rows[index] = row
        if len(self.paths[path]) > 1:
            for entry in self.paths[path]:
                entry.update(state="skipped", reason="ambiguous")

    def resolve(self, source, *, basename=False):
        path = str(source or "").split(" [block_id=")[0].replace("\\", "/")
        rows = self.paths.get(path, ())
        if basename and "/" not in path:
            rows = self.names.get(path, ())
        return rows[0] if len(rows) == 1 else None

    def workbook(self, kind, indices, result):
        self.kinds[kind] = indices
        for index in indices:
            row = self.rows.get(index)
            if not row:
                continue
            code = result.get("error_code")
            if len(indices) > 1 or code in {"WORKBOOK_AMBIGUOUS", "WORKBOOK_LEGACY_TEMPLATE"}:
                row.update(state="skipped", reason="ambiguous" if len(indices) > 1 else "legacy_template")
                continue
            _add(row, "uses", "workbook")
            ok = result.get("status") == "ready"
            row["workbook"] = "ready" if ok else "failed"
            row["sheets"] = len(result.get("sheets") or [])
            row.update(state=row["workbook"], reason=None if ok else
                       "ambiguous" if len(indices) > 1 else "workbook")

    def assign(self, root, items, kinds):
        for item in items:
            name = item["rule"]["name"]
            directory = item["dir"].get("path")
            if directory:
                prefix = Path(directory).relative_to(root).as_posix() + "/"
                for path, rows in self.paths.items():
                    if path.startswith(prefix):
                        for row in rows:
                            _add(row, "items", name)
            for kind in kinds.get(name, ()):
                for index in self.kinds.get(kind, ()):
                    row = self.rows.get(index)
                    if row:
                        _add(row, "items", name)
        self.save(False)

    def program(self, item, kinds):
        for kind in kinds:
            for index in self.kinds.get(kind, ()):
                row = self.rows.get(index)
                if row and "workbook" in row["uses"]:
                    _add(row, "items", item)
                    _add(row, "uses", "program")

    def parsed(self, path, result):
        row = self.resolve(path)
        if row is None or row["reason"] == "placeholder":
            return
        blocks = result.get("blocks") or []
        doc = result.get("doc") or {}
        readable = bool(str(doc.get("review_content", doc.get("content")) or "").strip())
        errors = [b.get("parse_error") for b in blocks if b.get("parse_error")]
        warning = any(b.get("parse_warning") for b in blocks)
        if row["name"]:
            missing_pages = sorted({loc["page"] for b in blocks if b.get("parse_warning") == "PDF_PAGE_NO_TEXT"
                                    and (loc := _location(b.get("source_location"))) and loc.get("page")})
            if missing_pages:
                row["unread_pages"] = missing_pages[:12]
                row["more_unread_pages"] = len(missing_pages) - len(row["unread_pages"])
        reason = ("service" if result.get("service_error") else "empty" if not row["size"] else
                  "no_text" if any(e in ("PDF_NO_TEXT_LAYER", "DOCUMENT_NO_USABLE_CONTENT") for e in errors) else
                  "timeout" if "DOCUMENT_PROCESSING_TIMEOUT" in errors else
                  "limit" if any("LARGE" in e or "LIMIT" in e for e in errors) else
                  "parse" if errors else "no_text" if not readable else "warning" if warning else None)
        row["text"] = "partial" if readable and reason else "ready" if readable else "failed"
        row["state"] = row["text"]
        if row.get("workbook") and row["workbook"] != row["text"]:
            row["state"] = "partial"
        if row["reason"] in ("ambiguous", "legacy_template"):
            row["state"] = "partial" if readable else "failed"
        else:
            row["reason"] = reason or ("workbook" if row.get("workbook") == "failed" else None)
        row["blocks"] = sum(bool(b.get("content")) for b in blocks)
        if row["name"]:
            for block in blocks:
                _add(row, "locations", _location(block.get("source_location")), 3)
                if len(row["locations"]) == 3:
                    break
        self.parsed_count += 1
        if self.parsed_count % 25 == 0:
            self.save(False)

    def candidate(self, path, item, cut=False):
        if row := self.resolve(path):
            _add(row, "items", item)
            _add(row, "uses", "candidate")
            if cut:
                _add(row, "uses", "clipped")

    def request(self, stage, item, parts, limit, fields=None):
        """parts contain source path, body offset in joined text, length and crop flag."""
        self.attempts += 1
        event = dict(id=self.attempts, stage=stage, item=item, usable=False)
        touched = {}
        if stage == "score":
            offset = 0
            parts = []
            for doc in _scoring_docs.get():
                offset += len(f"--- {doc['file_name']} ---\n")
                size = len(doc["content"])
                parts.append((doc.get("path"), offset, size, False))
                offset += size + 2
        for path, start, size, cut in parts:
            row = self.resolve(path)
            if row is None:
                continue
            _add(row, "items", item)
            if cut or start + size > limit:
                _add(row, "uses", "clipped")
            n = min(size, limit - start)
            if n > 0:
                entry = touched.setdefault(row["id"], {**event, "chars": 0})
                entry["chars"] += n
        for field in (fields or {}).values():
            if isinstance(field, dict) and field.get("found") and (row := self.resolve(field.get("source"), basename=True)):
                entry = touched.setdefault(row["id"], {**event, "chars": 0})
                entry["fields"] = entry.get("fields", 0) + 1
                _add(row, "items", item)
        for index, entry in touched.items():
            row = self.rows[index]
            if len(row["requests"]) < 32:
                row["requests"].append(entry)
            else:
                row["more_requests"] = True
        return touched

    def accepted(self, touched):
        for index, entry in (touched or {}).items():
            entry["usable"] = True
            row = self.rows[index]
            if entry["chars"]:
                _add(row, "uses", entry["stage"])
            if entry.get("fields"):
                _add(row, "uses", "fields")

    def finish(self, report):
        reused = {r["item_name"]: r["source_run_no"] for r in
                  (report.get("incremental_review") or {}).get("items", []) if r.get("reused")}
        self.gaps = list(dict.fromkeys(report.get("missing_target_items") or []))
        for decision in report.get("check_results", []):
            name = decision["item_name"]
            if decision.get("material_directory_missing") and name not in self.gaps:
                self.gaps.append(name)
            for field, value in (decision.get("fields") or {}).items():
                if not isinstance(value, dict) or not value.get("found"):
                    continue
                source = str(value.get("source") or "").split(" [block_id=")[0].replace("\\", "/")
                row = self.resolve(source, basename=True)
                if not row:
                    if len((self.names if "/" not in source else self.paths).get(source, ())) > 1:
                        self.ambiguous += 1
                    self.unresolved[name] += 1
                    continue
                _add(row, "items", name)
                _add(row, "uses", "cited")
                if name in reused:
                    row["reuse_round"] = reused[name]
                if row["name"]:
                    _add(row, "citations", dict(item=name, field=str(field)[:60],
                         location=_location(value.get("source_location"))), 12)
        for row in self.rows.values():
            if row["state"] == "unprocessed":
                row.update(state="skipped", reason="not_selected")

    def snapshot(self, complete):
        rows = list(self.rows.values())
        counts = Counter(r["state"] for r in rows)
        issues = set(self.gaps) | set(self.unresolved)
        usage = Counter()
        for row in rows:
            uses = set(row["uses"])
            text = bool(uses & {"extract", "score"})
            usage["program"] += int("program" in uses)
            usage["text"] += int(text)
            usage["fields_only"] += int("fields" in uses and not text)
            usage["cited"] += int("cited" in uses)
            row["attention"] = bool(row["state"] in ("partial", "failed", "unprocessed")
                or row["reason"] in ("ambiguous", "legacy", "legacy_template", "unsupported") or "clipped" in row["uses"]
                or any(not req["usable"] for req in row["requests"]))
            if row["attention"]:
                issues.update(row["items"])
        summary = dict(total=len(rows), complete=complete and not self.incomplete,
                       counts={s: counts[s] for s in STATES}, needs_review=len(issues),
                       attention=sum(row["attention"] for row in rows),
                       usage=dict(usage), ambiguous=self.ambiguous, unresolved_items=list(self.unresolved),
                       unresolved=sum(self.unresolved.values()), gaps=self.gaps)
        return dict(summary=summary, files=rows)

    def save(self, complete):
        if not self.factory or not (self.rows or self.gaps):
            return
        data = self.snapshot(complete)
        with self.factory() as db:
            feedback = json.loads(db.scalar(select(ReviewTask.material_feedback_json).where(ReviewTask.id == self.task_id)) or "{}")
            feedback["material_trace"] = data["summary"]
            db.execute(update(ReviewTask).where(ReviewTask.id == self.task_id, ReviewTask.status == "running", *worker_filter())
                       .values(material_feedback_json=json.dumps(feedback, ensure_ascii=False),
                               material_trace_json=json.dumps(data, ensure_ascii=False, separators=(",", ":"))))
            db.commit()
        return data["summary"]


def page(db, task_id, run_id, state, item, reason, number, size):
    query = select(ReviewTask.material_trace_json).where(
        ReviewTask.id == task_id if task_id else ReviewTask.review_run_id == run_id)
    raw = db.scalar(query)
    if not raw:
        return None
    data = json.loads(raw)
    rows = data["files"]
    items = sorted({name for row in rows for name in row["items"]})
    reasons = sorted({row["reason"] for row in rows if row["reason"]})
    matches = [r for r in rows if (not item or item in r["items"]) and (not reason or reason == r["reason"])
               and (not state or state == r["state"] or state == "attention" and r["attention"])]
    matches.sort(key=lambda r: (not r["attention"], r["id"]))
    start = (number - 1) * size
    return dict(summary=data["summary"], items=items, reasons=reasons, total=len(matches),
                files=matches[start:start + size])
