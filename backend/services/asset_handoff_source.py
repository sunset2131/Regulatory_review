"""Additional external-release checks after the protected archive reader."""
from datetime import datetime
from io import BytesIO
from zipfile import ZipFile

from openpyxl.utils import get_column_letter

from services.asset_handoff_fields import project_page
from services.asset_ledger import validation
from services.asset_ledger.registry import CURRENT_HEADERS, TABLES
from services.topology_image import _xml


_PARTS = {
    "[Content_Types].xml", "_rels/.rels", "docProps/app.xml", "docProps/core.xml",
    "xl/_rels/workbook.xml.rels", "xl/workbook.xml", "xl/theme/theme1.xml",
    "xl/styles.xml", "xl/sharedStrings.xml", "xl/worksheets/sheet1.xml",
}


def _expected_cells(kind, sheets):
    code = {"interfaces": "interface", "k8s": "k8s_service"}[kind]
    name = "容器资产清单" if kind == "k8s" else TABLES[code]["sheet"]
    if len(sheets) != 1 or sheets[0]["name"] != name:
        raise ValueError("Unexpected sheet")
    headers = sheets[0]["headers"]
    columns = validation.header_fields(code, headers, current=True)
    canonical = dict(CURRENT_HEADERS[code])
    if not columns or any(label and label not in canonical for label in headers):
        raise ValueError("Unexpected columns")
    cells = {"A1": "环境状态"} if kind == "k8s" else {}
    header_row = 2 if kind == "k8s" else 1
    for index, label in enumerate(headers, 1):
        if label:
            cells[f"{get_column_letter(index)}{header_row}"] = label
    rows, _ = project_page(kind, sheets)
    for row in rows:
        for index, (_, field) in enumerate(columns, 1):
            value = row["fields"].get(field)
            if value is not None:
                cells[f"{get_column_letter(index)}{row['row_number']}"] = value
    return name, cells


def _text(node):
    children = list(node)
    if len(children) != 1 or children[0].tag.split("}")[-1] != "t":
        raise ValueError("Non-plain text")
    return children[0].text or ""


def check_original(content, kind, sheets):
    """Only simple, single-sheet originals whose actual cells match the public projection."""
    name, expected = _expected_cells(kind, sheets)
    with ZipFile(BytesIO(content)) as book:
        if (book.comment or set(book.namelist()) - _PARTS or any(part.comment for part in book.infolist())):
            raise ValueError("Unsupported workbook parts")
        for path in ("_rels/.rels", "xl/_rels/workbook.xml.rels"):
            if any(rel.get("TargetMode") or ":" in rel.get("Target", "") for rel in _xml(book, path)):
                raise ValueError("External link")
        if "docProps/app.xml" in book.namelist():
            for node in _xml(book, "docProps/app.xml"):
                tag = node.tag.split("}")[-1]
                if tag not in ("Application", "AppVersion") or len(node):
                    raise ValueError("Unsupported application metadata")
        if "docProps/core.xml" in book.namelist():
            for node in _xml(book, "docProps/core.xml"):
                if node.tag.split("}")[-1] in ("created", "modified"):
                    datetime.fromisoformat((node.text or "").replace("Z", "+00:00"))
                elif node.text and node.text != "openpyxl":
                    raise ValueError("Private properties")
        if "xl/styles.xml" in book.namelist() and _xml(book, "xl/styles.xml").find(".//{*}numFmt") is not None:
            raise ValueError("Custom number format")
        workbook = _xml(book, "xl/workbook.xml")
        tabs = workbook.findall(".//{*}sheet")
        if (len(tabs) != 1 or tabs[0].get("name") != name or tabs[0].get("state", "visible") != "visible"
                or workbook.find(".//{*}definedName") is not None):
            raise ValueError("Unexpected workbook layout")
        shared = ([_text(si) for si in _xml(book, "xl/sharedStrings.xml")]
                  if "xl/sharedStrings.xml" in book.namelist() else [])
        used = set()
        sheet = _xml(book, "xl/worksheets/sheet1.xml")
        for node in sheet.iter():
            tag = node.tag.split("}")[-1]
            if (tag in {"f", "hyperlink", "headerFooter", "extLst", "dataValidations", "conditionalFormatting"}
                    or node.get("hidden", "0") not in ("0", "false")
                    or tag not in ("t", "v") and (node.text or "").strip()):
                raise ValueError("Non-public content")
            if tag != "c" or not len(node):
                continue
            target = expected.pop(node.get("r"), None)
            if target is None or len(node) != 1:
                raise ValueError("Unreviewed cell")
            value = node[0].text
            field_type = node.get("t", "n")
            if field_type == "inlineStr":
                value = _text(node[0])
            elif field_type == "s":
                index = int(value or "")
                if not 0 <= index < len(shared):
                    raise ValueError("Invalid text index")
                used.add(index)
                value = shared[index]
            elif field_type not in ("n", "b"):
                raise ValueError("Unexpected cell type")
            if value != str(target):
                raise ValueError("Cell mismatch")
        if expected or len(used) != len(shared):
            raise ValueError("Incomplete or unused content")
