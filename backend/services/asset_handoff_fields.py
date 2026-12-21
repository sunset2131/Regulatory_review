"""Outbound data contract. New workbook columns are private until explicitly approved."""
import math
import re
import unicodedata
from io import BytesIO
from urllib.parse import unquote

from openpyxl import Workbook

from services.asset_common import scrub
from services.asset_ledger import validation
from services.asset_ledger.registry import CURRENT_HEADERS, NEW_OS_TABLES, TABLES, WORKBOOK_TABLES


_HOST = ("host_name host_type os_kernel_version handover_status cpu_cores memory_gb internal_disk_gb "
         "vip business_ipv4 mapped_ip bearer_network_ip storage_network_ip login_port resource_pool "
         "pod_name management_ip dmz_host_status centralized_4a_status external_storage_type external_storage_ip")
_FIELDS = {
    "system_profile": "system_name business_domain system_level usage_status environment architecture database_version",
    "system_operations": "operation_level handover_status",
    "asset_overview": "sequence_no host_name inventory_name device partition_name",
    "physical_host": _HOST + " physical_machine nic_count hba_count os_type_version hardware_vendor",
    "cloud_host": _HOST,
    "database_server": "server_name host_type vip business_ipv4 bearer_network_ip service_port instance_name charset version_text",
    "filesystem_plan": "host_or_group ip_address mount_path is_mirrored is_shared capacity_gb volume_group logical_volume_name",
    "middleware": "middleware_name version_text listen_port jdk_version middleware_path server_name",
    "network_mapping": "ip_network mdcn_mapping_address vip",
    "database_source": "module_name server_name data_source_config_path",
    "certificate": "sequence_no domain_name certificate_type deployed_component server_name issuer issue_date expiry_date",
    "interface": "sequence_no interface_name interface_type interface_purpose provider consumer url_or_address request_method",
    "k8s_service": ("category cluster_name namespace_name service_name enabled_status mapped_port memory_limit_g "
                    "memory_request_g cpu_limit_m cpu_request_m purpose business_domain image_name image_registry "
                    "deployment_method replica_count image_version online_at"),
}
PUBLIC = {code: frozenset(names.split()) for code, names in _FIELDS.items()}
_PRIVATE = re.compile(
    r"密码|口令|私钥|密钥|令牌|凭证|账号|帐号|联系人|负责人|(?:password|passwd|secret|token|api[_ -]?key|"
    r"authorization|bearer|private[ _-]?key)|(?:user(?:name)?|pwd|account|cookie|key)\s*[:：=]|"
    r"[@?#\x00-\x1f]|(?<!\d)(?:\+?86[ -]?)?1[3-9]\d{9}(?!\d)|(?<!\d)0\d{2,3}[ -]?\d{7,8}(?!\d)|"
    r"^\s*[=+\-]|\.pem\b|\.key\b|-----BEGIN|(?:^|\s)(?:curl|wget|ssh|sudo|bash|powershell|cmd)\s", re.I,
)


def safe_value(value):
    if not isinstance(value, (str, int, float)) or isinstance(value, float) and not math.isfinite(value):
        return None
    text = str(value)
    if len(text) > 1024:
        return None
    normalized = unicodedata.normalize("NFKC", unquote(text))
    if _PRIVATE.search(normalized) or scrub(normalized) != normalized:
        return None
    return value


def table_codes(kind):
    return NEW_OS_TABLES if kind == "devices" else WORKBOOK_TABLES[kind]


def excluded_fields(kind):
    return {code: [key for _, key in CURRENT_HEADERS[code] if key not in PUBLIC.get(code, ())]
            for code in table_codes(kind)}


def _tables(kind, sheets):
    for code in table_codes(kind):
        if code not in PUBLIC:
            continue
        sheet = validation.find_sheet(sheets, code)
        if not sheet:
            continue
        headers, rows = validation.table_section(sheet, code)
        columns = validation.header_fields(code, headers, current=True)
        yield code, _records(code, columns, rows) if columns else ()


def _records(code, columns, rows):
    for row in rows:
        values = row["values"]
        record = validation.map_row(columns, values)
        if not validation.is_ignorable_row(code, values, record, current=True):
            yield row["row_number"], record


def _public_row(code, number, record):
    fields = {key: safe_value(value) for key, value in record.items() if key in PUBLIC[code]}
    withheld = [key for key, value in fields.items() if value is None and record[key] is not None]
    return {"table_code": code, "row_number": number, "fields": fields, "withheld": withheld}


def project_page(kind, sheets, offset=0, limit=None):
    items, total = [], 0
    for code, records in _tables(kind, sheets):
        for number, record in records:
            if total >= offset and (limit is None or len(items) < limit):
                items.append(_public_row(code, number, record))
            total += 1
    return items, total


def snapshot_copy(kind, sheets):
    """Rebuild from public scalars only. Never copy workbook parts, formulas or original metadata."""
    book = Workbook(write_only=True)
    position = 0
    for code, records in _tables(kind, sheets):
        name = "容器资产清单" if code == "k8s_service" else TABLES[code]["sheet"]
        if code == "system_operations":
            sheet = book["系统信息"]
            while position < 3:
                sheet.append([])
                position += 1
        else:
            sheet = book.create_sheet(name)
            position = 0
        if code == "k8s_service":
            sheet.append(["环境状态"])
            position += 1
        columns = CURRENT_HEADERS[code]
        sheet.append([label for label, _ in columns])
        position += 1
        for number, record in records:
            while position + 1 < number:
                sheet.append([])
                position += 1
            fields = _public_row(code, number, record)["fields"]
            sheet.append([fields.get(key) for _, key in columns])
            position += 1
    stream = BytesIO()
    book.save(stream)
    return stream.getvalue()
