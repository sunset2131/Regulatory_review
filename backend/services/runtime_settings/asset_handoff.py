"""Administrator-managed snapshot access. No file or process overrides."""
import ipaddress
import os
import re
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError

from db.models import System
from db.runtime_settings_models import groups
from . import store
from .catalog import SettingsError

GROUP = "asset_handoff"
ACCESS = "asset_handoff_access"
SECRET = "asset_handoff_token"
DEFAULTS = {
    "enabled": False, "allow_http": False, "allow_source": True,
    "cidrs": [], "all_systems": True, "system_ids": [],
    "domains": ["B", "M", "S", "S-OS"],
    "kinds": ["assets", "devices", "interfaces", "k8s"],
}


def _row(db, key):
    return db.execute(select(groups).where(groups.c.key == key)).mappings().first()


def _validate(values):
    if set(values) != set(DEFAULTS) or any(
        type(values[k]) is not type(default) for k, default in DEFAULTS.items()
    ):
        raise SettingsError("请提交完整的交接权限。")
    for key in ("domains", "kinds"):
        if (not values[key] or any(v not in DEFAULTS[key] for v in values[key])
                or len(set(values[key])) != len(values[key])):
            raise SettingsError("请选择有效的材料域和清单类型。")
    ids = values["system_ids"]
    if (any(type(i) is not int or not 0 < i <= 2147483647 for i in ids)
            or len(set(ids)) != len(ids) or values["all_systems"] == bool(ids)):
        raise SettingsError("请选择全部系统，或至少指定一个系统。")
    try:
        networks = []
        for text in values["cidrs"]:
            if not isinstance(text, str) or "%" in text:
                raise ValueError
            network = ipaddress.ip_network(text.strip(), strict=True)
            if network.prefixlen == 0:
                raise ValueError
            networks.append(str(network))
    except ValueError:
        raise SettingsError("请填写有效的 IP 或 CIDR 网段，不允许全网开放。") from None
    if values["enabled"] and not networks:
        raise SettingsError("启用联动前，请填写资产平台服务器的出口 IP 或网段。")
    return {**values, "cidrs": list(dict.fromkeys(networks))}


def _reserved(token):
    others = os.environ.get("AUTH_REVIEW_READ_TOKENS", "").split(",")
    others.append(os.environ.get("AUTH_ASSET_LEDGER_TOKEN", ""))
    return token in {item.strip() for item in others}


def view(runtime):
    with runtime.session_factory() as db:
        row = _row(db, GROUP)
        access = _row(db, ACCESS)
        systems = db.execute(select(System.id, System.system_name).order_by(System.system_name, System.id))
        return {
            **(row["values_json"] if row else DEFAULTS),
            "version": row["version"] if row else 0,
            "token_configured": bool(row and row["secrets_json"].get(SECRET)),
            "systems": [{"id": i, "name": name} for i, name in systems],
            "last_access": access["values_json"] if access else None,
        }


def save(runtime, payload, client):
    values = dict(payload)
    version = values.pop("version", None)
    token = values.pop("token", "")
    if type(version) is not int or not isinstance(token, str):
        raise SettingsError("配置版本或令牌格式无效。")
    values = _validate(values)
    if token and (not re.fullmatch(r"[!-~]{32,4096}", token) or _reserved(token)):
        raise SettingsError("请使用独立的 32 至 4096 位可见 ASCII 令牌，不能含空格或复用其他集成凭证。")
    with runtime.session_factory.begin() as db:
        row = store.lock_group(db, GROUP)
        if version != row["version"]:
            raise SettingsError("其他管理员已经修改配置，请重新读取后再保存。", status=409)
        ids = values["system_ids"]
        if ids and set(ids) != set(db.scalars(select(System.id).where(System.id.in_(ids)))):
            raise SettingsError("授权系统已变化，请重新选择。")
        keys = [key for key in values if values[key] != row["values_json"].get(key)]
        secrets = dict(row["secrets_json"])
        if token:
            secrets[SECRET] = store.encrypt_value(SECRET, token, runtime.encryption_key)
            keys.append("token")
        elif values["enabled"]:
            if not secrets.get(SECRET):
                raise SettingsError("启用联动前，请生成或输入交接专用令牌。")
            if _reserved(store.decrypt_value(SECRET, secrets[SECRET], runtime.encryption_key)):
                raise SettingsError("交接专用令牌与其他集成凭证重复，请更换。")
        if keys:
            store.update_group(db, GROUP, version + 1, values, secrets)
            store.add_event(db, GROUP, keys, "web", client, "runtime")
    return view(runtime)


def policy(runtime):
    if runtime is None:
        return None
    with runtime.session_factory() as db:
        row = _row(db, GROUP)
    if not row or row["values_json"].get("enabled") is not True:
        return None
    try:
        values = _validate(row["values_json"])
        token = store.decrypt_value(SECRET, row["secrets_json"][SECRET], runtime.encryption_key)
        if not re.fullmatch(r"[!-~]{32,4096}", token) or _reserved(token):
            return None
        return {**values, "token": token, "version": row["version"]}
    except (SettingsError, KeyError, TypeError):
        return None


def record_access(runtime, client, version, status):
    # Store one result per deployment, without storing the credential, path or query.
    data = {"at": datetime.now(timezone.utc).isoformat(), "ip": client, "status": status, "version": version}
    stmt = insert(groups).values(key=ACCESS, version=0, values_json=data, secrets_json={})
    try:
        with runtime.session_factory.begin() as db:
            db.execute(stmt.on_conflict_do_update(index_elements=[groups.c.key], set_={"values_json": data}))
    except SQLAlchemyError:
        # Telemetry must not change an already computed response.
        return
