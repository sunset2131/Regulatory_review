"""Align display columns without changing the saved workbook snapshots."""
from collections import defaultdict

from services.asset_ledger import validation
from services.asset_ledger.registry import CURRENT_HEADERS, NEW_OS_TABLES, WORKBOOK_TABLES


def _column_mapping(kind, sheet, version):
    candidates = NEW_OS_TABLES if kind == "devices" else WORKBOOK_TABLES[kind]
    code = next((code for code in candidates if code not in {"system_profile", "system_operations"}
                 and validation.find_sheet((sheet,), code)), None)
    if code is None:
        return None

    headers = sheet.get("headers") or []
    fields = validation.header_fields(code, headers, current=True)
    legacy = fields is None
    if legacy and version in (None, "legacy"):
        fields = validation.header_fields(code, headers, strict=False)
    if not fields or len(fields) != len(headers):
        return None
    positions = {field: index for index, (_, field) in enumerate(fields)}
    if None in positions or len(positions) != len(fields) or not any(field in positions for _, field in CURRENT_HEADERS[code]):
        return None
    return code, positions, legacy


def is_sample_row(row, *, include_template_formula=True):
    values = row.get("values") or ()
    if row.get("is_sample") is True:
        return True
    if include_template_formula:
        return validation.is_example_row(
            value.get("formula") if isinstance(value, dict) else value for value in values
        )
    # Keep the legacy projection marker unchanged unless the viewer opted into filtering.
    return validation.is_example_row(values) or any(
        isinstance(value, dict) and "【示例】" in str(value.get("formula") or "") for value in values
    )


def _apply_column_order(sheet, columns, positions, *, include_source=False, exclude_samples=False):
    sheet["headers"] = [label for label, _ in columns]
    sheet["headers_projected"] = True
    order = [positions.get(field) for _, field in columns]
    if include_source:
        # Used only by the internal paged viewer, never by exports or the integration API.
        sheet["_source_order"] = order
    for row in sheet.get("rows", []):
        values = row.get("values") or []
        # A sample marker can be in a column that the current template omits.
        if is_sample_row(row, include_template_formula=exclude_samples):
            row["is_sample"] = True
        row["values"] = [values[index] if index is not None and index < len(values) else None for index in order]


def apply_current_header_view(sources, sheet_name=None, *, include_source=False, exclude_samples=False):
    """Convert each compatible group before the existing cross-domain merge."""
    groups = defaultdict(list)
    for kind, version, sheets in sources:
        for sheet in sheets:
            name = sheet.get("name")
            if sheet_name is None or name == sheet_name:
                groups[kind, name].append((sheet, _column_mapping(kind, sheet, version)))

    for group in groups.values():
        if any(mapping is None for _, mapping in group):
            continue
        codes = {mapping[0] for _, mapping in group}
        if len(codes) != 1 or not any(mapping[2] for _, mapping in group):
            continue
        code, = codes
        for sheet, (_, positions, _) in group:
            _apply_column_order(sheet, CURRENT_HEADERS[code], positions, include_source=include_source,
                                exclude_samples=exclude_samples)
