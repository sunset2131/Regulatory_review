"""Business identities for submitted workbooks, independent of legacy SQL keys."""
from collections import defaultdict
from datetime import date, datetime

from . import validation
from .registry import CURRENT_HEADERS, TABLES
from .review_hosts import validate_hosts

RULES_VERSION = "asset-review-2026.12.1"
IDENTITIES = {
    "system_operations": ("operation_level",),
    "interface": ("interface_name", "provider", "url_or_address", "interface_purpose"),
    "middleware": ("middleware_name", "server_name"),
    "network_mapping": ("ip_network",),
    "database_source": ("server_name", "data_source_config_path"),
    "certificate": ("domain_name", "certificate_type", "deployed_component", "server_name"),
    "k8s_service": ("cluster_name", "namespace_name", "service_name"),
}
CASE_SENSITIVE = {"url_or_address", "interface_purpose", "data_source_config_path"}
NAME_FIELDS = {"database_source": "module_name", "k8s_service": "service_name"}


def _text(value):
    return "" if value is None or isinstance(value, dict) else str(value).strip()


def finding(table, number, code, field, message, first=None, severity="P0"):
    entry = dict(table_code=table, row_number=number, code=code, field=field, message=message, severity=severity)
    if first is not None:
        entry["first_row_number"] = first
    return entry


def import_headers(code, sheet_name, headers, columns):
    """Recognize aliases for diagnostics without promising that a raw import can read them."""
    if code == "os_host_account":
        return
    labels = {field: label for label, field in CURRENT_HEADERS[code]}
    number = {"system_operations": 4, "k8s_service": 2}.get(code, 1)
    title = "容器资产清单" if code == "k8s_service" else TABLES[code]["sheet"]
    if sheet_name != title:
        yield finding(code, number, "IMPORT_SHEET_NAME", columns[0][1],
                      f"资产平台按工作表名识别，请将表名改为《{title}》。")
    for value, (_, key) in zip(headers, columns):
        if key in {"category", "sequence_no"}:
            continue
        label = labels[key]
        actual = _text(value).replace("\n", " ").rstrip(" *＊")
        if actual == label or (key == "host_or_group" and actual == "主机名"):
            continue
        yield finding(code, number, "IMPORT_HEADER_ALIAS", key,
                      f"已识别为「{label}」，但源工作簿导入时可能漏读，请将列名改为「{label}」。")


def admitted_rows(code, checked, findings):
    """Deduplicate admitted rows before host expansion or image grouping. Preserve raw snapshots."""
    seen = {}
    invalid = {entry["row_number"] for entry in checked["violations"]}
    for row, data in checked["rows"]:
        number = row["row_number"]
        if number in invalid:
            continue
        if code not in {"os_host_account", "system_profile", "system_operations"}:
            signature = tuple(_text(v) for k, v in data.items() if k not in {"sequence_no", "remaining_days"})
            first = seen.setdefault(signature, number)
            if first != number:
                findings.append(finding(code, number, "DUPLICATE_ROW", validation.REVIEW_REQUIRED[code][0],
                                        f"内容与第 {first} 行相同，核验时仅计一次。", first, "P3"))
                continue
        yield number, data


def _dates(number, data):
    parsed = {}
    for field in ("issue_date", "expiry_date"):
        value = _text(data.get(field))
        if not validation.is_effective_value(value):
            continue
        try:
            parsed[field] = datetime.fromisoformat(value).date() if value[10:11] == "T" else date.fromisoformat(value)
        except ValueError:
            yield finding("certificate", number, "CERTIFICATE_DATE_INVALID", field,
                          "日期无法识别，导入时会清空，请改用 Excel 日期或 YYYY-MM-DD。", severity="P2")
    expiry = parsed.get("expiry_date")
    if expiry and parsed.get("issue_date", date.min) > expiry:
        yield finding("certificate", number, "CERTIFICATE_DATE_ORDER", "expiry_date", "到期日期早于签发日期，请核对证书。")
    elif expiry and expiry < date.today():
        yield finding("certificate", number, "CERTIFICATE_EXPIRED", "expiry_date", "证书已过期，请核对续期情况。", severity="P2")


def _container_conflicts(rows):
    repositories = defaultdict(set)
    for _, data in rows:
        if repo := _text(data.get("image_registry")):
            repositories[_text(data.get("image_name")).casefold()].add(repo.casefold())
    service, images = {}, defaultdict(dict)
    for number, data in rows:
        name = _text(data.get("image_name")).casefold()
        repo = _text(data.get("image_registry")).casefold()
        if name and not repo and len(repositories[name]) > 1:
            yield finding("k8s_service", number, "IMAGE_REPOSITORY_AMBIGUOUS", "image_registry",
                          "同名镜像对应多个仓库，请明确填写镜像仓库。")
            continue
        image = images[name, repo or next(iter(repositories[name]), "")]
        for field, raw in data.items():
            value = _text(raw)
            if not value:
                continue
            target = image if field == "image_name" or field in validation.REVIEW_IMAGE_DETAILS else service
            previous, first = target.setdefault(field, (value, number))
            if previous != value:
                yield finding("k8s_service", number, "IMAGE_CONFLICT" if target is image else "SERVICE_CONFLICT",
                              field, f"与第 {first} 行的{'镜像' if target is image else '服务'}属性冲突，请统一该字段。", first)


def validate_assets(tables):
    yield from validate_hosts(tables)
    for number, data in tables.get("system_profile", ()):
        if len(_text(data["system_name"])) > 255:
            yield finding("system_profile", number, "SYSTEM_NAME_LENGTH", "system_name", "请将系统名称缩短至 255 字符以内。")
    for code, keys in IDENTITIES.items():
        groups = defaultdict(list)
        for number, data in tables.get(code, ()):
            identity = tuple(_text(data[k]) if k in CASE_SENSITIVE else _text(data[k]).casefold() for k in keys)
            name = NAME_FIELDS.get(code, keys[0])
            if len(_text(data.get(name)) or _text(data[keys[0]])) > 512:
                yield finding(code, number, "ASSET_NAME_LENGTH", name, "请将资产名称缩短至 512 字符以内。")
            if code != "interface":
                invalid = next((k for k in keys if "|" in _text(data[k])), None)
                if invalid or len("|".join(identity)) > 768:
                    yield finding(code, number, "ASSET_IDENTITY_INVALID", invalid or keys[-1],
                                  "识别字段不能包含分隔符 |，组合标识最多 768 字符。")
            if code == "certificate":
                yield from _dates(number, data)
            group = groups[identity]
            if group and code != "k8s_service":
                first = group[0][0]
                yield finding(code, number, "IDENTITY_CONFLICT", keys[0],
                              f"与第 {first} 行的识别字段重复，请核对后合并或修正。", first)
            group.append((number, data))
        if code == "k8s_service":
            for rows in groups.values():
                if len(rows) > 1:
                    yield from _container_conflicts(rows)
