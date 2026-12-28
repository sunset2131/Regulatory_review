"""Run the deterministic inventory check before the concurrent document reviews."""
import re
from dataclasses import dataclass, field

from services.asset_ledger.review_hosts import Inventory, normalize_host, normalize_planning_ip
from services.asset_ledger.review_assets import RULES_VERSION
from .ai_decision import SCORE_LIMITS, _finalize_decision
from .workbook_review import review_current_workbooks, workbook_kinds

ASSET_ITEMS = {"资产配置管理", "交维设备清单"}
IP_FIELDS = {"IP地址", "备份主机IP", "主机IP", "账号关联主机", "主机接入"}
NAME_FIELDS = {"备份主机名", "主机名", "服务器名称", "账号关联主机"}
ADDRESS = re.compile(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])")
HOST = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]*")


@dataclass
class HostEvidence:
    inventory: Inventory = field(default_factory=Inventory)
    inherited: bool = False

    def check(self, key, value):
        """Use explicit evidence only. Do not fill missing fields or expose values."""
        if key not in IP_FIELDS | NAME_FIELDS or not isinstance(value, str):
            return None
        addresses = {normalize_planning_ip(v) for v in ADDRESS.findall(value)} - {""} if key in IP_FIELDS else set()
        names = set()
        if key in NAME_FIELDS:
            names = {normalize_host(v) for v in re.split(r"[\s,，;；、]+", value)
                     if HOST.fullmatch(v) and not normalize_planning_ip(v)}
        return self.count_matches(addresses, names)

    def count_matches(self, addresses, names=()):
        matches = [self.inventory.by_ip.get(ip, ()) for ip in addresses]
        matches += [self.inventory.by_name.get(name, ()) for name in names]
        if not matches:
            return None
        return len(matches), sum(not group for group in matches), sum(len(group) > 1 for group in matches)


def prepare_assets(items, family, workbooks, domains, inherited=None):
    asset = next((item for item in items if item["rule"]["name"] in ASSET_ITEMS), None)
    if asset is None:
        evidence = inherited
    elif not asset["dir"].get("path"):
        return
    else:
        kinds = workbook_kinds(family, asset["rule"]["name"])
        tables = {}
        result = review_current_workbooks(kinds, workbooks, domains, verified_tables=tables)
        asset["asset_result"] = result
        if not tables:
            return
        evidence = HostEvidence()
        evidence.inventory.index(tables, [])
    if evidence:
        for item in items:
            if item is not asset:
                item["host_evidence"] = evidence


def asset_decision(result):
    """No model call or model discretion for the asset score."""
    decision = _finalize_decision({}, [], [], [], [], SCORE_LIMITS.copy(), [], [],
                                  "已按程序规则核验资产清单。", [], result)
    decision.update(workbook_validation=result, scored_by="program")
    decision["suggestions"] = [entry["message"] for entry in result["violations"] + result["advisories"]
                               if entry["severity"] != "P3"]
    if decision["pass"] and result["risk_total"]:
        decision.update(review_status="warning", score_level="warning")
    return decision


def cross_check(decision, evidence, accounts=()):
    if evidence is None:
        if accounts:
            decision['host_check_skipped'] = True
            return
        for key, entry in (decision.get("fields") or {}).items():
            if key in IP_FIELDS | NAME_FIELDS and isinstance(entry, dict) and entry.get("found") and entry.get("source") and entry.get("evidence"):
                decision["host_check_skipped"] = True
                break
        return
    checks, values = {}, {}
    for key, entry in (decision.get("fields") or {}).items():
        if isinstance(entry, dict) and entry.get("found") and entry.get("source") and entry.get("evidence"):
            if counts := evidence.check(key, entry.get("value")):
                checks[key] = counts
                values[key] = entry["value"].strip()
    if "备份主机名" in values and "备份主机IP" in values:
        by_name = evidence.inventory.by_name.get(normalize_host(values["备份主机名"]), ())
        by_ip = evidence.inventory.by_ip.get(normalize_planning_ip(values["备份主机IP"]), ())
        if len(by_name) == len(by_ip) == 1 and by_name[0] != by_ip[0]:
            checks["备份主机名与 IP 的对应关系"] = (1, 1, 0)
    if accounts:
        counts = evidence.count_matches({normalize_planning_ip(ip) for ip in accounts} - {""})
        if counts:
            checks["账号关联主机"] = counts
    if not checks:
        return
    source = "沿用的同域资产快照" if evidence.inherited else "本轮同域资产清单"
    for key, (total, unknown, ambiguous) in checks.items():
        detail = f"对照{source}核验「{key}」共 {total} 项，唯一匹配 {total - unknown - ambiguous} 项"
        if unknown or ambiguous:
            detail += f"，未匹配 {unknown} 项，多义 {ambiguous} 项，请核对主机名称及地址（不扣分）"
            if decision.get("pass"):
                decision.update(review_status="warning", score_level="warning")
        decision.setdefault("suggestions", []).append(detail + "。")
    decision["asset_cross_check"] = {"rules_version": RULES_VERSION, "inherited": evidence.inherited,
                                     "fields": {k: dict(total=n, unknown=u, ambiguous=a) for k, (n, u, a) in checks.items()}}
