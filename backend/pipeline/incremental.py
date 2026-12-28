"""Private, per-run evidence snapshot for opt-in same-domain full reviews."""
from copy import deepcopy
import hashlib
import json
from pathlib import Path

import config
from services.evidence_policy import VERSION as EVIDENCE_VERSION, incomplete
from services.asset_ledger.review_assets import RULES_VERSION
from services.material_workbooks import TEMPLATE_VERSION
from .archive_handler import ZIP_METADATA_FILE
from .asset_evidence import ASSET_ITEMS, IP_FIELDS, NAME_FIELDS
from .workbook_review import workbook_kinds

# Bump when prompt, scoring, retrieval or evidence semantics change.
VERSION = 2
SETTINGS = ("AI_MODEL", "AI_BASE_URL", "AI_THINKING_TYPE", "AI_REASONING_EFFORT",
            "MAX_TEXT_LENGTH", "MATERIAL_CLASSIFICATION_ENABLED", "MATERIAL_CLASSIFICATION_MAX_CHUNKS",
            "MATERIAL_CLASSIFICATION_CHUNK_SIZE")
DOC_KEYS = ("path", "file_name", "content", "source_type", "block_id", "source_location",
            "file_time", "content_time", "parse_error", "parse_warning", "retrieval_score")


def _digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False,
                                     separators=(",", ":"), default=str).encode()).hexdigest()


def inventory(root):
    files = {}
    for path in Path(root).rglob("*"):
        name = path.relative_to(root).as_posix()
        if path.is_file() and name != ZIP_METADATA_FILE:
            with path.open("rb") as stream:
                files[name] = hashlib.file_digest(stream, "sha256").hexdigest()
    return files


def _diff(old, new):
    if not isinstance(old, dict):
        return None
    result = {}
    for key, names in (("added", new.keys() - old.keys()), ("removed", old.keys() - new.keys()),
                       ("modified", {p for p in new.keys() & old.keys() if new[p] != old[p]})):
        result[key] = sorted(names)[:50]
        result[key + "_count"] = len(names)
    return result


def _clean(decision):
    return (decision.get("pass") is True and decision.get("review_status") == "passed"
            and decision.get("score_level") != "warning" and isinstance(decision.get("score"), (float, int))
            and not any(decision.get(key) for key in (
                "missing_fields", "critical_missing_fields", "optional_missing_fields",
                "semantic_findings", "critical_semantic_findings", "host_check_skipped",
                "parse_errors", "parse_warnings", "inherited_from_run_no")))


def _documents(docs, files):
    # Keep ordering, evidence locations and the time source used by the extractor.
    return _digest([([doc.get(key) for key in DOC_KEYS], files.get(doc.get("path"))) for doc in docs])


class RecordingIndex:
    """Record the *actual* adaptive queries, including empty / duplicate results."""
    def __init__(self, index, files):
        self.index = index
        self.files = files
        self.queries = []
        self.degraded = False

    def retrieve(self, rule, synonyms, *, level, directory, limit):
        try:
            docs = self.index.retrieve(rule, synonyms, level=level, directory=directory, limit=limit)
            self.queries.append(dict(fields=rule["required_fields"], level=level, digest=_documents(docs, self.files)))
            paths = {doc.get("path") for doc in docs}
            for path in paths:
                blocks = self.index.files.get(path, {}).get("blocks")
                if path not in self.files or not blocks or any(
                        b.get("parse_error") or b.get("parse_warning") or b.get("block_id") == "flat-fallback"
                        for b in blocks):
                    self.degraded = True
            return docs
        except Exception:
            self.degraded = True
            raise


class Assessment:
    """One worker owns this state. Cached inputs must be proven equivalent."""
    def __init__(self, name, files, prior, decision, reason, assets_changed):
        self.name, self.files, self.prior = name, files, prior
        self.decision, self.reason, self.assets_changed = decision, reason, assets_changed
        self.reused = False
        self.record = None

    def check(self, index, directory, rule, docs, synonyms):
        if workbook_kinds(rule["domains"][0], self.name):
            self.reason = "按本轮工作簿重新核验"
            return None
        if not index or not docs or index.classification_degraded or index.parse_errors_under(directory) or index.parse_warnings_under(directory):
            self.reason = "解析或分类依据不足"
            return None
        self.record = RecordingIndex(index, self.files)
        self.inputs = _digest([rule, _documents(docs, self.files)])
        if self.reason:
            return None
        if not _clean(self.decision):
            self.reason = "上轮未通过、存在预警或证据不完整"
            return None
        if self.assets_changed and (self.decision.get("asset_cross_check") or
                set(self.decision.get("fields", {})) & (IP_FIELDS | NAME_FIELDS) or
                any(word in self.name for word in ("监控", "备份", "连续性", "账号"))):
            self.reason = "关联资产清单发生变化"
            return None
        if (self.prior.get("inputs") != self.inputs or not self.prior.get("queries")
                or self.prior.get("trace") != _digest(self.prior.get("queries"))):
            self.reason = "本项证据有变化或缺少可靠快照"
            return None
        for level, query in enumerate(self.prior["queries"]):
            if level > 2 or not isinstance(query, dict) or query.get("level") != level or not query.get("fields"):
                self.record.queries.clear()
                self.reason = "上轮检索记录不完整"
                return None
            self.record.retrieve({**rule, "required_fields": query["fields"]}, synonyms,
                                 level=level, directory=directory,
                                 limit=config.setting("MAX_TEXT_LENGTH", config.MAX_TEXT_LENGTH))
            if self.record.queries[-1] != query or self.record.degraded or index.classification_degraded:
                self.record.queries.clear()
                self.reason = "关联检索证据发生变化"
                return None
        self.reason = "材料、审核规则及检索依据一致"
        self.reused = True
        return deepcopy(self.decision)

    def snapshot(self, decision):
        if incomplete(self.name) or not self.record or self.record.degraded or not self.record.queries or not _clean(decision):
            return None
        return dict(inputs=self.inputs, queries=self.record.queries, trace=_digest(self.record.queries))


def prepare(items, files, domain, rules, synonyms, base, manifest):
    policy = _digest([VERSION, EVIDENCE_VERSION, domain, TEMPLATE_VERSION, RULES_VERSION, rules, synonyms,
                      {k: config.setting(k, getattr(config, k, None)) for k in SETTINGS}])
    manifest.update(version=VERSION, policy=policy, files=files, checks={})
    old = (base or {}).get("manifest") or {}
    report = (base or {}).get("report") or {}
    decisions = {r["item_name"]: r for r in report.get("check_results", [])}
    if not isinstance(old, dict) or old.get("version") != VERSION or not isinstance(old.get("files"), dict):
        old = {}
    changes = _diff(old.get("files"), files)
    changed = {p for p in files.keys() | old.get("files", {}).keys() if files.get(p) != old.get("files", {}).get(p)}
    def touched(item):
        if not item["dir"].get("path"):
            return False
        prefix = Path(item["dir"]["path"]).relative_to(item["source_root"]).as_posix() + "/"
        return any(path.startswith(prefix) for path in changed)
    # Include removal of an entire asset directory, and inventory outside its normal location.
    assets = _digest([item.get("asset_result") for item in items if item["rule"]["name"] in ASSET_ITEMS])
    manifest["asset_result"] = assets
    assets_changed = (assets != old.get("asset_result") or any(touched(i) for i in items if i["rule"]["name"] in ASSET_ITEMS)
                      or any(p.lower().endswith((".xlsx", ".xls", ".xlsm")) for p in changed))
    for item in items:
        name = item["rule"]["name"]
        reason = ""
        if not old or old.get("version") != VERSION or not report or not isinstance(old.get("checks"), dict):
            reason = "基准轮次没有可用的完整审核快照"
        elif old.get("policy") != policy:
            reason = "审核规则、模板或模型配置发生变化"
        elif touched(item):
            reason = "本项材料有新增、修改或删除"
        prior = old.get("checks", {}).get(name) if not reason else None
        item["assessment"] = Assessment(name, files, prior if isinstance(prior, dict) else {},
                                        decisions.get(name, {}), reason, assets_changed)
    return changes


def finish(items, report, base, manifest, changes, index):
    decisions = {r["item_name"]: r for r in report["check_results"]}
    rows = []
    for item in items:
        state = item["assessment"]
        if index and not index.classification_degraded and (entry := state.snapshot(decisions[state.name])):
            manifest["checks"][state.name] = entry
        if base:
            rows.append(dict(item_name=state.name, reused=state.reused,
                             source_run_no=base["run_no"] if state.reused else None,
                             reason=state.reason or "按本轮材料重新审核"))
    if base:
        reused = sum(row["reused"] for row in rows)
        report["incremental_review"] = dict(base_run_id=base["run_id"], base_run_no=base["run_no"],
            reused_count=reused, reviewed_count=len(rows) - reused, changes=changes, items=rows)
