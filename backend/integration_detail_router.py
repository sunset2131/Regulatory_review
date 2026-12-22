"""Read-only partner queries. No administrative session or write services."""
import asyncio
from threading import Event
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from starlette._utils import get_route_path
from sqlalchemy import select

from db.models import ReviewRun
from services.domain_catalog import stored_review_domain

from services import integration_materials, integration_workbooks
from services.integration_events import history, progress
from services.integration_privacy import unbind_id
from services.integration_queries import (
    RUN_DOMAIN, Extractions, History, Monitor, Progress, Reviews, Selection, access, allowed_run, invalid, missing, parse, reading,
)
from services.integration_reviews import run_page
from services.request_runtime import run_heavy

router = APIRouter(prefix="/integration/v1", tags=["外部审核明细"])


def _query(request, model, reader):
    access(request)
    filters = parse(request, model)
    with reading() as db:
        return reader(Selection(db, request, filters))


@router.get("/reviews")
async def reviews(request: Request):
    return await run_heavy(_query, request, Reviews, run_page, wait_timeout=1)


@router.get("/extractions")
async def extractions(request: Request):
    return await run_heavy(_query, request, Extractions, run_page, wait_timeout=1)


@router.get("/monitor-commands")
async def monitor_commands(request: Request):
    return await run_heavy(_query, request, Monitor, run_page, wait_timeout=1)


@router.get("/assets/history")
def asset_history(request: Request):
    return _query(request, History, history)


@router.get("/progress")
def system_progress(request: Request):
    return _query(request, Progress, progress)


def _resource(request, kind, key, fmt=None, cancelled=None):
    scope = access(request)
    run_id, resource = unbind_id(kind, key)

    def authorize():
        from auth_router import AuthenticationMiddleware
        from services import authentication as auth
        try:
            AuthenticationMiddleware._check_integration_service(request, get_route_path(request.scope), recheck=True)
        except auth.AuthError:
            raise HTTPException(403, "只读授权已变化。") from None
        if scope != access(request):
            raise HTTPException(403, "只读授权已变化。")

    def verify_sources(ids):
        required = set(ids) | {run_id}
        with reading() as current:
            found = current.scalars(select(ReviewRun.id).where(
                ReviewRun.id.in_(required), ReviewRun.system_id == sid, RUN_DOMAIN == domain))
            if set(found) != required:
                missing()

    with reading() as db:
        run = allowed_run(db, scope, run_id)
        sid, domain = run.system_id, stored_review_domain(run.review_domain, run.domain)
        if kind == "image":
            response = integration_workbooks.topology(db, run, resource, verify_source=verify_sources)
            authorize()
            return response
        return integration_materials.read(db, run, resource, fmt, cancelled=cancelled, authorize=authorize,
                                          verify_sources=verify_sources)


@router.get("/topology/{image_id}")
async def topology(request: Request, image_id: str):
    if request.query_params:
        invalid()
    return await run_heavy(_resource, request, "image", image_id, wait_timeout=1)


@router.get("/materials/{source_id}")
async def material(request: Request, source_id: str, format: Literal["markdown", "pdf", "comparison"] = "markdown"):
    if set(request.query_params) - {"format"} or len(request.query_params.getlist("format")) > 1:
        invalid()
    cancelled = Event()

    async def watch():
        while (await request.receive())["type"] != "http.disconnect":
            pass
        cancelled.set()

    watcher = asyncio.create_task(watch())
    try:
        return await run_heavy(_resource, request, "material", source_id, format, cancelled, wait_timeout=1)
    finally:
        cancelled.set()
        watcher.cancel()
        await asyncio.gather(watcher, return_exceptions=True)
