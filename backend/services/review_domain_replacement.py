"""Remove a source domain only inside the target review publication transaction."""
import logging

from sqlalchemy import delete, func, select, text, update

from db import handover_models
from db.models import Base, ReviewManualConfirmation, ReviewRun, ReviewTask, ReviewUpload
from services.asset_ledger.registry import TABLES
from services.domain_catalog import normalize_review_domain
from services.material_domain_action import validate_action
from services.review_domain_state import run_domain_condition
from services.review_domain_lock import lock_domain, try_lock_domain_mail
from services.review_store import _refresh_system_domain_state

logger = logging.getLogger(__name__)

REFERENCE_COLUMNS = {"base_run_id", "source_run_id", "summary_source_run_id", "source_draft_id",
                     "profile_id", "root_delivery_id", "parent_delivery_id", "related_delivery_id"}
OWNED_TABLES = {
    "review_runs", "review_tasks", "review_uploads", "review_items", "review_notifications",
    "review_milestone_summaries", "workbook_extractions", "k8s_workbook_extractions",
    "system_information_profiles", "handover_email_drafts", "handover_email_recipients",
    "handover_email_attachments", "handover_email_inline_images", "handover_recipient_import_previews",
    "handover_email_deliveries", "handover_email_delivery_events", "handover_email_delivery_recipients",
}


def _source_records(db, system_id, source_domain, current_task_id=None):
    """Collect owned rows without locks, updates, file access or traversal of references."""
    run_ids = set(db.scalars(select(ReviewRun.id).where(
        ReviewRun.system_id == system_id, run_domain_condition(source_domain),
    )))
    pending_mail = db.scalar(select(handover_models.HandoverEmailDelivery.id).join(
        handover_models.HandoverEmailDraft,
        handover_models.HandoverEmailDelivery.draft_id == handover_models.HandoverEmailDraft.id,
    ).where(handover_models.HandoverEmailDraft.review_run_id.in_(run_ids),
            handover_models.HandoverEmailDelivery.status == "pending").limit(1))
    selected = {"review_runs": run_ids}
    for model in (ReviewTask, ReviewUpload):
        category = model.requested_review_domain
        legacy = model.requested_domain
        legacy_names = {"B": ("B", "BM"), "S-OS": ("S-OS", "OS")}.get(source_domain, (source_domain,))
        query = select(model.id).where(model.system_id == system_id,
                                      (category == source_domain) | (category.is_(None) & legacy.in_(legacy_names)))
        if model is ReviewTask and current_task_id is not None:
            query = query.where(model.id != current_task_id)
        selected[model.__tablename__] = set(db.scalars(query))
    tables = {table.name: table for table in Base.metadata.sorted_tables if table.schema is None and table.name in OWNED_TABLES}
    edges = [(table, column, foreign_key.column.table.name) for table in tables.values()
             for column in table.columns for foreign_key in column.foreign_keys]
    expanded = {}
    changed = True
    while changed:
        changed = False
        for table, column, parent in edges:
            if parent not in selected or column.name in REFERENCE_COLUMNS:
                continue
            # Only revisit an edge when more parent rows were discovered via another path.
            key = (table.name, column.name)
            if not selected[parent] or expanded.get(key) == len(selected[parent]):
                continue
            expanded[key] = len(selected[parent])
            found = set(db.scalars(select(table.c.id).where(column.in_(selected[parent]))))
            existing = selected.setdefault(table.name, set())
            if found - existing:
                existing.update(found)
                changed = True
    return tables, edges, selected, pending_mail is not None


def _ledger_counts(db, system_id, source_domain):
    if db.get_bind().dialect.name != "postgresql":
        return {"ledger_rows": 0, "ledger_workbooks": 0, "ledger_jobs": 0}
    # Column and table identifiers come exclusively from the fixed ledger registry.
    def counter(table):
        return f'(SELECT count(*) FROM asset."{table}" WHERE system_id=:system AND review_domain=:domain)'

    rows = " + ".join(counter(item["table"]) for item in TABLES.values())
    command = f"""SELECT {rows} AS ledger_rows,
        {counter("asset_ledger_workbook_instances")} AS ledger_workbooks,
        {counter("asset_ledger_sync_jobs")} AS ledger_jobs"""
    return dict(db.execute(text(command), {"system": system_id, "domain": source_domain}).mappings().one())


def preview_domain_replacement(db, system_id, source_domain, target_domain, source_base_run_id, *, error_type):
    """Point-in-time counts only. Never include material, file paths, addresses or delivery contents."""
    try:
        target = normalize_review_domain(target_domain)
    except ValueError as exc:
        raise error_type(400, "REVIEW_DOMAIN_ACTION_INVALID", "请指定有效的目标材料域。") from exc
    _, source, _ = validate_action(
        db, task_type="existing_full", system_id=system_id, target_domain=target, base_run_id=None,
        action="switch_domain", source_domain=source_domain, source_base_run_id=source_base_run_id,
        error_type=error_type,
    )
    _, _, selected, pending = _source_records(db, system_id, source)

    def count(*names):
        return sum(len(selected.get(name, ())) for name in names)

    counts = {
        "runs": count("review_runs"),
        "checks": count("review_items"),
        "confirmations": db.scalar(select(func.count()).select_from(ReviewManualConfirmation).where(
            ReviewManualConfirmation.review_run_id.in_(selected["review_runs"]))),
        "extractions": count("workbook_extractions", "k8s_workbook_extractions"),
        "milestones": count("review_milestone_summaries"),
        "tasks": count("review_tasks"),
        "uploads": count("review_uploads"),
        "profiles": count("system_information_profiles"),
        "notifications": count("review_notifications"),
        "drafts": count("handover_email_drafts"),
        "deliveries": count("handover_email_deliveries"),
        "mail_details": count(
            "handover_email_recipients", "handover_email_attachments", "handover_email_inline_images",
            "handover_recipient_import_previews", "handover_email_delivery_events", "handover_email_delivery_recipients",
        ),
        **_ledger_counts(db, system_id, source),
    }
    return {
        "system_id": system_id, "source_review_domain": source, "target_review_domain": target,
        "source_base_run_id": source_base_run_id,
        "source_run_no": db.scalar(select(ReviewRun.run_no).where(ReviewRun.id == source_base_run_id)),
        "pending_mail": pending, "counts": counts,
    }


def remove_source_domain(db, system, source_domain, *, current_task_id, error_type):
    lock_domain(db, system.id, source_domain)
    if not try_lock_domain_mail(db, system.id, source_domain):
        raise error_type("REVIEW_DOMAIN_EMAIL_BUSY", "源材料域正在发送审核邮件，请稍后重新提交。")
    tables, edges, selected, pending_mail = _source_records(db, system.id, source_domain, current_task_id)
    if pending_mail:
        raise error_type("REVIEW_DOMAIN_EMAIL_BUSY", "源材料域存在发送中或待对账的邮件，请处理后重新提交。")
    paths = set()
    object_ids = set()
    for name in ("handover_email_attachments", "handover_email_inline_images"):
        table = tables[name]
        object_ids.update(db.scalars(select(table.c.content_object_id).where(table.c.id.in_(selected.get(name, set())))))
    for table_name, names in {"review_tasks": ("source_file_path",), "review_uploads": ("source_file_path", "temp_file_path")}.items():
        table = tables[table_name]
        for name in names:
            paths.update(value for value in db.scalars(select(table.c[name]).where(table.c.id.in_(selected[table_name]))) if value)
    if db.get_bind().dialect.name == "postgresql":
        _remove_ledger(db, system.id, source_domain, current_task_id)
    for table, column, parent in edges:
        if parent in selected and column.nullable:
            db.execute(update(table).where(column.in_(selected[parent])).values({column.name: None}))
    pending = {name for name, identifiers in selected.items() if identifiers}
    while pending:
        leaves = [name for name in pending if not any(
            table.name in pending and parent == name and not column.nullable for table, column, parent in edges
        )]
        if not leaves:
            raise error_type("REVIEW_DOMAIN_CLEANUP_FAILED", "源材料域存在无法安全清理的关联，已保留原数据。")
        for name in leaves:
            table = tables[name]
            db.execute(delete(table).where(table.c.id.in_(selected[name])))
            pending.remove(name)
    db.flush()
    _refresh_system_domain_state(db, system)
    return {"uploads": paths, "content_object_ids": object_ids}


def _remove_ledger(db, system_id, domain, task_id):
    context = {"app.operator": "系统域切换", "app.source_system": "交维审核系统", "app.reason": "删除被替换材料域的正式台账",
               "app.request_id": f"domain-switch-{task_id}", "app.source_type": "import", "app.expected_version": ""}
    for key, value in context.items():
        db.execute(text("SELECT set_config(:key,:value,true)"), {"key": key, "value": value})
    for item in TABLES.values():
        db.execute(text(f'DELETE FROM asset."{item["table"]}" WHERE system_id=:system AND review_domain=:domain'), {"system": system_id, "domain": domain})
    for table in ("asset_ledger_workbook_instances", "asset_ledger_sync_jobs"):
        db.execute(text(f'DELETE FROM asset."{table}" WHERE system_id=:system AND review_domain=:domain'), {"system": system_id, "domain": domain})


def cleanup_source_files(session_factory, candidates, upload_root):
    root = upload_root.resolve()
    for relative in candidates["uploads"]:
        path = (root / relative).resolve()
        if path == root or root not in path.parents:
            continue
        try:
            with session_factory() as db:
                referenced = db.scalar(select(ReviewTask.id).where(ReviewTask.source_file_path == relative).limit(1))
                referenced = referenced or db.scalar(select(ReviewUpload.id).where(
                    (ReviewUpload.source_file_path == relative) | (ReviewUpload.temp_file_path == relative)).limit(1))
                if referenced:
                    continue
            path.unlink(missing_ok=True)
        except OSError as error:
            logger.warning("domain_switch_file_cleanup_failed error_type=%s", type(error).__name__)
    from config import HANDOVER_ATTACHMENT_DIR
    from db.transactions import begin_write
    for identifier in candidates["content_object_ids"]:
        with session_factory() as db:
            begin_write(db)
            content = db.get(handover_models.HandoverContentObject, identifier)
            used = db.scalar(select(handover_models.HandoverEmailAttachment.id).where(handover_models.HandoverEmailAttachment.content_object_id == identifier).limit(1))
            used = used or db.scalar(select(handover_models.HandoverEmailInlineImage.id).where(handover_models.HandoverEmailInlineImage.content_object_id == identifier).limit(1))
            if content is None or used:
                continue
            root = HANDOVER_ATTACHMENT_DIR.resolve()
            path = (root / content.storage_key).resolve()
            if root not in path.parents:
                continue
            try:
                path.unlink(missing_ok=True)
            except OSError as error:
                logger.warning("domain_switch_content_cleanup_failed error_type=%s", type(error).__name__)
                continue
            db.delete(content)
            db.commit()
