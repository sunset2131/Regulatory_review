"""Exclude recipient changes during one actual delivery, without a global SMTP lock."""
from collections.abc import Iterable

from sqlalchemy.orm import Session

from services.review_domain_lock import mail_scope_guard, try_lock_domain_mail


# A reserved scope outside the material domain catalog. Reuse the transaction
# guard's PG advisory lock and SQLite process lock, including automatic release.
_CONTACT_SCOPE = "@recipients"


def delivery_guard(db: Session, system_id: int):
    """Keep this one system stable between reserving an attempt and its outcome."""
    return mail_scope_guard(db, system_id, _CONTACT_SCOPE)


def lock_contact_changes(db: Session, system_ids: Iterable[int]) -> bool:
    """Callers roll back on contention. Never wait while holding a write lock."""
    return all(try_lock_domain_mail(db, system_id, _CONTACT_SCOPE) for system_id in sorted(set(system_ids)))
