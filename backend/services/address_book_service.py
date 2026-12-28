"""Validated address-book records and their live system references."""
from collections import defaultdict
from datetime import UTC
import hashlib
import json
import re
import unicodedata
from uuid import uuid4

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError

from db.models import AddressBookContact, System, SystemContact
from db.transactions import begin_write
from services.contact_delivery_lock import lock_contact_changes


class ContactValidationError(ValueError):
    """Public, contact-free diagnostics shared by the book, selection and upload APIs."""

    def __init__(self, message, code="CONTACT_INVALID", status_code=400, *, invalid_ids=None):
        super().__init__(message)
        self.code = code
        self.status_code = status_code
        self.invalid_ids = invalid_ids

    @property
    def detail(self):
        detail = {"code": self.code, "message": str(self)}
        if self.invalid_ids is not None:
            detail["invalid_ids"] = self.invalid_ids
        return detail


_FIELD_LIMITS = {"name": 255, "email": 255, "phone": 64}
_VERSIONS = {"version", "impact_version"}
_PLACEHOLDERS = {
    "无", "暂无", "未知", "未填", "不详", "空", "姓名", "负责人", "联系人", "待定", "待填", "待补充",
    "待确认", "示例", "测试", "测试人员", "某某", "不适用", "test", "null", "none", "unknown", "na", "n/a",
    "待完善", "请填写", "请输入", "请输入姓名", "未设置", "未提供", "未填写", "占位", "占位符", "placeholder",
}
_EMAIL_LOCAL = re.compile(r"[a-z0-9!#$%&'*+/=?^_{|}~\x60-]+(?:\.[a-z0-9!#$%&'*+/=?^_{|}~\x60-]+)*")
_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
_PHONE = re.compile(r"(?:1[3-9][0-9]{9}|0[1-9][0-9]{8,10}|[0-9]{5,8}|(?:400|800)[0-9]{7})")
_EXAMPLE_PHONES = {
    "123456", "1234567", "12345678", "123456789", "1234567890", "12345678901",
    "13800138000", "13812345678",
}


def _valid_name(name):
    condensed = name.casefold().replace(" ", "")
    if condensed in _PLACEHOLDERS or re.fullmatch(r"[x某]+", condensed):
        return False
    return any(c.isalpha() for c in name) and all(
        c.isalpha() or unicodedata.category(c).startswith("M") or c in " ·•・.-'’" for c in name
    )


def _valid_email(email):
    local, _, domain = email.partition("@")
    labels = domain.split(".")
    return (len(local) <= 64 and _EMAIL_LOCAL.fullmatch(local) and len(labels) >= 2
            and not labels[-1].isdigit() and all(_LABEL.fullmatch(label) for label in labels))


def phone_key(phone):
    """Compare equivalent telephone formats, keeping different extensions distinct."""
    value = unicodedata.normalize("NFKC", phone).lower().replace(" ", "")
    short = re.fullmatch(r"(?:分机(?:号)?|ext\.?|值班(?:电话|号)?):?([0-9]{3,8})", value)
    if short:
        digits = short[1]
        return f"{digits}#" if len(set(digits)) > 1 and digits not in _EXAMPLE_PHONES else None
    main, _, extension = re.sub(r"(?:转|分机|ext\.?|x|#)([0-9]{1,6})$", r"#\1", value).partition("#")
    if "#" in value and not re.fullmatch(r"[0-9]{1,6}", extension):
        return None
    main = re.sub(r"^(?:\+86|0086)-?", "", main)
    main = re.sub(r"^\((0[1-9][0-9]{1,2})\)", r"\1", main)
    if not re.fullmatch(r"[0-9]+(?:-[0-9]+)*", main):
        return None
    digits = main.replace("-", "")
    if not _PHONE.fullmatch(digits) and not extension and "-" in main:
        prefix, _, suffix = main.rpartition("-")
        if _PHONE.fullmatch(prefix.replace("-", "")) and len(suffix) <= 6:
            digits, extension = prefix.replace("-", ""), suffix
    if not _PHONE.fullmatch(digits) or len(set(digits)) == 1 or digits in _EXAMPLE_PHONES:
        return None
    return f"{digits}#{extension}"


def normalized_fields(name, email, phone):
    """Return normalized values and every issue, including issues on unmodified legacy rows."""
    values, issues = {}, []
    for key, label, raw in (("name", "姓名", name), ("email", "邮箱", email), ("phone", "电话", phone)):
        value = raw.strip() if isinstance(raw, str) else ""
        if key != "email":
            value = " ".join(value.split())
        else:
            value = value.lower()
        values[key] = value
        if key == "phone":
            if raw is not None and not isinstance(raw, str):
                issues.append("联系电话应为文本。")
            elif len(value) > _FIELD_LIMITS[key]:
                issues.append(f"联系电话最多 {_FIELD_LIMITS[key]} 个字符。")
            elif value and not phone_key(value):
                issues.append("请填写有效的手机、座机或值班电话，不可使用示例号码。")
        elif not value or len(value) > _FIELD_LIMITS[key]:
            issues.append(f"{label}必填，最多 {_FIELD_LIMITS[key]} 个字符。")
        elif key == "name" and not _valid_name(value):
            issues.append("请填写真实姓名，不可使用占位文字。")
        elif key == "email" and not _valid_email(value):
            issues.append("请填写有效的邮箱。")
    return values, issues


def email_key(column):
    # Match old mixed-case and padded values without modifying them in the migration.
    for space in ("\t", "\r", "\n", "\u00a0", "\u3000"):
        column = func.replace(column, space, " ")
    return func.lower(func.trim(column))


def conflicting_emails(db, rows):
    emails = {row.email.strip().lower() for row in rows}
    if not emails:
        return set()
    key = email_key(AddressBookContact.email)
    return set(db.scalars(
        select(key).where(key.in_(emails)).group_by(key).having(func.count() > 1)
    ))


def contact_issues(row, conflicts, *, include_disabled=True):
    _, issues = normalized_fields(row.name, row.email, row.phone)
    if row.email.strip().lower() in conflicts:
        issues.append("有多条负责人记录使用同一邮箱，请先核对。")
    if include_disabled and not row.enabled:
        issues.append("负责人已停用。")
    return issues


def _iso(value):
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.isoformat().replace("+00:00", "Z")


def _references(db, ids):
    systems = defaultdict(list)
    if ids:
        for contact_id, system in db.execute(
            select(SystemContact.address_book_contact_id, System)
            .join(System, System.id == SystemContact.system_id)
            .where(SystemContact.address_book_contact_id.in_(ids))
            .order_by(System.id).execution_options(populate_existing=True)
        ):
            systems[contact_id].append(system)
    return systems


def _impact(systems):
    return [{"id": system.id, "display_name": system.system_alias or system.system_name} for system in systems]


def _impact_version(impact):
    return hashlib.sha256(json.dumps(impact, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def contact_resources(db, rows):
    """Build list, detail and validation responses with a fixed number of queries per page."""
    if not rows:
        return []
    systems = _references(db, [row.id for row in rows])
    conflicts = conflicting_emails(db, rows)
    items = []
    for row in rows:
        impact = _impact(systems[row.id])
        issues = contact_issues(row, conflicts)
        items.append({
            "id": row.id, "name": row.name or "", "email": row.email,
            "phone": row.phone or "", "enabled": row.enabled,
            "created_at": _iso(row.created_at), "updated_at": _iso(row.updated_at),
            "version": row.version, "selectable": not issues, "issues": issues,
            "warnings": [],
            "systems": impact, "impact_version": _impact_version(impact),
        })
    return items


def get_contact(db, contact_id):
    row = db.get(AddressBookContact, contact_id, populate_existing=True)
    if row is None:
        raise ContactValidationError("负责人不存在。", "CONTACT_NOT_FOUND", 404)
    return row


def read_contact(db, contact_id):
    return contact_resources(db, [get_contact(db, contact_id)])[0]


def list_contacts(db, *, q=None, enabled=None, offset=0, limit=50):
    query = select(AddressBookContact)
    if enabled is not None:
        query = query.where(AddressBookContact.enabled.is_(enabled))
    if q and q.strip():
        query = query.where(or_(*[
            column.icontains(q.strip(), autoescape=True)
            for column in (AddressBookContact.name, AddressBookContact.email, AddressBookContact.phone)
        ]))
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.scalars(query.order_by(AddressBookContact.id.desc()).offset(offset).limit(limit)).all()
    return {"items": contact_resources(db, rows), "total": total, "offset": offset, "limit": limit}


def _check_versions(db, row, payload):
    from services.system_access import restricted, system_ids
    links = SystemContact.__table__.c
    if restricted() and db.scalar(select(links.id).where(
            links.address_book_contact_id == row.id, links.system_id.not_in(system_ids())).limit(1)):
        raise ContactValidationError("该负责人由多个权限范围共用，请联系管理员修改。", "CONTACT_SCOPE", 403)
    if not all(isinstance(payload.get(key), str) and payload[key].strip() for key in _VERSIONS):
        raise ContactValidationError("须提供负责人版本和影响范围版本，请刷新后重试。")
    if row.version != payload["version"]:
        raise ContactValidationError("负责人资料已更新，请刷新后重新核对。", "CONTACT_VERSION_STALE", 409)
    systems = _references(db, [row.id])[row.id]
    if payload["impact_version"] != _impact_version(_impact(systems)):
        raise ContactValidationError("引用系统已变化，请刷新后重新核对影响范围。", "CONTACT_IMPACT_STALE", 409)
    return systems


def _check_remaining_owners(db, contact_id, system_ids):
    # A mail opt-out does not remove a person from the owner group. Legacy text cannot count.
    others = db.execute(
        select(SystemContact.system_id, AddressBookContact)
        .join(AddressBookContact, AddressBookContact.id == SystemContact.address_book_contact_id)
        .where(SystemContact.system_id.in_(system_ids), AddressBookContact.id != contact_id,
               AddressBookContact.enabled.is_(True))
    ).all()
    conflicts = conflicting_emails(db, [owner for _, owner in others])
    covered = {system_id for system_id, owner in others if not contact_issues(owner, conflicts)}
    if set(system_ids) - covered:
        raise ContactValidationError("停用后部分系统将没有有效负责人，请先指定其他负责人。",
                                     "CONTACT_LAST_OWNER", 409)


def require_contact_lock(db, system_ids):
    if not lock_contact_changes(db, system_ids):
        raise ContactValidationError("正在发送通知，请稍后重新核对负责人。", "CONTACT_DELIVERY_BUSY", 409)


def _save_contact(db, payload, contact_id):
    if not isinstance(payload, dict):
        raise ContactValidationError("负责人必须为 JSON 对象。")
    updating = contact_id is not None
    row = get_contact(db, contact_id) if updating else AddressBookContact()
    systems = _check_versions(db, row, payload) if updating else []
    toggle = updating and set(payload) == _VERSIONS | {"enabled"}
    allowed = set(_FIELD_LIMITS) | {"enabled"} | (_VERSIONS if updating else set())
    if set(payload) - allowed:
        raise ContactValidationError("负责人包含不支持的字段。")
    enabled = payload.get("enabled", row.enabled if updating else True)
    if not isinstance(enabled, bool):
        raise ContactValidationError("启用状态必须为布尔值。")
    if toggle:
        if enabled:
            issues = contact_issues(row, conflicting_emails(db, [row]), include_disabled=False)
            if issues:
                raise ContactValidationError(issues[0])
    else:
        values, issues = normalized_fields(payload.get("name"), payload.get("email"), payload.get("phone", row.phone))
        if issues:
            raise ContactValidationError(issues[0])
        duplicate = select(AddressBookContact.id).where(email_key(AddressBookContact.email) == values["email"])
        if updating:
            duplicate = duplicate.where(AddressBookContact.id != contact_id)
        if db.scalar(duplicate.limit(1)) is not None:
            raise ContactValidationError("该邮箱已存在于负责人列表。", "CONTACT_EMAIL_EXISTS", 409)
    system_ids = [system.id for system in systems]
    if system_ids and row.enabled and not enabled:
        _check_remaining_owners(db, row.id, system_ids)
    require_contact_lock(db, system_ids)
    if not toggle:
        for key, value in values.items():
            setattr(row, key, value)
    row.enabled = enabled
    row.version = uuid4().hex
    db.add(row)
    if systems:
        for system in systems:
            system.contacts_version += 1
        for link in db.scalars(select(SystemContact).where(SystemContact.address_book_contact_id == row.id)):
            link.name, link.email, link.phone = row.name, row.email.strip().lower(), row.phone
    db.flush()
    return contact_resources(db, [row])[0]


def save_contact(db, payload, contact_id=None):
    try:
        begin_write(db)
        result = _save_contact(db, payload, contact_id)
        db.commit()
        return result
    except IntegrityError:
        db.rollback()
        raise ContactValidationError("该邮箱已存在于负责人列表。", "CONTACT_EMAIL_EXISTS", 409) from None
    except Exception:
        db.rollback()
        raise


def delete_contact(db, contact_id, *, version, impact_version):
    try:
        begin_write(db)
        row = get_contact(db, contact_id)
        systems = _check_versions(db, row, {"version": version, "impact_version": impact_version})
        if systems:
            raise ContactValidationError("该负责人仍被系统引用，请先解除关联。", "CONTACT_IN_USE", 409)
        require_contact_lock(db, [])
        db.delete(row)
        db.commit()
    except Exception:
        db.rollback()
        raise
