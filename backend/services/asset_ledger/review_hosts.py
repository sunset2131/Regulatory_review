"""Host and planning checks for one review domain, using only submitted rows.

Keep the expression grammar and assignment rules in sync with asset imports
(apps/imports/planning.py, workbook mode, baseline 063a81d). No ledger lookups.
"""

from __future__ import annotations

import re
from collections import defaultdict, deque
from dataclasses import dataclass
from ipaddress import ip_address

from . import validation

SOURCE_SHEETS = {
    "物理主机清单": "physical_host",
    "云主机清单": "cloud_host",
    "数据库及特殊服务器": "database_server",
}
INVENTORIES = {"physical_host", "cloud_host"}
PLAN_KEYS = {"filesystem_plan": "mount_path", "user_plan": "account_name"}
PLANNING_IP_FIELDS = ("business_ipv4", "storage_network_ip", "mapped_ip")
IP_FIELDS = (*PLANNING_IP_FIELDS, "vip", "bearer_network_ip", "management_ip", "external_storage_ip")
HOST_NAME_FIELD = "host_or_group"
IP_FIELD = "ip_address"
MULTI_HOST_SEPARATOR = re.compile(r"[,，、;；\n\r]+")
MAX_MEMBERS_PER_ROW = 256
MAX_MEMBERS_PER_WORKBOOK = 10000
MAX_IDENTITY_LENGTH = 768
TRAILING_NUMBER = re.compile(r"(?<![0-9])[0-9]+\Z")
RANGE_DASH = re.compile(r"[-－–—−]")
RANGE_TILDE = re.compile(r"[~～]")
LIST_SLASH = re.compile(r"[/／]")
IP_RANGE = re.compile(r"[~～－–—−-]")


class PlanningError(ValueError):
    def __init__(self, code, message, field=HOST_NAME_FIELD):
        super().__init__(message)
        self.code = code
        self.field = field


@dataclass(frozen=True)
class HostExpression:
    prefix: str
    suffixes: tuple[str, ...]

    def __len__(self):
        return len(self.suffixes)


def trailing_number(token):
    match = TRAILING_NUMBER.search(token)
    return (token[:match.start()], match[0]) if match else (token, "")


def normalize_host(value):
    return str(value or "").strip().casefold()


def split_host_references(value):
    return [part.strip() for part in MULTI_HOST_SEPARATOR.split(str(value or "")) if part.strip()]


def normalize_planning_ip(value):
    raw = str(value or "").strip()
    if "\n" in raw or "\r" in raw:
        return ""
    try:
        return str(ip_address(".".join(part.strip() for part in raw.split("."))))
    except ValueError:
        return ""


def range_endpoints(segment):
    parts = RANGE_TILDE.split(segment.strip())
    if len(parts) > 1:
        if len(parts) != 2:
            raise PlanningError("invalid_planning_expression", "一个范围只能使用一个范围符号。")
        return tuple(part.strip() for part in parts)

    abbreviated = None
    # A hyphen inside either complete name belongs to that name. Prefer a
    # separator that divides two complete names with the same prefix.
    for separator in reversed(list(RANGE_DASH.finditer(segment))):
        left = segment[:separator.start()].strip()
        right = segment[separator.end():].strip()
        left_prefix, start = trailing_number(left)
        right_prefix, end = trailing_number(right)
        if not start or not end:
            continue
        if normalize_host(left_prefix) == normalize_host(right_prefix):
            return left, right
        if not right_prefix and abbreviated is None:
            abbreviated = left, right
    return abbreviated or (segment.strip(),)


def parse_expression(expression):
    """Parse one same-prefix term. List separators start an independent term."""
    segments = LIST_SLASH.split(expression, maxsplit=MAX_MEMBERS_PER_ROW)
    if len(segments) > MAX_MEMBERS_PER_ROW:
        raise PlanningError("planning_row_limit", f"一行最多展开 {MAX_MEMBERS_PER_ROW} 台主机。")
    if any(len(segment) > 2 * MAX_IDENTITY_LENGTH + 3 for segment in segments):
        raise PlanningError("invalid_planning_expression", "主机名或范围端点过长。")
    endpoints = [[trailing_number(token) for token in range_endpoints(segment)] for segment in segments]
    prefix, first = endpoints[0][0]
    if len(endpoints) == len(endpoints[0]) == 1 and (prefix or not first):
        return None

    # Inspect the entire slash list before expanding. A leading zero signals
    # fixed-width names; otherwise 9~11 and 11/9 must both keep "9" unpadded.
    width = 0
    for term in endpoints:
        for endpoint_prefix, digits in term:
            if not digits or len(digits) > MAX_IDENTITY_LENGTH:
                raise PlanningError("invalid_planning_expression", f"请填写带数字尾号的主机名或编号，尾号不能超过 {MAX_IDENTITY_LENGTH} 位。")
            if endpoint_prefix and normalize_host(endpoint_prefix) != normalize_host(prefix):
                raise PlanningError("invalid_planning_expression", "同一范围或斜杠列表内的主机名前缀要相同。")
            if len(digits) > 1 and digits.startswith("0"):
                width = len(digits)
    if width and any(len(digits) != width for term in endpoints for _, digits in term):
        raise PlanningError("invalid_planning_expression", "编号带前导零时，位数要一致。请按清单填写，例如 node01~12 或 node1~12。")

    suffixes = []
    seen = set()
    for term in endpoints:
        start, end = int(term[0][1]), int(term[-1][1])
        if start > end:
            raise PlanningError("planning_range_descending", "范围起始编号必须小于结束编号。")
        if len(term) == 2 and start == end:
            raise PlanningError("planning_duplicate_member", "范围起止编号重复。只有一台主机时请填写单个主机名。")
        if len(suffixes) + end - start + 1 > MAX_MEMBERS_PER_ROW:
            raise PlanningError("planning_row_limit", f"一行最多展开 {MAX_MEMBERS_PER_ROW} 台主机。")
        for number in range(start, end + 1):
            if number in seen:
                raise PlanningError("planning_duplicate_member", "范围或离散列表中包含重复编号。")
            seen.add(number)
            suffixes.append(str(number).zfill(width))
    return HostExpression(prefix, tuple(suffixes))


def parse_members(expression, inventory=None) -> list[str] | HostExpression | None:
    """Return full normalized names or a single bare-number expression."""
    terms = split_host_references(expression)
    if not terms:
        return None
    if len(terms) > MAX_MEMBERS_PER_ROW:
        raise PlanningError("planning_row_limit", f"一行最多展开 {MAX_MEMBERS_PER_ROW} 台主机。")
    names = []
    for term in terms:
        key = normalize_host(term)
        registered = inventory.planning_names.get(key) if inventory and len(terms) > 1 else None
        try:
            parsed = parse_expression(term)
        except PlanningError:
            if not registered:
                raise
            parsed = None
        if not parsed:
            if len(terms) == 1:
                return None
            names.append(key)
        elif not parsed.prefix:
            if len(terms) != 1:
                raise PlanningError("invalid_planning_expression", "多个分组请分别填完整主机名前缀。裸编号请单独一行填写。")
            return parsed
        else:
            derived = [normalize_host(parsed.prefix + suffix) for suffix in parsed.suffixes]
            if registered:
                if all(name in inventory.planning_names for name in derived):
                    raise literal_ambiguity()
                names.append(key)
            else:
                names.extend(derived)
        if len(names) > MAX_MEMBERS_PER_ROW:
            raise PlanningError("planning_row_limit", f"一行最多展开 {MAX_MEMBERS_PER_ROW} 台主机。")
    if len(set(names)) != len(names):
        raise PlanningError("planning_duplicate_member", "主机枚举或范围中有重复成员，请检查重叠的主机名。")
    return names


def address_range(token) -> list[str]:
    single = normalize_planning_ip(token)
    if single:
        return [single]
    ends = IP_RANGE.split(token, maxsplit=2)
    if len(ends) != 2:
        raise PlanningError("invalid_planning_ip", "请填写有效 IP，多个地址用换行、逗号、顿号或分号分隔。", IP_FIELD)
    start = normalize_planning_ip(ends[0])
    prefix, _, first = start.rpartition(".")
    right = ends[1].strip()
    end = normalize_planning_ip(f"{prefix}.{right}" if re.fullmatch(r"[0-9]{1,3}", right) else right)
    if not start or not end or ":" in start or ":" in end or prefix != end.rpartition(".")[0]:
        raise PlanningError("invalid_planning_ip", "IPv4 范围的前三段必须相同，例如 10.0.0.41~46。", IP_FIELD)
    last = int(end.rpartition(".")[2])
    if int(first) >= last:
        raise PlanningError("invalid_planning_ip", "IP 范围的起始地址必须小于结束地址。", IP_FIELD)
    return [f"{prefix}.{index}" for index in range(int(first), last + 1)]


def parse_addresses(value, member_count):
    addresses = []
    for token in split_host_references(value):
        addresses.extend(address_range(token))
        if len(addresses) > MAX_MEMBERS_PER_ROW:
            raise PlanningError("planning_row_limit", f"一行最多展开 {MAX_MEMBERS_PER_ROW} 个地址。", IP_FIELD)
    if not addresses:
        raise PlanningError("invalid_planning_ip", "请填写有效 IP。", IP_FIELD)
    if len(set(addresses)) != len(addresses):
        raise PlanningError("planning_duplicate_ip", "同一规划行包含重复 IP，请为每台主机提供一个不同的地址。", IP_FIELD)
    if len(addresses) != member_count:
        raise PlanningError("planning_ip_count", f"展开了 {member_count} 台主机，但该行有 {len(addresses)} 个 IP。请为每台主机提供一个地址。", IP_FIELD)
    return addresses


def unique_assignment(options, size):
    """Find a perfect matching, then check for an alternating cycle."""
    owners = [-1] * size

    def augment(host, seen):
        for address in options[host]:
            if address in seen:
                continue
            seen.add(address)
            if owners[address] < 0 or augment(owners[address], seen):
                owners[address] = host
                return True
        return False

    for host in range(size):
        if not augment(host, set()):
            return None, False

    alternatives = [[] for _ in options]
    incoming = [0] * size
    for host, addresses in enumerate(options):
        for address in addresses:
            owner = owners[address]
            if owner != host:
                alternatives[host].append(owner)
                incoming[owner] += 1
    ready = deque(host for host, degree in enumerate(incoming) if degree == 0)
    visited = 0
    while ready:
        host = ready.popleft()
        visited += 1
        for owner in alternatives[host]:
            incoming[owner] -= 1
            if incoming[owner] == 0:
                ready.append(owner)
    if visited != size:
        return None, True

    assignment = [None] * size
    for address, host in enumerate(owners):
        assignment[host] = address
    return assignment, False


def literal_ambiguity():
    return PlanningError("planning_literal_ambiguous", "清单同时存在同名单机和完整展开组，请逐台填写。")


def _finding(sheet, number, code, field, message, severity="P0", first=None):
    result = {
        "table_code": sheet, "row_number": number, "code": code.upper(),
        "field": field, "message": message, "severity": severity,
    }
    if first is not None:
        result["first_row_number"] = first
    return result


def _value(record, key):
    value = record.get(key)
    return str(value).strip() if validation.is_effective_value(value) else ""


def _check_name(sheet, number, field, value, findings):
    if len(value) > 512 or len(value.casefold()) > MAX_IDENTITY_LENGTH:
        findings.append(_finding(sheet, number, "host_name_too_long", field,
                                 "主机名称过长，请缩短至 512 字符以内。"))
    if "|" in value:
        findings.append(_finding(sheet, number, "invalid_host_name", field,
                                 "主机名含分隔符 |，请删除分隔符并核对关联表。"))


def _check_ip_cell(value):
    if isinstance(value, dict):
        raise PlanningError("planning_ip_formula_uncached", "IP 公式没有有效计算结果，请粘贴实际地址。", IP_FIELD)
    if not isinstance(value, str):
        raise PlanningError("planning_cell_not_text", "请将地址列设为文本并重新输入 IP。", IP_FIELD)


@dataclass
class Host:
    sheet: str
    row: int
    business_ip: str
    planning_ips: set[str]


class Inventory:
    def __init__(self):
        self.by_name = defaultdict(list)
        self.by_ip = defaultdict(list)
        self.by_sheet = defaultdict(list)
        self.by_sheet_ip = defaultdict(list)
        self.planning_names = defaultdict(list)
        self.addresses = defaultdict(set)
        self.names_by_address = defaultdict(set)

    def index(self, tables, findings):
        for sheet in SOURCE_SHEETS.values():
            field = "server_name" if sheet == "database_server" else "host_name"
            for number, data in tables.get(sheet, ()):
                value = _value(data, field)
                if not value:
                    continue
                _check_name(sheet, number, field, value, findings)
                name = normalize_host(value)
                previous = (self.planning_names.get(name) if sheet in INVENTORIES
                            else self.by_sheet.get((sheet, name)))
                if previous:
                    first = previous[0]
                    source = next(title for title, key in SOURCE_SHEETS.items() if key == first.sheet)
                    findings.append(_finding(
                        sheet, number, "duplicate_host_name", field,
                        f"主机名与《{source}》第 {first.row} 行重复，请合并记录或修正主机名。", first=first.row,
                    ))
                host = Host(sheet, number, normalize_planning_ip(data.get("business_ipv4")), set())
                self.by_name[name].append(host)
                self.by_sheet[sheet, name].append(host)
                if sheet in INVENTORIES:
                    self.planning_names[name].append(host)
                seen = set()
                for key in IP_FIELDS:
                    for token in split_host_references(data.get(key)):
                        if not (ip := normalize_planning_ip(token)):
                            continue
                        if sheet in INVENTORIES and key in PLANNING_IP_FIELDS:
                            host.planning_ips.add(ip)
                            self.addresses[name].add(ip)
                            self.names_by_address[ip].add(name)
                        raw = ip
                        if raw in seen:
                            continue
                        seen.add(raw)
                        if self.by_ip[raw]:
                            findings.append(_finding(
                                sheet, number, "shared_host_ip", key,
                                "多台主机共用地址，请核对共享用途，引用时优先填写唯一主机名。", "P2",
                                self.by_ip[raw][0].row,
                            ))
                        self.by_ip[raw].append(host)
                        self.by_sheet_ip[sheet, raw].append(host)

    def lookup(self, member, source=None, planning=False):
        key = normalize_host(member)
        address = normalize_planning_ip(key)
        names = self.by_name.get(key) or self.by_ip.get(address, ())
        if source:
            matches = self.by_sheet.get((source, key)) or self.by_sheet_ip.get((source, address), ())
            if not matches and names:
                raise PlanningError("source_mismatch", "主机存在于其他清单，请核对所在清单。", "inventory_name")
        elif planning:
            matches = [host for host in names if host.sheet in INVENTORIES] or names
        else:
            matches = names
        if not matches:
            raise PlanningError("unknown_host", "引用的主机未登记，请核对本域清单中的主机名或 IP。")
        if len(matches) > 1:
            raise PlanningError("ambiguous_host", "引用匹配到多台主机，请改用唯一主机名并消除重名。")
        if not source and matches[0].sheet not in INVENTORIES:
            raise PlanningError("source_mismatch", "引用仅匹配数据库及特殊服务器，请改用本域物理或云主机。")
        return matches[0]

    def matching_prefixes(self, suffixes, addresses):
        suffix_set = set(suffixes)
        by_prefix = defaultdict(set)
        for address in addresses:
            for name in self.names_by_address.get(address, ()):
                prefix, suffix = trailing_number(name)
                if suffix in suffix_set:
                    by_prefix[prefix].add(suffix)
        return (prefix for prefix, found in by_prefix.items() if found == suffix_set)

    def assign(self, names, addresses):
        options = [[index for index, ip in enumerate(addresses) if ip in self.addresses[name]] for name in names]
        assignment, ambiguous = unique_assignment(options, len(addresses))
        if (assignment is not None or ambiguous) and any(len(self.planning_names[name]) != 1 for name in names):
            raise PlanningError("ambiguous_host", "展开的主机名匹配到多条记录，请消除物理或云主机重名。")
        if ambiguous:
            raise PlanningError("planning_ip_ambiguous", "所填 IP 有多种主机配对结果，请使用独有地址或逐台填写。", IP_FIELD)
        return assignment is not None

    def expand(self, expression, address, remaining):
        """Return (expanded names, ignored IP), or None for a single literal host or IP."""
        literal = self.planning_names.get(normalize_host(expression))
        if literal and len(literal) > 1:
            raise PlanningError("ambiguous_host", "该主机名匹配多条记录，请先消除重名。")
        try:
            parsed = parse_members(expression, self)
        except PlanningError:
            if literal:
                return None
            raise
        if parsed is None:
            return None
        if not literal and len(parsed) > remaining:
            raise PlanningError("planning_workbook_limit", "整份工作簿最多展开 10000 条规划记录，请拆分工作簿。")
        if isinstance(parsed, list):
            registered = all(name in self.planning_names for name in parsed)
            if literal:
                if registered:
                    raise literal_ambiguity()
                return None
            if not registered:
                raise PlanningError("unknown_host", "展开后有未登记主机，请核对本域物理或云主机清单。")
            if any(len(self.planning_names[name]) != 1 for name in parsed):
                raise PlanningError("ambiguous_host", "展开后存在同名主机，请核对本域物理或云主机清单。")
            # A named group always uses inventory IPv4, even with a supplied IP cell.
            ips = [self.planning_names[name][0].business_ip for name in parsed]
            if any(not ip or ":" in ip for ip in ips):
                raise PlanningError("missing_ip", "展开主机缺少有效业务网 IPv4，请先补齐主机清单。", IP_FIELD)
            if len(set(ips)) != len(ips):
                raise PlanningError("planning_duplicate_ip", "展开主机的业务网 IP 重复，请核对主机清单。", IP_FIELD)
            return parsed, address != ""

        _check_ip_cell(address)
        if not address:
            raise PlanningError("planning_bare_ip_required", "裸编号需填写各主机 IP 或补全主机名前缀。", IP_FIELD)
        try:
            addresses = parse_addresses(address, len(parsed))
        except PlanningError:
            if literal:
                return None
            raise
        selected = None
        for prefix in self.matching_prefixes(parsed.suffixes, addresses):
            names = [prefix + suffix for suffix in parsed.suffixes]
            if literal and names == [normalize_host(expression)]:
                continue
            if not self.assign(names, addresses):
                continue
            if literal:
                raise literal_ambiguity()
            if selected is not None:
                raise PlanningError("planning_prefix_ambiguous", "IP 可匹配多组主机，请填写完整主机名。", IP_FIELD)
            selected = names
        if literal:
            return None
        if selected is None:
            raise PlanningError("planning_ip_mismatch", "无法为编号配对 IP，请核对本域业务网、存储网或映射 IP。", IP_FIELD)
        return selected, False


def _check_references(tables, inventory, findings):
    overview_seen = {}
    for sheet, field in (("asset_overview", "host_name"), ("middleware", "server_name"), ("database_source", "server_name")):
        for number, data in tables.get(sheet, ()):
            value = _value(data, field)
            if not value:
                continue
            source = None
            if sheet == "asset_overview":
                _check_name(sheet, number, field, value, findings)
                first = overview_seen.setdefault(normalize_host(value), number)
                if first != number:
                    findings.append(_finding(sheet, number, "duplicate_overview_host", field,
                                             f"总览主机名与第 {first} 行重复，请合并为一行。", first=first))
                label = _value(data, "inventory_name")
                if not label:
                    continue
                source = SOURCE_SHEETS.get(label)
                if not source:
                    findings.append(_finding(sheet, number, "invalid_source", "inventory_name",
                                             "所在清单无效，请填写物理主机清单、云主机清单或数据库及特殊服务器。"))
                    continue
                if source not in tables and set(SOURCE_SHEETS.values()).isdisjoint(tables):
                    continue
            elif INVENTORIES.isdisjoint(tables):
                continue
            try:
                members = split_host_references(value)
                if not members:
                    raise PlanningError("unknown_host", "请在分隔符之间填写实际主机名或 IP。")
                for member in members:
                    inventory.lookup(member, source)
            except PlanningError as exc:
                column = "inventory_name" if exc.field == "inventory_name" else field
                findings.append(_finding(sheet, number, exc.code, column, str(exc)))


def _planning_names(inventory, expression, address, remaining):
    expanded = inventory.expand(expression, address, remaining)
    if expanded:
        names, ignored_ip = expanded
        return names, True, ignored_ip
    _check_ip_cell(address)
    host = inventory.lookup(expression, planning=True)
    if not address:
        if not host.business_ip:
            raise PlanningError("missing_ip", "主机未登记有效业务网 IP，请补齐清单或填写存储网、映射 IP。", IP_FIELD)
    elif normalize_planning_ip(address) not in host.planning_ips:
        raise PlanningError("ip_mismatch", "地址与主机不匹配，请填写该主机的业务网、存储网或映射 IP。", IP_FIELD)
    return [normalize_host(expression)], False, False


def _check_plans(tables, inventory, findings):
    remaining = MAX_MEMBERS_PER_WORKBOOK
    for sheet, field in PLAN_KEYS.items():
        seen = {}
        for number, data in tables.get(sheet, ()):
            expression = _value(data, HOST_NAME_FIELD)
            secondary = _value(data, field)
            if not expression or not secondary:
                continue
            address = data.get(IP_FIELD)
            if address is None or isinstance(address, str):
                address = (address or "").strip()
            try:
                if not isinstance(data[HOST_NAME_FIELD], str):
                    raise PlanningError("planning_cell_not_text", "主机编号须保留前导零，请将该列设为文本并重新输入。")
                if "|" in secondary or len(secondary) > 512:
                    raise PlanningError("invalid_planning_identity", "请删除分隔符 | 并将名称缩短至 512 字符以内。", field)
                if INVENTORIES.isdisjoint(tables):
                    _check_ip_cell(address)
                    names, expanded, ignored_ip = [normalize_host(expression)], False, False
                else:
                    names, expanded, ignored_ip = _planning_names(inventory, expression, address, remaining)
                if any("|" in name or len(name) + 1 + len(secondary.casefold()) > MAX_IDENTITY_LENGTH for name in names):
                    raise PlanningError("invalid_planning_identity", "请删除分隔符 |，主机与账号或挂载点组合最多 768 字符。")
            except PlanningError as exc:
                findings.append(_finding(sheet, number, exc.code, exc.field, str(exc)))
                continue
            if expanded:
                remaining -= len(names)
                if ignored_ip:
                    findings.append(_finding(sheet, number, "planning_ip_ignored", IP_FIELD,
                                             "已按完整主机组逐台读取业务网 IPv4，本行填写的 IP 将被忽略。", "P3"))
            first_conflict = None
            for name in names:
                first = seen.setdefault((name, secondary.casefold()), number)
                if first != number and first_conflict is None:
                    first_conflict = first
            if first_conflict is not None:
                findings.append(_finding(sheet, number, "duplicate_planning_identity", HOST_NAME_FIELD,
                                         f"与第 {first_conflict} 行存在相同主机和账号或挂载点，请合并重复规划。", first=first_conflict))


def validate_hosts(tables: dict[str, list[tuple[int, dict]]]) -> list[dict]:
    """Check one domain; missing keys mean the source sheet was unavailable."""
    findings = []
    inventory = Inventory()
    inventory.index(tables, findings)
    _check_references(tables, inventory, findings)
    _check_plans(tables, inventory, findings)
    return findings
