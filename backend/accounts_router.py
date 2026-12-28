"""Administrator-only account lifecycle and additional system grants."""
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt
from sqlalchemy import delete, select, update

from auth_router import _failure, _password_work, _payload
from db.auth_models import accounts, sessions
from db.models import System, SystemGrant
from db.transactions import begin_write
from services import authentication as auth


def _admin(request: Request):
    actor = getattr(request.state, "auth_session", None)
    if not actor or actor.limited or actor.username != auth.ADMIN:
        raise HTTPException(403, "仅平台管理员可管理账号。")


router = APIRouter(prefix="/accounts", dependencies=[Depends(_admin)])


class AccessUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: StrictBool
    version: StrictInt = Field(ge=0)
    system_ids: list[StrictInt] = Field(max_length=10000)


@router.get("")
def list_accounts(request: Request):
    with request.app.state.auth_session_factory() as db:
        users = db.execute(select(accounts.c.username, accounts.c.enabled, accounts.c.access_version,
                                  SystemGrant.system_id).outerjoin(
            SystemGrant, SystemGrant.username == accounts.c.username
        ).order_by(accounts.c.username, SystemGrant.system_id)).all()
        by_name = {}
        for name, enabled, version, system_id in users:
            account = by_name.setdefault(name, {"username": name, "enabled": enabled,
                "version": version, "system_ids": [], "admin": name == auth.ADMIN})
            if system_id is not None:
                account["system_ids"].append(system_id)
        systems = db.execute(select(System.id, System.system_name, System.system_alias,
                                    System.owner_username).order_by(System.id.desc()))
        return {"accounts": list(by_name.values()), "systems": [
            {"id": sid, "name": alias or name, "owner": owner} for sid, name, alias, owner in systems]}


@router.post("", status_code=201)
async def create_account(request: Request):
    try:
        data = await _payload(request, ("username", "password", "confirm_password"))
        await _password_work(auth.create_admin, request.app.state.auth_session_factory,
                             data["username"], data["password"], data["confirm_password"])
        return {"username": data["username"]}
    except auth.AuthError as exc:
        return _failure(exc)


@router.put("/{username}")
def save_access(request: Request, username: str, payload: AccessUpdate):
    if username == auth.ADMIN:
        raise HTTPException(403, "不能修改平台管理员的权限。")
    ids = set(payload.system_ids)
    if any(sid <= 0 or sid > 2147483647 for sid in ids):
        raise HTTPException(422, "系统编号无效。")
    with request.app.state.auth_session_factory.begin() as db:
        begin_write(db)
        row = db.execute(select(accounts.c.enabled, accounts.c.access_version)
                         .where(accounts.c.username == username).with_for_update()).one_or_none()
        if row is None:
            raise HTTPException(404, "账号不存在。")
        if row.access_version != payload.version:
            raise HTTPException(409, "权限已变更，请刷新后重新核对。")
        allowed = set(db.scalars(select(System.id).where(System.id.in_(ids), System.owner_username != username)))
        if allowed != ids:
            raise HTTPException(422, "仅可授权已存在且不属于该账号的系统。")
        db.execute(delete(SystemGrant).where(SystemGrant.username == username))
        db.add_all(SystemGrant(username=username, system_id=sid) for sid in sorted(ids))
        db.execute(update(accounts).where(accounts.c.username == username).values(
            enabled=payload.enabled, access_version=payload.version + 1))
        if not payload.enabled:
            db.execute(delete(sessions).where(sessions.c.username == username))
    return {"version": payload.version + 1}
