"""Versioned owner groups. Only explicitly linked address-book entries can receive mail."""
from collections import defaultdict
from datetime import datetime
import json

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session

from db.models import (
    AddressBookContact, ReviewNotification, System, SystemContact, SystemContactConversion, utc_now,
)
from db.transactions import begin_write
from services.address_book_service import (
    ContactValidationError, conflicting_emails, contact_issues, contact_resources, email_key,
    normalized_fields, phone_key, require_contact_lock,
)


_SELECTION_FIELDS = {"address_book_contact_id", "address_book_version", "enabled"}


def validate_contacts_payload(contacts: list[dict]) -> list[dict]:
    """Check the complete, ID-only wire format without querying or rewriting identities."""
    if not isinstance(contacts, list) or not contacts:
        raise ContactValidationError("至少需要一名有效负责人。")
    normalized, seen = [], set()
    for index, item in enumerate(contacts, start=1):
        if not isinstance(item, dict) or set(item) != _SELECTION_FIELDS:
            raise ContactValidationError(f"第 {index} 名负责人须从名单选择，不能提交人员资料。")
        contact_id, version = item["address_book_contact_id"], item["address_book_version"]
        if type(contact_id) is not int or not 0 < contact_id <= 2_147_483_647:
            raise ContactValidationError(f"第 {index} 名负责人的名单 ID 无效。")
        if not isinstance(version, str) or not version.strip() or len(version) > 128:
            raise ContactValidationError(f"第 {index} 名负责人的名单版本无效。")
        if type(item["enabled"]) is not bool:
            raise ContactValidationError(f"第 {index} 名负责人的邮件开关必须为布尔值。")
        if contact_id in seen:
            raise ContactValidationError("负责人不能重复选择。")
        seen.add(contact_id)
        normalized.append({
            "address_book_contact_id": contact_id, "address_book_version": version, "enabled": item["enabled"],
        })
    return normalized


def _validated_selection(db, contacts):
    selection = validate_contacts_payload(contacts)
    ids = [item["address_book_contact_id"] for item in selection]
    owners = {row.id: row for row in db.scalars(
        select(AddressBookContact).where(AddressBookContact.id.in_(ids)).execution_options(populate_existing=True)
    )}
    conflicts = conflicting_emails(db, owners.values())
    invalid_ids = [
        contact_id for contact_id, item in zip(ids, selection)
        if contact_id not in owners or owners[contact_id].version != item["address_book_version"]
        or contact_issues(owners[contact_id], conflicts)
    ]
    if invalid_ids:
        raise ContactValidationError("部分负责人已变化或不可用，请重新核对并选择。",
                                     "CONTACT_SELECTION_STALE", 409, invalid_ids=invalid_ids)
    return selection, [owners[contact_id] for contact_id in ids]


def validate_contact_selection(db: Session, contacts: list[dict]) -> list[dict]:
    """Recheck the complete selection inside the caller's current write transaction."""
    return _validated_selection(db, contacts)[0]


def validate_selection_request(db, payload):
    if not isinstance(payload, dict) or set(payload) != {"contacts"}:
        raise ContactValidationError("请只提交待核对的负责人列表。")
    begin_write(db)
    _, owners = _validated_selection(db, payload["contacts"])
    return {"items": contact_resources(db, owners)}


def _contacts(db, system_id):
    return db.scalars(
        select(SystemContact).where(SystemContact.system_id == system_id)
        .order_by(SystemContact.id).execution_options(populate_existing=True)
    ).all()


def _legacy_match(contact, candidates):
    values, issues = normalized_fields(contact.name, contact.email, contact.phone)
    if issues:
        return "incomplete", None
    matches = candidates[values["email"]]
    if not matches:
        return "missing", None
    if len(matches) != 1:
        return "conflict", None
    candidate = matches[0]
    if not candidate["enabled"]:
        return "conflict", None
    if not candidate["selectable"]:
        return "incomplete", None
    if " ".join(candidate["name"].split()).casefold() != values["name"].casefold():
        return "conflict", None
    # 只在双方均留有电话时核对这条历史记录。候选仍需人工确认。
    if (candidate["phone"].strip() and values["phone"]
            and phone_key(candidate["phone"]) != phone_key(values["phone"])):
        return "conflict", None
    return "candidate", candidate


def _contact_items(db, contacts):
    if not contacts:
        return []
    book_ids = {row.address_book_contact_id for row in contacts if row.address_book_contact_id is not None}
    emails = {row.email.strip().lower() for row in contacts if row.address_book_contact_id is None}
    rows = db.scalars(
        select(AddressBookContact).where(or_(AddressBookContact.id.in_(book_ids),
                                             email_key(AddressBookContact.email).in_(emails)))
        .execution_options(populate_existing=True)
    ).all()
    owners = {row.id: row for row in rows if row.id in book_ids}
    conflicts = conflicting_emails(db, owners.values())
    candidates = defaultdict(list)
    matches = [row for row in rows if row.email.strip().lower() in emails]
    for item in contact_resources(db, matches):
        candidates[item["email"].strip().lower()].append(item)
    items = []
    for contact in contacts:
        owner = owners.get(contact.address_book_contact_id)
        legacy_status, candidate = None, None
        if contact.address_book_contact_id is None:
            legacy_status, candidate = _legacy_match(contact, candidates)
        items.append({
            "id": contact.id, "name": contact.name or "", "email": contact.email,
            "phone": contact.phone or "", "enabled": contact.enabled,
            "address_book_contact_id": contact.address_book_contact_id,
            "address_book_version": owner.version if owner else None,
            "selectable": bool(owner and not contact_issues(owner, conflicts)),
            "legacy_status": legacy_status, "candidate": candidate,
        })
    return items


def legacy_preview(db, *, q=None, offset=0, limit=50):
    query = (
        select(SystemContact, System.system_alias, System.system_name)
        .join(System, System.id == SystemContact.system_id)
        .where(SystemContact.address_book_contact_id.is_(None))
    )
    if q and q.strip():
        query = query.where(or_(*[
            column.icontains(q.strip(), autoescape=True)
            for column in (System.system_name, System.system_alias, SystemContact.name,
                           SystemContact.email, SystemContact.phone)
        ]))
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.execute(query.order_by(System.id, SystemContact.id).offset(offset).limit(limit)).all()
    items = _contact_items(db, [row[0] for row in rows])
    for item, (row, alias, name) in zip(items, rows):
        item.update(system_id=row.system_id, display_name=alias or name)
    return {"items": items, "total": total, "offset": offset, "limit": limit}


def _restorable(db, system):
    return db.scalar(select(SystemContactConversion).where(
        SystemContactConversion.system_id == system.id,
        SystemContactConversion.version == system.contacts_version,
        SystemContactConversion.restored_at.is_(None),
    ))


def list_system_contacts(db: Session, system_id: int) -> dict | None:
    system = db.get(System, system_id, populate_existing=True)
    if system is None:
        return None
    version = system.contacts_version
    items = _contact_items(db, _contacts(db, system_id))
    return {"items": items, "version": version, "can_restore": _restorable(db, system) is not None}


def _check_group(db, system_id, version):
    if type(version) is not int or version < 0:
        raise ContactValidationError("须指定有效的负责人组版本，请刷新后重试。")
    system = db.get(System, system_id, populate_existing=True)
    if system is not None and system.contacts_version != version:
        raise ContactValidationError("系统负责人已更新，请刷新后重新核对。", "CONTACTS_VERSION_STALE", 409)
    return system


def _remove_links(db, links):
    ids = [row.id for row in links]
    if ids:
        # Preserve the actual recipient and delivery status, never point an old dispatch at a new person.
        db.execute(update(ReviewNotification).where(ReviewNotification.contact_id.in_(ids)).values(contact_id=None))
        db.execute(delete(SystemContact).where(SystemContact.id.in_(ids)))


def _before_image(links):
    return json.dumps([{
        "id": link.id, "name": link.name, "phone": link.phone, "email": link.email, "role": link.role,
        "enabled": link.enabled, "address_book_contact_id": link.address_book_contact_id,
        "created_at": link.created_at.isoformat(), "updated_at": link.updated_at.isoformat(),
    } for link in links], ensure_ascii=False)


def stage_replace_system_contacts(
    db: Session, system_id: int, contacts: list[dict], *, version: int,
    confirm_legacy: bool = False, username: str | None = None,
) -> list[SystemContact] | None:
    """Stage one atomic replacement. The caller owns begin_write, commit and rollback."""
    system = _check_group(db, system_id, version)
    if system is None:
        return None
    if not isinstance(confirm_legacy, bool):
        raise ContactValidationError("历史核对确认必须为布尔值。")
    selection, owners = _validated_selection(db, contacts)
    existing = _contacts(db, system_id)
    has_legacy = any(row.address_book_contact_id is None for row in existing)
    if has_legacy and (not confirm_legacy or not username):
        raise ContactValidationError("仍有历史负责人待核对，请核对整组后明确确认。",
                                     "CONTACT_LEGACY_CONFIRM_REQUIRED", 409)
    require_contact_lock(db, [system_id])
    if has_legacy:
        db.add(SystemContactConversion(system_id=system_id, version=version + 1,
                                       previous_json=_before_image(existing), username=username))
    retained = {row.address_book_contact_id: row for row in existing}
    selected_ids = {owner.id for owner in owners}
    _remove_links(db, [row for row in existing if row.address_book_contact_id not in selected_ids])
    links = []
    for item, owner in zip(selection, owners):
        link = retained.get(owner.id)
        if link is None:
            link = SystemContact(system_id=system_id, address_book_contact_id=owner.id)
            db.add(link)
        link.name, link.email, link.phone = owner.name, owner.email.strip().lower(), owner.phone
        link.enabled = item["enabled"]
        links.append(link)
    system.contacts_version += 1
    db.flush()
    db.expire(system, ["contacts"])
    return links


def _stage_restore(db, system_id, version, username):
    system = _check_group(db, system_id, version)
    if system is None:
        return None
    conversion = _restorable(db, system)
    if not conversion or not username:
        raise ContactValidationError("负责人已更新或无可恢复的历史记录，请刷新后核对。",
                                     "CONTACT_RESTORE_UNAVAILABLE", 409)
    require_contact_lock(db, [system_id])
    _remove_links(db, _contacts(db, system_id))
    for item in json.loads(conversion.previous_json):
        # Restoring creates unlinked rows only. No name, email or past ID confers mail authority.
        db.add(SystemContact(
            system_id=system_id, name=item["name"], phone=item["phone"], email=item["email"],
            role=item["role"], enabled=item["enabled"], created_at=datetime.fromisoformat(item["created_at"]),
            updated_at=datetime.fromisoformat(item["updated_at"]),
        ))
    conversion.restored_by, conversion.restored_at = username, utc_now()
    system.contacts_version += 1
    db.flush()
    return system


def _write_group(db, system_id, action, *args, **kwargs):
    try:
        begin_write(db)
        if action(db, system_id, *args, **kwargs) is None:
            db.rollback()
            return None
        result = list_system_contacts(db, system_id)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


def replace_system_contacts(db, system_id, contacts, *, version, confirm_legacy=False, username=None):
    return _write_group(db, system_id, stage_replace_system_contacts, contacts, version=version,
                        confirm_legacy=confirm_legacy, username=username)


def restore_legacy_contacts(db, system_id, *, version, username):
    return _write_group(db, system_id, _stage_restore, version=version, username=username)


def get_enabled_contacts(db: Session, system_id: int) -> list[SystemContact]:
    """Return current, selectable recipients only. No fallback to a historical free-text address."""
    pairs = db.execute(
        select(SystemContact, AddressBookContact)
        .join(AddressBookContact, AddressBookContact.id == SystemContact.address_book_contact_id)
        .where(SystemContact.system_id == system_id, SystemContact.enabled.is_(True),
               AddressBookContact.enabled.is_(True))
        .order_by(SystemContact.id).execution_options(populate_existing=True)
    ).all()
    conflicts = conflicting_emails(db, [owner for _, owner in pairs])
    return [
        link for link, owner in pairs
        if link.email == owner.email.strip().lower() and not contact_issues(owner, conflicts)
    ]
