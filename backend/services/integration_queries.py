"""Scoped read snapshots shared by external detail queries."""
from __future__ import annotations

import hashlib
import json
import time
from collections import defaultdict
from contextlib import contextmanager
from datetime import datetime
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import case, func, select, text
from sqlalchemy.orm import defer, load_only

from db.models import ReviewItem, ReviewRun, System
from db.session import SessionLocal, read_sessions
from services.domain_catalog import stored_review_domain, system_type
from services.integration_privacy import bind_id, clean, unbind_id
from services.system_service import normalize_system_name


class Filters(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, str_min_length=1, str_max_length=4096)
    system_name: str | None = Field(None, max_length=200)
    system_id: int | None = Field(None, gt=0, le=2147483647)
    review_domain: Literal["B", "M", "S", "S-OS"] | None = None
    limit: int = Field(20, ge=1, le=50)
    cursor: str | None = None


class Runs(Filters):
    scope: Literal["latest", "history"] | None = None
    review_run_id: int | None = Field(None, gt=0, le=2147483647)


class Reviews(Runs):
    review_item_id: int | None = Field(None, gt=0, le=2147483647)
    item_name: str | None = None
    item_status: Literal["passed", "warning", "failed"] | None = None
    priority: Literal["high", "medium", "low"] | None = None
    system_type: Literal["应用系统", "OS纳管"] | None = None
    system_status: Literal["passed", "failed"] | None = None
    view: Literal["detail", "summary"] = "detail"
    report_view: Literal["merged", "raw"] = "merged"
    q: str | None = None

    @property
    def by_item(self):
        return any((self.review_item_id, self.item_name, self.item_status, self.priority))


class Export(Runs):
    q: str | None = None
    format: Literal["json", "xlsx"] = "json"


class Extractions(Export):
    workbook_type: Literal["assets", "interfaces", "devices", "k8s"] | None = None
    sheet_name: str | None = None
    header_view: Literal["original", "current"] = "original"


class Monitor(Export):
    category: str | None = None


class History(Filters):
    table_code: str | None = None
    record_id: int | None = Field(None, gt=0, le=9223372036854775807)
    field_code: str | None = None
    from_time: datetime | None = Field(None, alias="from")
    to_time: datetime | None = Field(None, alias="to")
    source_type: str | None = None
    operation: str | None = None


class Progress(Filters):
    kind: Literal["task", "milestone"] | None = None
    task_id: int | None = Field(None, gt=0)
    event_id: str | None = Field(None, pattern=r"^(run|task):[1-9][0-9]*$")
    active: bool | None = None
    status: str | None = None
    processing_status: str | None = None
    summary_status: str | None = None
    q: str | None = None


def invalid():
    raise HTTPException(422, "请检查查询参数及其组合。")


def missing():
    raise HTTPException(404, "资源不存在。")


def expired():
    raise HTTPException(409, "游标或数据范围已变化，请重新查询。")


def parse(request, model):
    if (len(request.query_params.multi_items()) != len(request.query_params)
            or any("\x00" in value for value in request.query_params.values())):
        invalid()
    try:
        f = model.model_validate(dict(request.query_params))
    except ValidationError:
        invalid()
    if f.system_id and f.system_name:
        invalid()
    if isinstance(f, Runs) and f.scope and (f.review_run_id or getattr(f, "review_item_id", None)):
        invalid()
    if isinstance(f, Reviews) and f.by_item and f.view == "summary":
        invalid()
    if isinstance(f, Export) and f.format == "xlsx" and (not f.review_run_id or f.cursor or "limit" in f.model_fields_set):
        invalid()
    if isinstance(f, Progress) and (f.task_id and (f.event_id or f.kind == "milestone") or f.event_id and f.kind == "task"):
        invalid()
    return f


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def canonical(current, legacy):
    value = func.coalesce(current, legacy)
    return case((value == "BM", "B"), (value == "OS", "S-OS"), else_=value)


RUN_DOMAIN = canonical(ReviewRun.review_domain, ReviewRun.domain)


@contextmanager
def reading():
    with read_sessions(SessionLocal)() as db:
        if db.get_bind().dialect.name == "postgresql":
            db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
        yield db


def access(request):
    scope = getattr(request.state, "integration_scope", None)
    if not scope or not scope.get("detail"):
        raise HTTPException(403, "未开通只读明细。")
    return scope


def allowed_run(db, scope, run_id):
    stmt = select(ReviewRun).where(ReviewRun.id == run_id, RUN_DOMAIN.in_(scope["domains"]))
    if scope["system_ids"] is not None:
        stmt = stmt.where(ReviewRun.system_id.in_(scope["system_ids"]))
    return db.scalar(stmt) or missing()


class Selection:
    """Freeze the visible ID sequence without retaining server-side sessions or raw queries."""

    def __init__(self, db, request, f):
        self.db, self.f = db, f
        scope = access(request)
        self.domains = set(scope["domains"])
        if f.review_domain:
            self.domains &= {f.review_domain}
        if not self.domains:
            missing()
        self.binding = digest([scope["digest"], sorted(scope["system_ids"] or []), sorted(self.domains),
                               type(f).__name__, f.model_dump(exclude={"cursor"})])
        self.state = {}
        if f.cursor:
            try:
                _, value = unbind_id("cursor", f.cursor)
                self.state = json.loads(value)
            except (HTTPException, ValueError):
                expired()
            if self.state["binding"] != self.binding or self.state["expires"] < time.time():
                expired()
        self.state["binding"] = self.binding
        self.state.setdefault("expires", int(time.time()) + 1800)
        stmt = select(System).options(load_only(System.id, System.system_name, System.system_alias,
                                               System.domain, System.review_domain, System.review_domains_json))
        if scope["system_ids"] is not None:
            stmt = stmt.where(System.id.in_(scope["system_ids"]))
        if f.system_id:
            stmt = stmt.where(System.id == f.system_id)
        if f.system_name:
            name = normalize_system_name(f.system_name)
            stmt = stmt.where((System.normalized_name == name) | (System.normalized_alias == name))
        if isinstance(f, Runs) and (f.review_run_id or getattr(f, "review_item_id", None)):
            owner = select(ReviewRun.system_id).where(RUN_DOMAIN.in_(self.domains))
            if f.review_run_id:
                owner = owner.where(ReviewRun.id == f.review_run_id)
            if getattr(f, "review_item_id", None):
                owner = owner.join(ReviewItem, ReviewItem.run_id == ReviewRun.id).where(
                    ReviewItem.id == f.review_item_id, ReviewItem.system_id == ReviewRun.system_id)
            stmt = stmt.where(System.id.in_(owner))
        self.systems = {}
        self.pairs = set()
        self.domains_by_system = {}
        self.runs = []
        self.latest = {}
        self.counts = defaultdict(int)
        systems = {s.id: s for s in db.scalars(stmt.order_by(System.id))}
        if "max_system" not in self.state:
            self.state["max_system"] = max(systems, default=0)
        systems = {k: v for k, v in systems.items() if k <= self.state["max_system"]}
        # Rank only authorized rows. Default synchronization must not load every historical report.
        partition = (ReviewRun.system_id, RUN_DOMAIN)
        ranking = select(
            ReviewRun.id.label("rid"), func.count().over(partition_by=partition).label("count"),
            func.max(ReviewRun.id).over().label("upper"),
            func.row_number().over(partition_by=partition,
                                   order_by=(ReviewRun.run_no.desc(), ReviewRun.id.desc())).label("position"),
        ).where(ReviewRun.system_id.in_(systems), RUN_DOMAIN.in_(self.domains))
        if "max_run" in self.state:
            ranking = ranking.where(ReviewRun.id <= self.state["max_run"])
        rank = ranking.subquery()
        query = select(ReviewRun, rank.c.count, rank.c.upper).join(rank, rank.c.rid == ReviewRun.id).options(
            defer(ReviewRun.merged_report_json), defer(ReviewRun.raw_report_json))
        if isinstance(f, History) or (isinstance(f, Runs) and f.scope != "history" and not f.review_run_id
                                      and not getattr(f, "review_item_id", None)):
            query = query.where(rank.c.position == 1)
        runs = []
        upper = 0
        for run, count, upper in db.execute(query.order_by(
                ReviewRun.system_id, RUN_DOMAIN, ReviewRun.run_no.desc(), ReviewRun.id.desc())):
            runs.append(run)
            pair = (run.system_id, stored_review_domain(run.review_domain, run.domain))
            self.latest.setdefault(pair, run)
            self.counts[pair] = count
        self.state.setdefault("max_run", upper)
        domains_by_id = defaultdict(set)
        for sid, domain in self.latest:
            domains_by_id[sid].add(domain)
        for sid, system in systems.items():
            if f.system_name and name not in {
                normalize_system_name(clean(value)) for value in (system.system_name, system.system_alias) if value
            }:
                continue
            try:
                declared = json.loads(system.review_domains_json or "[]")
            except ValueError:
                declared = []
            if not isinstance(declared, list) or not declared:
                declared = [system.review_domain or system.domain]
            domains = domains_by_id[sid] | ({stored_review_domain(d, None) for d in declared} & self.domains)
            if isinstance(f, Reviews):
                if f.q and f.q.casefold() not in clean(f"{system.system_name} {system.system_alias or ''}").casefold():
                    continue
                if f.system_type:
                    domains = {d for d in domains if system_type(d) == f.system_type}
                if f.system_status and self.status(sid, domains) != f.system_status:
                    continue
            if domains:
                self.systems[sid] = system
                self.domains_by_system[sid] = sorted(domains)
                self.pairs.update((sid, d) for d in domains)
        if not self.systems and (f.system_id or f.system_name):
            missing()
        if f.system_name and len(self.systems) > 1:
            raise HTTPException(409, {"message": "请按系统 ID 查询。", "system_ids": list(self.systems)})
        self.runs = [r for r in runs if (r.system_id, stored_review_domain(r.review_domain, r.domain)) in self.pairs]
        signature = digest([sorted(self.pairs), [r.id for r in self.runs]])
        if self.state.setdefault("sequence", signature) != signature:
            expired()

    def domains_for(self, sid):
        return self.domains_by_system[sid]

    def status(self, sid, domains):
        runs = [self.latest[sid, d] for d in domains if (sid, d) in self.latest]
        return ("passed" if all(r.status == "passed" for r in runs) else "failed") if runs else None

    def cursor(self, **position):
        return bind_id("cursor", 1, json.dumps({**self.state, **position}, separators=(",", ":")))

    def selected(self):
        f = self.f
        run_id = f.review_run_id
        if getattr(f, "review_item_id", None):
            row = self.db.execute(select(ReviewItem.run_id, ReviewItem.system_id).where(
                ReviewItem.id == f.review_item_id, ReviewItem.system_id.in_(self.systems))).first()
            if not row or (run_id and row.run_id != run_id):
                missing()
            run_id = row.run_id
        if run_id:
            for run in self.runs:
                if run.id == run_id:
                    if getattr(f, "review_item_id", None) and run.system_id != row.system_id:
                        missing()
                    return [(run.system_id, stored_review_domain(run.review_domain, run.domain), run)]
            missing()
        by_pair = defaultdict(list)
        for run in self.runs:
            by_pair[run.system_id, stored_review_domain(run.review_domain, run.domain)].append(run)
        return [(sid, d, run) for sid, d in sorted(self.pairs)
                for run in ((by_pair[sid, d] if f.scope == "history" else by_pair[sid, d][:1]) or [None])]
