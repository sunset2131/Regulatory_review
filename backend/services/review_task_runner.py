"""Execute one persisted review task outside the HTTP request path."""
from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path
from typing import Callable

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from config import UPLOAD_DIR, settings_scope
from db.models import ReviewRun, ReviewTask, System, WorkbookExtraction, K8SWorkbookExtraction
from pipeline.asset_evidence import ASSET_ITEMS, HostEvidence
from services.asset_ledger import validation
from services.asset_ledger.review_assets import RULES_VERSION, admitted_rows
from db.transactions import begin_write
from pipeline.orchestrator import run as run_pipeline
from services.contact_service import ContactValidationError, stage_replace_system_contacts
from services.document_service_client import DocumentServiceError
from services.recheck_service import (
    RecheckNotFoundError,
    RecheckStateError,
    get_recheck_basis,
    merge_recheck_report,
)
from services.review_store import (
    _json_dumps,
    _report_for_storage,
    prepare_new_full_report,
    prepare_review_report,
    stage_full_review,
    stage_full_review_for_system,
    stage_recheck_review,
)
from services import review_recovery
from services.review_task_service import ReviewTaskError, mark_task_failed, validate_incremental_request
from services.workbook_extraction_service import TEMPLATES, extract_workbooks, prepare_run_extractions, stage_run_extractions
from services.system_identity import SystemIdentityError, ensure_new_name
from services.review_counts import run_item_count
from services.review_observability import finish_progress, progress, progress_snapshot
from services.domain_catalog import business_domain, category_fields, normalize_review_domain, rule_family, stored_review_domain
from services.review_domain_state import run_domain_condition
from services.material_domain_action import validate_action
from services.review_domain_lock import lock_domain
from services.review_scope import validate_full_report
from services.review_domain_replacement import cleanup_source_files, remove_source_domain
from services.material_workbooks import TEMPLATE_VERSION
from services.material_preflight import switch_findings
from services.material_trace import observe, record
from services import evidence_policy
from pipeline.workbook_review import MANDATORY_TABLES


logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class TaskInput:
    id: int
    task_type: str
    system_id: int | None
    base_run_id: int | None
    source_file_name: str
    source_file_size: int
    source_path: Path
    request_payload: dict
    material_preflight: dict | None = None
    requested_domain: str | None = None
    previous_domain: str | None = None
    requested_review_domain: str | None = None
    previous_review_domain: str | None = None
    requested_system_name: str | None = None
    material_domain_action: str | None = None
    source_review_domain: str | None = None
    source_base_run_id: int | None = None
    incremental: bool = False
    policy: dict | None = None
    generation: int = 0
    expected_digest: str | None = None


class ReviewTaskRunError(Exception):
    def __init__(self, code: str, message: str, *, findings=None):
        self.findings = findings
        super().__init__(message)
        self.code = code
        self.message = message


@settings_scope()
def run_review_task(
    session_factory: Callable[[], Session],
    task_id: int,
    notification_scheduler: Callable[[int], None] | None = None,
    pipeline_runner: Callable[..., dict] = run_pipeline,
) -> None:
    """Run, persist and complete one task; failures become terminal task rows."""
    outcome = "failed"
    generation = review_recovery.generation()
    try:
        task_input = _load_task_input(session_factory, task_id)
        generation = task_input.generation
        progress("reading_archive")
        with observe(session_factory, task_id), evidence_policy.assessment() as evidence:
            try:
                result = _calculate(task_input, session_factory, pipeline_runner)
            except (Exception, review_recovery.DispatchStopped):
                record("save", False)
                raise
            summary = record("save", True)
            if summary:
                for key in ("report", "raw_report", "merged_report"):
                    if key in result:
                        result[key]["material_trace"] = summary
            policy = task_input.policy or {}
            if policy.get("mode") in ("protect", "observe"):
                protect = policy["mode"] == "protect"
                if protect and policy.get("version") != evidence_policy.VERSION:
                    raise ReviewTaskRunError("REVIEW_POLICY_CHANGED", "审核策略已升级，请重新提交。")
                try:
                    findings = evidence.evaluate(result, task_input.requested_review_domain)
                except Exception:
                    if protect:
                        raise
                    logger.warning("evidence_observation_incomplete task_id=%s", task_id)
                    findings = None
                if findings:
                    findings["pending"] = protect
                    if protect:
                        raise ReviewTaskRunError(evidence_policy.PENDING,
                            "关键材料待核对，本次未生成报告。请核对后重新提交。",
                            findings={"evidence_review": findings})
                    result["evidence_review"] = findings
        progress("persisting")
        run_id, run_no, system_id = _persist_result(session_factory, task_input, result)
        outcome = "succeeded"
    except review_recovery.DispatchStopped:
        mark_task_failed(session_factory, task_id, "REVIEW_MODEL_UNCONFIRMED",
                         "无法确认模型请求状态，已停止自动重试。请核对后重新提交。", generation=generation)
        return
    except DocumentServiceError as exc:
        logger.warning("review_document_service_failed task_id=%s code=%s status=%s request_id=%s",
                       task_id, exc.code, exc.status, exc.request_id)
        mark_task_failed(session_factory, task_id, exc.code, str(exc), generation=generation)
        return
    except ReviewTaskRunError as exc:
        logger.exception("审核任务失败: task_id=%s code=%s", task_id, exc.code)
        mark_task_failed(session_factory, task_id, exc.code, exc.message, final_findings=exc.findings, generation=generation)
        return
    except Exception:
        logger.exception("审核任务发生未分类异常: task_id=%s", task_id)
        mark_task_failed(
            session_factory,
            task_id,
            "REVIEW_PIPELINE_FAILED",
            "审核处理失败，请检查材料后重新提交。", generation=generation,
        )
        return
    finally:
        finish_progress(task_id, outcome)

    logger.info(
        "review_task_succeeded task_id=%s task_type=%s system_id=%s review_run_id=%s",
        task_id,
        task_input.task_type,
        system_id,
        run_id,
    )


def _check_submitter_access(db, task):
    """Repeat at publication under the same write lock as grant changes."""
    from db.auth_models import accounts
    from services.system_access import ADMIN, request_scope

    if task.submitted_by == ADMIN:
        return
    enabled = db.scalar(select(accounts.c.enabled).where(
        accounts.c.username == task.submitted_by))
    with request_scope(task.submitted_by):
        visible = task.system_id is None or db.scalar(select(System.id).where(System.id == task.system_id))
    if not enabled or not visible:
        raise ReviewTaskRunError("REVIEW_ACCESS_REVOKED", "提交账号已停用或系统授权已取消，本次审核未写入。")


def _load_task_input(
    session_factory: Callable[[], Session],
    task_id: int,
) -> TaskInput:
    with session_factory() as db:
        task = db.get(ReviewTask, task_id)
        generation = review_recovery.generation()
        if task is None or task.status != "running" or (generation is not None and task.execution_generation != generation):
            raise ReviewTaskRunError("REVIEW_TASK_PAYLOAD_INVALID", "审核任务状态不正确。")
        _check_submitter_access(db, task)
        try:
            payload = json.loads(task.request_payload_json) if task.request_payload_json else {}
        except json.JSONDecodeError as exc:
            raise ReviewTaskRunError("REVIEW_TASK_PAYLOAD_INVALID", "审核任务参数损坏。") from exc
        if not isinstance(payload, dict):
            raise ReviewTaskRunError("REVIEW_TASK_PAYLOAD_INVALID", "审核任务参数格式不正确。")
        if task.requested_review_domain is None and task.requested_domain:
            task.requested_review_domain = stored_review_domain(None, task.requested_domain)
            task.requested_domain = business_domain(task.requested_review_domain)
            db.commit()
        if task.requested_review_domain is None and task.system_id is not None:
            system = db.get(System, task.system_id)
            if system is not None:
                task.requested_review_domain = stored_review_domain(system.review_domain, system.domain)
                task.requested_domain = system.domain
                task.previous_domain = system.domain
                task.previous_review_domain = task.requested_review_domain
                db.commit()
        if task.requested_review_domain is None and task.task_type == "new_full" and payload.get("domain"):
            task.requested_review_domain = normalize_review_domain(payload["domain"])
            task.requested_domain = business_domain(task.requested_review_domain)
            db.commit()

        source_path = _resolve_source_path(task.source_file_path)
        feedback = json.loads(task.material_feedback_json or "{}")
        expected_digest = None
        if task.recovery_json:
            try:
                expected_digest = review_recovery.check_inputs(db, task)["zip"]
            except Exception as exc:
                raise ReviewTaskRunError("REVIEW_INPUT_CHANGED", "材料基准或审核配置已变更，请重新提交。") from exc
        return TaskInput(
            generation=task.execution_generation,
            expected_digest=expected_digest,
            material_preflight=feedback.get("material_preflight"),
            incremental=feedback.get("incremental") is True,
            policy=feedback.get("evidence_policy"),
            id=task.id,
            task_type=task.task_type,
            system_id=task.system_id,
            base_run_id=task.base_run_id,
            requested_domain=task.requested_domain,
            previous_domain=task.previous_domain,
            requested_review_domain=task.requested_review_domain,
            previous_review_domain=task.previous_review_domain,
            requested_system_name=task.requested_system_name,
            material_domain_action=task.material_domain_action,
            source_review_domain=task.source_review_domain,
            source_base_run_id=task.source_base_run_id,
            source_file_name=task.source_file_name,
            source_file_size=task.source_file_size,
            source_path=source_path,
            request_payload=payload,
        )


def _inherited_hosts(db, task, basis):
    if ASSET_ITEMS.intersection(basis["failed_item_names"]):
        return None
    checked = next((item.get("workbook_validation") for item in basis["previous_report"].get("check_results", ())
                    if item.get("item_name") in ASSET_ITEMS), None)
    if not checked or checked.get("rules_version") != RULES_VERSION or checked.get("status") != "passed":
        return None
    kind = "devices" if basis["previous_report"].get("review_domain") == "S-OS" else "assets"
    snapshot = db.scalar(select(WorkbookExtraction).where(
        WorkbookExtraction.system_id == task.system_id, WorkbookExtraction.review_run_id == task.base_run_id,
        WorkbookExtraction.workbook_type == kind, WorkbookExtraction.status.in_(("ready", "inherited"))))
    if not snapshot or not snapshot.source_run_id:
        return None
    sheets = json.loads(snapshot.comparison_json)
    tables = {}
    for code in ("physical_host", "cloud_host", "database_server"):
        sheet = validation.find_sheet(sheets, code)
        if sheet:
            result = validation.inspect_table(sheet, code, current=True, review=True)
            if result["schema_mismatch"] or result["violations"]:
                return None
            tables[code] = list(admitted_rows(code, result, []))
    evidence = HostEvidence(inherited=True)
    evidence.inventory.index(tables, [])
    return evidence if evidence.inventory.by_name else None


def _incremental_base(run: ReviewRun, review_domain: str) -> dict:
    """Only a complete full review can supply reusable results. Older runs still allow a fresh review."""
    base = {"run_id": run.id, "run_no": run.run_no, "report": {}, "manifest": {}}
    if run.review_type != "full":
        return base
    try:
        report = json.loads(run.merged_report_json)
        validate_full_report(report, review_domain)
        base["report"] = report
        manifest = json.loads(run.incremental_manifest_json or "{}")
        if isinstance(manifest, dict):
            base["manifest"] = manifest
    except (ValueError, TypeError, RecursionError):
        # Missing, malformed or incompatible history must never block the new ZIP.
        logger.info("增量基准缺少有效快照，本轮重新审核: run_id=%s", run.id)
    return base


def _calculate(
    task: TaskInput,
    session_factory: Callable[[], Session],
    pipeline_runner: Callable[..., dict],
) -> dict:
    incremental_base = None
    with session_factory() as db:
        _validate_action(db, task)
        if task.task_type != "new_full" and task.base_run_id is not None:
            system = db.get(System, task.system_id)
            base_run = db.get(ReviewRun, task.base_run_id)
            selected = task.requested_review_domain or task.requested_domain
            if system is None or base_run is None or base_run.system_id != task.system_id:
                code = "RECHECK_BASE_RUN_STALE" if task.task_type == "recheck" else "REVIEW_BASE_RUN_STALE"
                raise ReviewTaskRunError(code, "审核基准轮次不存在或不属于该系统。")
            if selected and stored_review_domain(base_run.review_domain, base_run.domain) != stored_review_domain(selected, None):
                raise ReviewTaskRunError("REVIEW_BASE_RUN_DOMAIN_MISMATCH", "审核基准轮次不属于本次选择的材料域。")
            if _system_baseline(db, system, selected)[1] != task.base_run_id:
                code = "RECHECK_BASE_RUN_STALE" if task.task_type == "recheck" else "REVIEW_BASE_RUN_STALE"
                raise ReviewTaskRunError(code, "该材料域已有更新轮次，请刷新后重新提交。")
            if task.incremental:
                incremental_base = _incremental_base(base_run, selected)
        if task.task_type == "new_full" and task.requested_system_name:
            try:
                ensure_new_name(db, task.requested_system_name, exclude_task_id=task.id)
            except SystemIdentityError as exc:
                raise ReviewTaskRunError(exc.code, str(exc)) from exc
    try:
        zip_bytes = task.source_path.read_bytes()
    except OSError as exc:
        raise ReviewTaskRunError("REVIEW_SOURCE_FILE_MISSING", "审核材料文件不存在或无法读取。") from exc
    if task.expected_digest and hashlib.sha256(zip_bytes).hexdigest() != task.expected_digest:
        raise ReviewTaskRunError("REVIEW_INPUT_CHANGED", "原始材料已变更，请重新提交。")
    if not zip_bytes:
        raise ReviewTaskRunError("REVIEW_SOURCE_FILE_MISSING", "审核材料文件为空。")

    try:
        parsed = {} if pipeline_runner is run_pipeline else None
        if task.task_type != "recheck":
            review_domain = task.requested_review_domain or task.requested_domain
            kwargs = {"requested_domain": review_domain} if review_domain else {}
            manifest = None
            if parsed is not None:
                kwargs["parsed_workbooks"] = parsed
                manifest = {}
                kwargs["manifest_out"] = manifest
            if incremental_base is not None:
                kwargs["incremental_base"] = incremental_base
            report = pipeline_runner(zip_bytes, **kwargs)
            validate_full_report(report, review_domain)
            category = report.get("review_domain") or review_domain or report.get("domain")
            return {
                "report": report,
                "manifest": manifest,
                "extractions": parsed if parsed is not None else _extract_workbooks(
                    zip_bytes, category, strict=task.material_domain_action == "switch_domain",
                ),
            }

        with session_factory() as db:
            basis = get_recheck_basis(
                db,
                task.system_id,
                task.base_run_id,
                task.requested_review_domain or task.requested_domain,
            )
            inherited_hosts = _inherited_hosts(db, task, basis) if parsed is not None else None
        if not basis["needs_recheck"]:
            raise ReviewTaskRunError("RECHECK_BASE_RUN_STALE", "复审基准已无需复审，请重新确认。")
        pipeline_kwargs = {"target_item_names": basis["failed_item_names"]}
        if parsed is not None:
            pipeline_kwargs["parsed_workbooks"] = parsed
            if inherited_hosts:
                pipeline_kwargs["inherited_hosts"] = inherited_hosts
        requested_review = task.requested_review_domain or basis["previous_report"].get("review_domain") or task.requested_domain or basis["previous_report"].get("domain")
        if requested_review:
            pipeline_kwargs["requested_domain"] = requested_review
        if basis.get("legacy_bm") and stored_review_domain(requested_review, None) == "B":
            pipeline_kwargs["legacy_bm"] = True
        raw_report = pipeline_runner(zip_bytes, **pipeline_kwargs)
        merged_report = merge_recheck_report(
            previous_report=basis["previous_report"],
            raw_report=raw_report,
            target_item_names=basis["failed_item_names"],
            previous_run_no=basis.get("base_run_no"),
        )
        merged_report.update(category_fields(requested_review))
        raw_report.update(category_fields(requested_review))
        return {
            "raw_report": raw_report,
            "merged_report": merged_report,
            "target_item_names": basis["failed_item_names"],
            "extractions": parsed if parsed is not None else _extract_workbooks(zip_bytes, requested_review or raw_report.get("review_domain") or raw_report.get("domain")),
        }
    except (DocumentServiceError, ReviewTaskRunError):
        raise
    except (RecheckNotFoundError, RecheckStateError) as exc:
        raise ReviewTaskRunError("RECHECK_BASE_RUN_STALE", "复审基准已发生变化，请重新提交。") from exc
    except Exception as exc:
        if getattr(exc, "code", None):
            raise ReviewTaskRunError(exc.code, str(exc)) from exc
        raise ReviewTaskRunError("REVIEW_PIPELINE_FAILED", "审核处理失败，请检查材料后重新提交。") from exc


def _persist_result(
    session_factory: Callable[[], Session],
    task_input: TaskInput,
    result: dict,
) -> tuple[int, int, int]:
    try:
        if task_input.material_preflight:
            for key in ("report", "raw_report", "merged_report"):
                if key in result:
                    result[key]["material_preflight"] = task_input.material_preflight
        prepared, raw_json, targets_json, baseline, extractions = _prepare_result(session_factory, task_input, result)
    except ReviewTaskRunError:
        raise
    except Exception as exc:
        raise ReviewTaskRunError("REVIEW_PERSIST_FAILED", "审核结果保存失败，请重新提交。") from exc
    observed = progress_snapshot(task_input.id)
    with session_factory() as db:
        begin_write(db)
        try:
            task = db.get(ReviewTask, task_input.id)
            if task is None or task.status != "running" or task.execution_generation != task_input.generation:
                raise ReviewTaskRunError("REVIEW_TASK_PAYLOAD_INVALID", "审核任务状态已发生变化。")
            _check_submitter_access(db, task)
            if (task.task_type, task.system_id, task.base_run_id) != (task_input.task_type, task_input.system_id, task_input.base_run_id):
                raise ReviewTaskRunError("REVIEW_TASK_PAYLOAD_INVALID", "审核任务参数已发生变化。")
            if (task.requested_domain, task.previous_domain, task.requested_review_domain, task.previous_review_domain) != (task_input.requested_domain, task_input.previous_domain, task_input.requested_review_domain, task_input.previous_review_domain):
                raise ReviewTaskRunError("REVIEW_TASK_PAYLOAD_INVALID", "审核域参数已发生变化。")
            if task.requested_system_name != task_input.requested_system_name:
                raise ReviewTaskRunError("REVIEW_TASK_PAYLOAD_INVALID", "系统名称参数已发生变化。")
            if (task.material_domain_action, task.source_review_domain, task.source_base_run_id) != (task_input.material_domain_action, task_input.source_review_domain, task_input.source_base_run_id):
                raise ReviewTaskRunError("REVIEW_TASK_PAYLOAD_INVALID", "域操作参数已发生变化。")
            if (json.loads(task.material_feedback_json or "{}").get("incremental") is True) != task_input.incremental:
                raise ReviewTaskRunError("REVIEW_TASK_PAYLOAD_INVALID", "增量复审选择已发生变化。")
            _validate_action(db, task_input)
            if task_input.material_domain_action == "switch_domain":
                for category in sorted((task_input.source_review_domain, task_input.requested_review_domain)):
                    lock_domain(db, task_input.system_id, category)
            _validate_baseline(db, task_input, prepared, baseline)

            if task_input.task_type == "new_full":
                system, run = stage_full_review(
                    db,
                    result["report"],
                    task_input.source_file_name,
                    task_input.source_file_size,
                    prepared=prepared,
                    owner_username=task.submitted_by,
                )
                # This may be an older queued task, or the selection may have
                # changed during a long review. Never redirect an old approval.
                try:
                    with db.begin_nested():
                        created = stage_replace_system_contacts(
                            db, system.id, task_input.request_payload.get("contacts"), version=0,
                        )
                        if created is None:
                            raise ReviewTaskRunError("REVIEW_PERSIST_FAILED", "负责人保存失败。")
                except ContactValidationError:
                    task.contact_notice = "名单已变化，审核结果已保留。请重新指定负责人，本轮未发送邮件。"
                _stage_extractions(db, run, result.get("extractions"), prepared=extractions)
            elif task_input.task_type == "existing_full":
                if task_input.base_run_id is not None and (system := db.get(System, task_input.system_id)) is not None:
                    base_run = db.get(ReviewRun, task_input.base_run_id)
                    selected = task_input.requested_review_domain or task_input.requested_domain
                    latest = db.execute(
                        select(ReviewRun.id).where(
                            ReviewRun.system_id == task_input.system_id,
                            run_domain_condition(selected),
                        ).order_by(ReviewRun.run_no.desc(), ReviewRun.id.desc()).limit(1)
                    ).scalar_one_or_none() if selected else system.latest_run_id
                    if base_run is None or base_run.system_id != system.id or latest != task_input.base_run_id:
                        raise ReviewTaskRunError("REVIEW_BASE_RUN_STALE", "该材料域已有更新轮次，请刷新后重新提交。")
                staged = stage_full_review_for_system(
                    db,
                    task_input.system_id,
                    result["report"],
                    task_input.source_file_name,
                    task_input.source_file_size,
                    prepared=prepared,
                )
                if staged is None:
                    raise ReviewTaskRunError("REVIEW_PERSIST_FAILED", "目标系统不存在。")
                system, run = staged
                _stage_extractions(db, run, result.get("extractions"), prepared=extractions,
                                   strict=task_input.material_domain_action == "switch_domain")
            elif task_input.task_type == "recheck":
                system = db.get(System, task_input.system_id)
                selected = task_input.requested_review_domain or task_input.requested_domain
                if system is None or _system_baseline(db, system, selected)[1] != task_input.base_run_id:
                    raise ReviewTaskRunError("RECHECK_BASE_RUN_STALE", "该材料域复审基准已发生变化，请重新提交。")
                run = stage_recheck_review(
                    db=db,
                    system=system,
                    raw_report=result["raw_report"],
                    merged_report=result["merged_report"],
                    target_item_names=result["target_item_names"],
                    source_file_name=task_input.source_file_name,
                    source_file_size=task_input.source_file_size,
                    prepared=prepared,
                    prepared_raw_json=raw_json,
                    prepared_targets_json=targets_json,
                )
                _stage_extractions(
                    db, run, result.get("extractions"), inherit_from_run_id=task_input.base_run_id,
                    prepared=extractions,
                )
            else:
                raise ReviewTaskRunError("REVIEW_TASK_PAYLOAD_INVALID", "审核任务类型不正确。")

            if task.task_type != "new_full" and task.contacts_version != system.contacts_version:
                task.contact_notice = "审核期间负责人有变动，本轮未发送邮件。请核对系统负责人。"
            run.notification_contacts_version = None if task.contact_notice else system.contacts_version
            run.material_domain_action = task.material_domain_action
            run.source_review_domain = task.source_review_domain
            run.source_base_run_id = task.source_base_run_id
            cleanup_paths = set()
            if task_input.material_domain_action == "switch_domain":
                current_template = prepared.report.get("template_version") == TEMPLATE_VERSION
                if current_template:
                    checks = [item for item in prepared.report.get("check_results", ()) if item.get("workbook_validation")]
                    if len(checks) != 2 or any(item["workbook_validation"]["status"] != "passed" for item in checks):
                        raise ReviewTaskRunError(
                            "TARGET_ASSET_VALIDATION_FAILED", "目标域必需清单未通过校验，原域已保留。",
                            findings=switch_findings(prepared.report, run.review_domain),
                        )
                if prepared.report.get("asset_review_version"):
                    expected = {"devices", "accounts"} if run.review_domain == "S-OS" else {"assets", "interfaces"}
                    ready = {row.workbook_type for row in extractions if isinstance(row, WorkbookExtraction)
                             and row.status == "ready" and row.source_file and row.comparison_json}
                    if (not expected <= ready or any(isinstance(row, K8SWorkbookExtraction) and row.status != "ready"
                                                      for row in extractions)):
                        raise ReviewTaskRunError("TARGET_ASSET_VALIDATION_FAILED", "目标域审核快照不完整，原域已保留。")
                elif db.get_bind().dialect.name == "postgresql":
                    from services.asset_ledger.sync import ERROR_STATES, enqueue_sync, sync_run
                    db.flush()
                    validated = sync_run(db, run.id, domain_locked=True)
                    expected = {"os_device", "os_host_account"} if validated["review_domain"] == "S-OS" else {"system_profile"}
                    if current_template:
                        expected = (MANDATORY_TABLES["devices"] | MANDATORY_TABLES["accounts"] if validated["review_domain"] == "S-OS"
                                    else MANDATORY_TABLES["assets"] | MANDATORY_TABLES["interfaces"])
                        states = {item["table_code"]: item["status"] for item in validated["tables"]}
                        if not expected <= states.keys() or not any(states.get(code) == "ready" for code in ("physical_host", "cloud_host")):
                            raise ReviewTaskRunError("TARGET_ASSET_VALIDATION_FAILED", "目标域台账未完成，原域已保留。")
                    invalid = next((item for item in validated["tables"] if item["status"] in ERROR_STATES
                                    or (item["table_code"] in expected and item["status"] != "ready")), None)
                    if invalid:
                        detail = (invalid.get("error_detail") or {}).get("summary") or invalid["error_code"] or f"缺少有效清单：{invalid['table_code']}"
                        raise ReviewTaskRunError("TARGET_ASSET_VALIDATION_FAILED", f"目标域台账校验失败，原域已保留。{detail}")
                    job = enqueue_sync(db, run)
                    db.execute(text("UPDATE asset.asset_ledger_sync_jobs SET status='succeeded', updated_at=now() WHERE id=:id"), {"id": job["id"]})
                cleanup_paths = remove_source_domain(db, system, task_input.source_review_domain,
                                                     current_task_id=task.id, error_type=ReviewTaskRunError)
                run.domain_switch_applied = True
                task.domain_switch_applied = True
            for field, value in observed.items():
                setattr(task, field, value)
            item_count = run_item_count(run)
            if item_count is not None:
                task.completed_items = task.total_items = item_count
            if result.get("evidence_review"):
                feedback = json.loads(task.material_feedback_json or "{}")
                feedback["evidence_review"] = result["evidence_review"]
                task.material_feedback_json = json.dumps(feedback, ensure_ascii=False)
            task.recovery_json = None
            task.status = "succeeded"
            task.phase = "completed"
            task.phase_label = "审核完成"
            task.current_file = None
            task.system_id = system.id
            task.review_run_id = run.id
            task.finished_at = datetime.utcnow()
            task.last_progress_at = task.finished_at
            task.heartbeat_at = task.finished_at
            task.error_code = None
            task.error_message = None
            task.request_payload_json = None
            if db.get_bind().dialect.name == "postgresql" and task_input.material_domain_action != "switch_domain":
                try:
                    with db.begin_nested():
                        from services.asset_ledger.sync import enqueue_sync
                        enqueue_sync(db, run)
                except Exception as exc:
                    logger.warning("asset_ledger_enqueue_failed run_id=%s error_type=%s", run.id, type(exc).__name__)
            db.commit()
            if cleanup_paths:
                try:
                    cleanup_source_files(session_factory, cleanup_paths, UPLOAD_DIR)
                except Exception as error:
                    logger.warning("domain_switch_cleanup_deferred task_id=%s error_type=%s", task.id, type(error).__name__)
            return run.id, run.run_no, system.id
        except ReviewTaskRunError:
            db.rollback()
            raise
        except Exception as exc:
            db.rollback()
            raise ReviewTaskRunError("REVIEW_PERSIST_FAILED", "审核结果保存失败，请重新提交。") from exc


def _validate_action(db, task):
    try:
        validate_incremental_request(task.incremental, task.task_type, task.base_run_id,
                                     task.requested_review_domain, task.material_domain_action)
        validate_action(db, task_type=task.task_type, system_id=task.system_id,
                        target_domain=task.requested_review_domain or task.requested_domain,
                        base_run_id=task.base_run_id, action=task.material_domain_action,
                        source_domain=task.source_review_domain, source_base_run_id=task.source_base_run_id,
                        error_type=ReviewTaskError)
    except ReviewTaskError as error:
        raise ReviewTaskRunError(error.code, error.message) from error


def _find_target_system(db, task_input, prepared):
    if task_input.task_type == "new_full":
        try:
            ensure_new_name(db, prepared.identity_name, exclude_task_id=task_input.id)
        except SystemIdentityError as exc:
            raise ReviewTaskRunError(exc.code, str(exc)) from exc
        return None
    return db.get(System, task_input.system_id)


def _system_baseline(db, system, review_domain=None):
    if system is None:
        return None, None, 0, 0
    domain = stored_review_domain(review_domain, None) if review_domain else None
    latest_query = select(ReviewRun.id).where(ReviewRun.system_id == system.id)
    domain_query = select(func.max(ReviewRun.domain_run_no)).where(ReviewRun.system_id == system.id)
    if domain:
        latest_query = latest_query.where(run_domain_condition(domain))
        domain_query = domain_query.where(run_domain_condition(domain))
    latest_id = db.execute(latest_query.order_by(ReviewRun.run_no.desc(), ReviewRun.id.desc()).limit(1)).scalar_one_or_none()
    run_no = db.scalar(select(func.max(ReviewRun.run_no)).where(ReviewRun.system_id == system.id))
    domain_run_no = db.scalar(domain_query)
    return system.id, latest_id, int(run_no or 0), int(domain_run_no or 0)


def _validate_baseline(db, task_input, prepared, baseline):
    system = _find_target_system(db, task_input, prepared)
    selected = task_input.requested_review_domain or task_input.requested_domain or prepared.report.get("review_domain")
    if task_input.task_type in {"recheck", "existing_full"} and task_input.base_run_id is not None and _system_baseline(db, system, selected)[1] != task_input.base_run_id:
        code = "RECHECK_BASE_RUN_STALE" if task_input.task_type == "recheck" else "REVIEW_BASE_RUN_STALE"
        raise ReviewTaskRunError(code, "系统最新轮次已发生变化，请刷新后重新提交。")
    if _system_baseline(db, system, selected) != baseline:
        code = "RECHECK_BASE_RUN_STALE" if task_input.task_type == "recheck" else "REVIEW_PERSIST_FAILED"
        raise ReviewTaskRunError(code, "审核保存基准已发生变化，请重新提交。")


def _prepare_result(session_factory, task_input, result):
    raw_json = targets_json = None
    if task_input.task_type == "recheck":
        with session_factory() as db:
            system = db.get(System, task_input.system_id)
            if system is None:
                raise ReviewTaskRunError("REVIEW_SYSTEM_NOT_FOUND", "目标系统不存在。")
            identity = {"system_name": system.system_name, **category_fields(task_input.requested_review_domain or task_input.requested_domain or stored_review_domain(system.review_domain, system.domain))}
        raw_report = _report_for_storage({**result["raw_report"], **identity})
        current_names = {str(item.get("item_name") or "") for item in raw_report.get("check_results") or [] if isinstance(item, dict)}
        prepared = prepare_review_report({**result["merged_report"], **identity}, current_names)
        raw_json = _json_dumps(raw_report)
        targets_json = _json_dumps(result["target_item_names"])
    elif task_input.task_type == "new_full":
        report = dict(result["report"])
        if task_input.requested_system_name:
            report["system_name"] = task_input.requested_system_name
        report.update(category_fields(task_input.requested_review_domain or task_input.requested_domain or report.get("review_domain") or report.get("domain")))
        prepared = prepare_review_report(report) if task_input.requested_system_name else prepare_new_full_report(report, task_input.source_file_name)
    elif task_input.task_type == "existing_full":
        report = dict(result["report"])
        with session_factory() as db:
            system = db.get(System, task_input.system_id)
            if system is None:
                raise ReviewTaskRunError("REVIEW_PERSIST_FAILED", "目标系统不存在。")
            report["system_name"] = system.system_name
            review_domain = task_input.requested_review_domain or task_input.requested_domain or report.get("review_domain") or system.review_domain or system.domain
            report.update(category_fields(review_domain))
        prepared = prepare_review_report(report)
    else:
        raise ReviewTaskRunError("REVIEW_TASK_PAYLOAD_INVALID", "审核任务类型不正确。")

    if task_input.task_type in {"new_full", "existing_full"} and result.get("manifest"):
        prepared = replace(prepared, incremental_manifest_json=_json_dumps(result["manifest"]))

    with session_factory() as db:
        system = _find_target_system(db, task_input, prepared)
        selected = task_input.requested_review_domain or task_input.requested_domain or prepared.report.get("review_domain")
        baseline = _system_baseline(db, system, selected)
        if task_input.task_type == "existing_full" and task_input.base_run_id is None and baseline[1] is not None:
            raise ReviewTaskRunError("REVIEW_BASE_RUN_STALE", "该材料域已存在审核轮次，请刷新后提供基准轮次。")
        if task_input.task_type in {"recheck", "existing_full"} and task_input.base_run_id is not None and _system_baseline(db, system, selected)[1] != task_input.base_run_id:
            code = "RECHECK_BASE_RUN_STALE" if task_input.task_type == "recheck" else "REVIEW_BASE_RUN_STALE"
            raise ReviewTaskRunError(code, "系统最新轮次已发生变化，请刷新后重新提交。")
        selected_review = task_input.requested_review_domain or task_input.requested_domain or prepared.report.get("review_domain") or (stored_review_domain(system.review_domain, system.domain) if system else prepared.report.get("domain") or "未知")
        selected_domain = business_domain(selected_review)
        run = ReviewRun(
            system_id=baseline[0], run_no=baseline[2] + 1, domain_run_no=baseline[3] + 1,
            domain=str(selected_domain),
            review_domain=str(selected_review),
        )
        inherit_from = task_input.base_run_id if task_input.task_type == "recheck" else None
        try:
            extractions = prepare_run_extractions(db, run, result.get("extractions"), inherit_from,
                                                  template_version=prepared.report.get("template_version"))
        except Exception as exc:
            logger.error("标准清单准备失败: task_id=%s error_type=%s", task_input.id, type(exc).__name__)
            if task_input.material_domain_action == "switch_domain":
                raise ReviewTaskRunError("EXTRACTION_PERSIST_FAILED", "目标材料域的清单准备失败，原材料域已保留。") from exc
            kinds = TEMPLATES.get(rule_family(run.review_domain), {"interfaces": None, "assets": None})
            if prepared.report.get("template_version") == TEMPLATE_VERSION:
                kinds = result.get("extractions") or {}
            failed = {kind: {"status": "failed", "error_code": "EXTRACTION_PERSIST_FAILED", "error_message": "清单保存失败，审核结果已保留。"} for kind in kinds}
            extractions = prepare_run_extractions(db, run, failed, inherit_from,
                                                  template_version=prepared.report.get("template_version"))
    return prepared, raw_json, targets_json, baseline, extractions


def _resolve_source_path(relative_path: str) -> Path:
    root = UPLOAD_DIR.resolve()
    path = (root / str(relative_path or "")).resolve()
    try:
        path.relative_to(root)
    except ValueError as exc:
        raise ReviewTaskRunError("REVIEW_SOURCE_FILE_MISSING", "审核材料文件路径不正确。") from exc
    if not path.is_file():
        raise ReviewTaskRunError("REVIEW_SOURCE_FILE_MISSING", "审核材料文件不存在或无法读取。")
    return path


def _extract_workbooks(zip_bytes: bytes, domain: str, *, strict=False) -> dict:
    progress("extracting_workbooks", current_file=None)
    try:
        return extract_workbooks(zip_bytes, domain)
    except Exception as exc:
        logger.error("标准清单提取失败: error_type=%s", type(exc).__name__)
        if strict:
            raise ReviewTaskRunError("EXTRACTION_FAILED", "目标材料域清单提取异常，原材料域已保留。") from exc
        kinds = TEMPLATES.get(rule_family(domain), {"interfaces": None, "assets": None})
        return {kind: {"status": "failed", "error_code": "EXTRACTION_FAILED", "error_message": "清单提取失败，不影响审核结果。"} for kind in kinds}


def _stage_extractions(db, run, parsed, inherit_from_run_id=None, *, prepared=None, strict=False):
    try:
        with db.begin_nested():
            stage_run_extractions(db, run, parsed, inherit_from_run_id, prepared=prepared)
            db.flush()
    except Exception as exc:
        logger.error("标准清单保存失败: run_id=%s error_type=%s", run.id, type(exc).__name__)
        if strict:
            raise ReviewTaskRunError("EXTRACTION_PERSIST_FAILED", "目标材料域清单保存失败，原材料域已保留。") from exc
        kinds = TEMPLATES.get(rule_family(run.review_domain or run.domain), {"interfaces": None, "assets": None})
        current_template = json.loads(run.raw_report_json or "{}").get("template_version") == TEMPLATE_VERSION
        if current_template:
            kinds = parsed or {}
        failed = {kind: {"status": "failed", "error_code": "EXTRACTION_PERSIST_FAILED", "error_message": "清单保存失败，审核结果已保留。"} for kind in kinds}
        replacement = prepare_run_extractions(db, run, failed, inherit_from_run_id, template_version=TEMPLATE_VERSION) if current_template else None
        stage_run_extractions(db, run, failed, inherit_from_run_id, prepared=replacement)
