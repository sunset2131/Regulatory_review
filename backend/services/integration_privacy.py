"""Shared privacy rules for the selected read-only integration consumer."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import unicodedata

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException

from services.asset_common import scrub, secret_key


_PRIVATE = re.compile(
    r"联系人|联系方式|联络人|负责人|责任人|对接人|接口人|经办人|执行人|处理人|值班人|"
    r"人员|主管|运维经理|管理员|运维工程师|监控值班|姓名|电话|手机号码?|邮箱|邮件地址|微信号|通讯录|"
    r"(?<![a-z])(?:owner|contact|phone|mobile|tel|telephone|email|e_mail|handler|person_in_charge|"
    r"responsible_person|maintainer|"
    r"author|username|user_name|private_key_file_path|certificate_file_path|account_name|database_user)(?![a-z])",
    re.I,
)
_PRIVATE_ALIASES = {
    "dba", "主机维护", "服务器维护", "数据库运维", "业务需求方", "安全运维", "演练角色",
    "主要处理团队", "处理团队", "责任团队", "支持团队", "os维护组", "手机号", "手机",
    "user_id_text", "primary_group", "group_id_text", "associated_groups", "home_path",
    "account", "mail", "user", "principal", "operator",
}
_CREDENTIAL = re.compile(r"账号|账户|帐号|私钥|api[_ -]?key|authorization|access[_ -]?key", re.I)
_PII_TEXT = re.compile(
    r"[\w.+-]@[\w.-]+\.[\w-]+|(?<!\d)(?:\+?86[- ]?)?1[3-9](?:[- ]?\d){9}(?!\d)|"
    r"(?<!\d)0\d{2,3}[- ]?\d{7,8}(?!\d)|请联系|由.{1,30}(?:负责|对接|维护)|"
    r"(?:联系|负责人|值班|维护者|签名|编写人|作者|审核人|DBA|联系人|姓名|电话|手机|邮箱)\s*[:：=]|"
    r"(?:密码|口令|令牌|密钥|token|secret|authorization|bearer|access[_ -]?key)\s*[:：= ]\s*\S",
    re.I,
)
_LABELS = ("name", "field", "field_name", "field_code", "label", "column", "column_name", "header", "key")
_MASK = "[受限]"
_LOCAL_KEY = secrets.token_bytes(32)
_ID_KINDS = {"source_id": "material", "image_id": "image", "next_cursor": "cursor"}


def _normalized(label):
    value = unicodedata.normalize("NFKC", str(label))
    return re.sub(r"(?<=[a-z])(?=[A-Z])", "_", value).strip()


def restricted(label):
    """Check both a source column's machine code and its displayed heading."""
    name = _normalized(label)
    compact = re.sub(r"[\s\u200b-\u200d\ufeff]+", "", name)
    return bool(
        compact.casefold() in _PRIVATE_ALIASES or _PRIVATE.search(compact)
        or _PRIVATE.search(name) or _CREDENTIAL.search(compact) or secret_key(compact)
        or _PII_TEXT.search(compact)
    )


def _sensitive_entry(record):
    return isinstance(record, dict) and any(
        isinstance(record.get(k), str) and restricted(record[k]) for k in _LABELS
    )


def _private_values(value, labelled=False):
    """Collect explicitly identified contact values repeated in other text fields."""
    if isinstance(value, dict):
        entry = labelled or _sensitive_entry(value)
        for k, item in value.items():
            sensitive = restricted(k) or (entry and k in {"value", "old_value", "new_value", "name", "values"})
            if sensitive or isinstance(item, (dict, list, tuple)):
                yield from _private_values(item, sensitive)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from _private_values(item, labelled)
    elif labelled and isinstance(value, str):
        for name in re.split(r"[\s,，;；/、:：|()（）]+|(?<=[\u4e00-\u9fff])(?=\d)", value):
            if 2 <= len(name) <= 40 and not name.isdecimal():
                yield name


def collect_private_values(value):
    return set(_private_values(value))


def clean(value, *, private_values=()):
    """Clean projected response data before keyword matching, counting or exporting."""
    names = collect_private_values(value)
    names.update(name for name in private_values if isinstance(name, str) and name)

    def project(item, key=None):
        if isinstance(item, dict):
            if _sensitive_entry(item):
                return {"withheld": True}
            return {key: project(child, key) for key, child in item.items()
                    if not restricted(key) and not _sensitive_entry(child)}
        if isinstance(item, (list, tuple)):
            return [project(child) for child in item if not _sensitive_entry(child)]
        if not isinstance(item, str):
            return item
        if key in _ID_KINDS:
            # An encrypted ID may incidentally match a name or phone expression.
            try:
                unbind_id(_ID_KINDS[key], item)
                return item
            except HTTPException:
                return _MASK
        lines = []
        for line in scrub(item).split("\n"):
            label = _normalized(line)
            if (_PRIVATE.search(label) or _PII_TEXT.search(label) or _PRIVATE.search(re.sub(r"\s+", "", label))
                    or any(name in line for name in names)):
                lines.append(_MASK)
            else:
                lines.append(line)
        return "\n".join(lines)

    return project(value)


def _id_cipher(kind):
    master = os.environ.get("SETTINGS_ENCRYPTION_KEY", "").encode() or _LOCAL_KEY
    key = hmac.digest(master, b"review-integration:v1:resource:" + kind.encode(), hashlib.sha256)
    return Fernet(base64.urlsafe_b64encode(key))


def bind_id(kind, run_id, resource_id):
    """Bind the resource to a viewing run. Access is independently rechecked on every read."""
    data = json.dumps([run_id, str(resource_id)], separators=(",", ":")).encode()
    return _id_cipher(kind).encrypt(data).decode("ascii")


def unbind_id(kind, value):
    try:
        if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]+={0,2}", value):
            raise ValueError
        token = value.encode("ascii")
        if base64.urlsafe_b64encode(base64.urlsafe_b64decode(token)) != token:
            raise ValueError
        run_id, resource_id = json.loads(_id_cipher(kind).decrypt(token))
        if type(run_id) is not int or run_id <= 0 or not isinstance(resource_id, str) or not resource_id:
            raise ValueError
        return run_id, resource_id
    except (InvalidToken, ValueError, TypeError):
        raise HTTPException(404, detail={"code": "INTEGRATION_RESOURCE_NOT_FOUND", "message": "资源不存在。"}) from None
