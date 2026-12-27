import json

from fastapi import APIRouter, HTTPException, Query, Request, Response
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from db.session import SessionLocal, read_sessions
from services.address_book_service import (
    ContactValidationError, delete_contact, list_contacts, read_contact, save_contact,
)
from services.contact_service import legacy_preview, validate_selection_request

router = APIRouter(prefix="/address-book/contacts", tags=["负责人"])


def _object(properties, required):
    return {"type": "object", "additionalProperties": False,
            "properties": properties, "required": required}


def contact_body(schema):
    return {"requestBody": {"required": True, "content": {"application/json": {"schema": schema}}}}


_FIELDS = {
    "name": {"type": "string", "minLength": 1, "maxLength": 255},
    "email": {"type": "string", "minLength": 1, "maxLength": 255},
    "phone": {"type": ["string", "null"], "maxLength": 64,
              "description": "选填，可共用。更新时省略保留原号码，传空字符串或 null 清空。"},
    "enabled": {"type": "boolean"},
}
_VERSIONS = {key: {"type": "string", "minLength": 1} for key in ("version", "impact_version")}
_REQUIRED = ["name", "email"]
_CREATE_BODY = contact_body(_object(_FIELDS, _REQUIRED))
_UPDATE_BODY = contact_body({"oneOf": [
    _object({**_FIELDS, **_VERSIONS}, [*_REQUIRED, *_VERSIONS]),
    _object({"enabled": _FIELDS["enabled"], **_VERSIONS}, ["enabled", *_VERSIONS]),
]})
_SELECTION = {
    "address_book_contact_id": {"type": "integer", "minimum": 1},
    "address_book_version": {"type": "string", "minLength": 1},
    "enabled": {"type": "boolean"},
}
_CONTACTS = {"type": "array", "minItems": 1, "items": _object(_SELECTION, list(_SELECTION))}
_GROUP_VERSION = {"type": "integer", "minimum": 0}
SYSTEM_CONTACT_BODY = contact_body(_object(
    {"contacts": _CONTACTS, "version": _GROUP_VERSION, "confirm_legacy": {"type": "boolean"}},
    ["contacts", "version"],
))
RESTORE_BODY = contact_body(_object({"version": _GROUP_VERSION}, ["version"]))
CONTACT_ERRORS = {
    400: {"description": "请求体或字段不合法"},
    404: {"description": "负责人或系统不存在"},
    409: {"description": "名单、引用范围或负责人组发生冲突，请重新核对"},
}


def execute_contact_request(session_factory, operation, *args, **kwargs):
    try:
        with session_factory() as db:
            return operation(db, *args, **kwargs)
    except ContactValidationError as error:
        raise HTTPException(error.status_code, detail=error.detail) from None
    except SQLAlchemyError:
        # Database exception text may include the private address book or a complete before-image.
        raise HTTPException(500, detail={"code": "CONTACT_DATABASE_ERROR",
                                         "message": "负责人操作失败，请刷新后重试。"}) from None


async def contact_payload(request, *, allowed=None):
    def unique_fields(pairs):
        value = dict(pairs)
        if len(value) != len(pairs):
            raise ValueError
        return value

    try:
        value = json.loads(await request.body(), object_pairs_hook=unique_fields)
    except (ValueError, RecursionError):
        raise HTTPException(400, detail={"code": "CONTACT_INVALID", "message": "请求体必须为有效 JSON。"}) from None
    if not isinstance(value, dict) or (allowed is not None and set(value) - allowed):
        raise HTTPException(400, detail={"code": "CONTACT_INVALID", "message": "请求格式或字段不正确。"})
    return value


@router.get("", summary="搜索负责人名单")
async def read_contacts(
    q: str | None = Query(None, max_length=100), enabled: bool | None = None,
    offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=200),
):
    return await run_in_threadpool(execute_contact_request, read_sessions(SessionLocal), list_contacts,
                                   q=q, enabled=enabled, offset=offset, limit=limit)


@router.get("/legacy-preview", summary="分页核对尚未关联名单的历史负责人")
async def read_legacy_preview(
    q: str | None = Query(None, max_length=100),
    offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=200),
):
    return await run_in_threadpool(execute_contact_request, read_sessions(SessionLocal), legacy_preview,
                                   q=q, offset=offset, limit=limit)


@router.post("/validate", summary="复核整组名单选择",
             openapi_extra=contact_body(_object({"contacts": _CONTACTS}, ["contacts"])), responses=CONTACT_ERRORS)
async def validate_contacts(request: Request):
    return await run_in_threadpool(execute_contact_request, SessionLocal, validate_selection_request,
                                   await contact_payload(request))


@router.get("/{contact_id}", summary="获取负责人及影响范围", responses={404: CONTACT_ERRORS[404]})
async def read_contact_detail(contact_id: int):
    return await run_in_threadpool(execute_contact_request, read_sessions(SessionLocal), read_contact, contact_id)


@router.post("", status_code=201, summary="新增负责人", openapi_extra=_CREATE_BODY,
             responses={400: CONTACT_ERRORS[400], 409: CONTACT_ERRORS[409]})
async def create_contact(request: Request):
    return await run_in_threadpool(execute_contact_request, SessionLocal, save_contact, await contact_payload(request))


@router.put("/{contact_id}", summary="修改负责人或切换启用状态", openapi_extra=_UPDATE_BODY, responses=CONTACT_ERRORS)
async def replace_contact(contact_id: int, request: Request):
    return await run_in_threadpool(execute_contact_request, SessionLocal, save_contact,
                                   await contact_payload(request), contact_id=contact_id)


@router.delete("/{contact_id}", status_code=204, summary="删除无引用的负责人", responses=CONTACT_ERRORS,
               openapi_extra={"parameters": [
                   {"name": name, "in": "query", "required": True, "schema": schema}
                   for name, schema in _VERSIONS.items()
               ]})
async def remove_contact(contact_id: int, request: Request):
    if set(request.query_params) != set(_VERSIONS) or any(len(request.query_params.getlist(key)) != 1 for key in _VERSIONS):
        raise HTTPException(400, detail={"code": "CONTACT_INVALID", "message": "须指定唯一的负责人版本和影响范围版本。"})
    await run_in_threadpool(execute_contact_request, SessionLocal, delete_contact, contact_id,
                            version=request.query_params["version"], impact_version=request.query_params["impact_version"])
    return Response(status_code=204)
