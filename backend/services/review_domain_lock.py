"""Domain publication locks shared by replacement and background consumers."""
from contextlib import contextmanager, nullcontext
import hashlib

from sqlalchemy import event, text

from services.domain_catalog import stored_review_domain


def _sqlite_mail_lock(db, system_id, review_domain):
    from services.process_control import InstanceLock
    identity = f"{db.get_bind().url}:{system_id}:{review_domain}"
    return InstanceLock("domain-mail-" + hashlib.sha256(identity.encode()).hexdigest())


def lock_domain(db, system_id, review_domain):
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:scope, 0))"),
                   {"scope": f"ledger:{system_id}:{review_domain}"})


def notification_domain_guard(db, run):
    return mail_scope_guard(db, run.system_id, stored_review_domain(run.review_domain, run.domain))


@contextmanager
def mail_scope_guard(db, system_id, category):
    """Hold a mail scope across short commits. Nested scopes share one PG connection."""
    if db.get_bind().dialect.name != "postgresql":
        guard = _sqlite_mail_lock(db, system_id, category)
        try:
            yield guard.acquire()
        finally:
            guard.close()
        return
    scope = f"domain-mail:{system_id}:{category}"
    parent = db.info.get("mail_guard_connection")
    with (nullcontext(parent) if parent is not None else db.get_bind().connect()) as connection:
        pinned = connection is db.get_bind()
        # A pinned worker owns both ORM state and guards. Autobegin through
        # its Session so the reservation commit is never swallowed by an
        # unrelated outer transaction on this same connection.
        executor = db if pinned else connection
        acquired = executor.execute(text("SELECT pg_try_advisory_lock(hashtextextended(:scope, 0))"),
                                    {"scope": scope}).scalar_one()
        if not pinned:
            connection.commit()
        if parent is None:
            db.info["mail_guard_connection"] = connection
        try:
            yield acquired
        finally:
            if parent is None:
                db.info.pop("mail_guard_connection", None)
            if acquired:
                try:
                    if pinned:
                        # Delivery writes were explicitly committed. Discard
                        # any failed transaction before releasing the lock.
                        db.rollback()
                    if not connection.invalidated:
                        connection.execute(text("SELECT pg_advisory_unlock(hashtextextended(:scope, 0))"),
                                           {"scope": scope})
                        connection.commit()
                except Exception:
                    connection.invalidate()
                    raise


def try_lock_domain_mail(db, system_id, review_domain):
    if db.get_bind().dialect.name != "postgresql":
        key = (system_id, review_domain)
        guards = db.info.setdefault("domain_mail_guards", {})
        if key in guards:
            return True
        guard = _sqlite_mail_lock(db, system_id, review_domain)
        if not guard.acquire():
            guard.close()
            return False
        guards[key] = guard
        if not db.info.get("domain_mail_cleanup_registered"):
            def release(session, transaction):
                if transaction.parent is None:
                    for held in session.info.pop("domain_mail_guards", {}).values():
                        held.close()
            event.listen(db, "after_transaction_end", release)
            db.info["domain_mail_cleanup_registered"] = True
        return True
    return db.execute(text("SELECT pg_try_advisory_xact_lock(hashtextextended(:scope, 0))"),
                      {"scope": f"domain-mail:{system_id}:{review_domain}"}).scalar_one()
