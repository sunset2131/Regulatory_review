"""Real XLSX fixtures for the current review path, with no external material or database."""
from datetime import date
from io import BytesIO
from unittest import TestCase
from zipfile import ZipFile

from openpyxl import Workbook
from openpyxl.drawing.image import Image as WorkbookImage
from PIL import Image

from services.asset_ledger.registry import CURRENT_HEADERS, TABLES
from services.material_workbooks import NEW_FILENAMES
from services.workbook_extraction_service import (
    TEMPLATES, WorkbookExtractionError, extract_workbooks, parse_workbook, read_topology_picture,
)


def _bytes(book):
    stream = BytesIO()
    book.save(stream)
    return stream.getvalue()


def _archive(content, source):
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        archive.writestr(source, content)
    return stream.getvalue()


def _sheet(code, first=(), aliases=None):
    book = Workbook()
    sheet = book.active
    sheet.title = TABLES[code]["sheet"]
    if code == "k8s_service":
        sheet.title = "容器资产清单"
        sheet.append(["容器资产"])
    labels = {key: label for label, key in CURRENT_HEADERS[code]}
    labels.update(aliases or {})
    sheet.append([labels[key] for key in first] + [label for key, label in labels.items() if key not in first])
    return book, sheet


def _image(sheet, fmt="PNG", index=1):
    stream = BytesIO()
    Image.new("RGB", (10, 8), (index, 50, 100)).save(stream, fmt)
    data = stream.getvalue()
    sheet.add_image(WorkbookImage(BytesIO(data)), f"A{index}")
    return data


class ReviewExtractionTests(TestCase):
    def test_container_dual_titles_are_ambiguous(self):
        book, tab = _sheet("k8s_service")
        book.create_sheet("容器K8S资产清单")
        with self.assertRaises(WorkbookExtractionError) as error:
            parse_workbook(_bytes(book), "k8s", "sample.xlsx", new_review=True)
        self.assertEqual(error.exception.code, "SHEET_AMBIGUOUS")

    def test_interface_vertical_merge_preserves_rows_and_does_not_guess_blanks(self):
        book, tab = _sheet("interface", ("url_or_address", "provider", "interface_name"), {"provider": "接口提供方"})
        tab.append(["/v1", "app", "查询"])
        tab.append([])
        tab.append(["/v2", "app"])
        tab.append(["/v3", "app"])
        tab.merge_cells("C2:C4")
        data = _bytes(book)
        table = parse_workbook(data, "interfaces", "sample.xlsx", new_review=True)["sheets"][0]
        self.assertEqual([(row["row_number"], row["values"][2]) for row in table["rows"]],
                         [(2, "查询"), (4, "查询"), (5, None)])
        legacy = parse_workbook(data, "interfaces", "sample.xlsx")["sheets"][0]
        self.assertIsNone(legacy["rows"][1]["values"][2])

    def test_container_reordered_aliases_merge_only_the_service_fields(self):
        book, tab = _sheet("k8s_service", ("service_name", "namespace_name", "cluster_name", "image_name"),
                           {"service_name": "服务名", "cluster_name": "集群名", "category": "环境状态"})
        tab.append(["billing", "prod", "cluster", "api"])
        tab.append([None, None, None, "worker"])
        for letter in "ABC":
            tab.merge_cells(f"{letter}3:{letter}4")
        result = parse_workbook(_bytes(book), "k8s", "sample.xlsx", new_review=True)
        rows = result["comparison"][0]["rows"]
        self.assertEqual([row["row_number"] for row in rows], [3, 4])
        self.assertEqual(rows[1]["values"][:4], ["billing", "prod", "cluster", "worker"])

    def test_interface_horizontal_merge_fails_with_location_and_no_raw_value(self):
        book, tab = _sheet("interface", ("interface_name", "provider"))
        tab.append(["private-cell-value", None])
        tab.merge_cells("A2:B2")
        archive = _archive(_bytes(book), NEW_FILENAMES["BM"]["interfaces"])
        result = extract_workbooks(archive, "B", new_review=True)["interfaces"]
        self.assertEqual(result["error_code"], "WORKBOOK_MERGE_INVALID")
        self.assertIn("第 2 行", result["error_message"])
        self.assertNotIn("private-cell-value", str(result))

    def test_identity_excel_errors_uncached_formulas_and_nontext_hosts(self):
        for code, kind, key, value in (
            ("interface", "interfaces", "provider", "#REF!"),
            ("certificate", "assets", "server_name", "=AA10"),
            ("user_plan", "devices", "host_or_group", 123),
            ("filesystem_plan", "assets", "host_or_group", date(2025, 2, 3)),
        ):
            with self.subTest(code=code):
                book, tab = _sheet(code, (key,))
                tab.append([value])
                with self.assertRaisesRegex(WorkbookExtractionError, "A2") as raised:
                    parse_workbook(_bytes(book), kind, "sample.xlsx", new_review=True)
                self.assertEqual(raised.exception.code, "WORKBOOK_CELL_INVALID")

    def test_template_formulas_without_business_rows_do_not_create_assets(self):
        for code, key, formula in (
            ("user_plan", "ip_address", '=IFERROR(INDEX(HostBusinessIPs,MATCH(B2,HostNames,0)),"")'),
            ("certificate", "remaining_days", "=J2-TODAY()"),
        ):
            with self.subTest(code=code):
                book, tab = _sheet(code, (key,))
                tab.append([formula])
                result = parse_workbook(_bytes(book), "assets", "sample.xlsx", new_review=True)
                self.assertEqual(result["comparison"][0]["rows"], [])

    def test_uncached_planning_lookup_uses_inventory_default_only_for_known_formula(self):
        book, tab = _sheet("user_plan", ("ip_address", "host_or_group", "account_name"))
        tab.append(['=IFERROR(INDEX(HostBusinessIPs,MATCH(B2,HostNames,0)),"")', "app01", "operator"])
        tab.append(["=A99", "app02", "operator"])
        result = parse_workbook(_bytes(book), "devices", "sample.xlsx", new_review=True)
        first, second = result["comparison"][0]["rows"]
        self.assertIsNone(first["values"][0])
        self.assertEqual(second["values"][0], {"formula": "=A99", "cached": False})

    def test_blank_container_category_moved_to_final_column_is_preserved(self):
        keys = tuple(key for _, key in CURRENT_HEADERS["k8s_service"] if key != "category")
        book, tab = _sheet("k8s_service", keys)
        tab.append(["cluster", "prod", "billing"])
        table = parse_workbook(_bytes(book), "k8s", "sample.xlsx", new_review=True)["sheets"][0]
        self.assertEqual(len(table["headers"]), len(keys) + 1)
        self.assertIsNone(table["headers"][-1])
        self.assertEqual(len(table["rows"]), 1)

    def test_topology_multiple_sheets_retrieval_and_count_limit(self):
        book, tab = _sheet("physical_host")
        main = book.create_sheet("系统拓扑图")
        for index in range(1, 10):
            _image(main, index=index)
        extra = book.create_sheet("系统拓扑图-灾备")
        picture = _image(extra, "JPEG", 10)
        source = TEMPLATES["B"]["assets"]
        data = _bytes(book)
        images = parse_workbook(data, "assets", source, new_review=True)["sheets"][-1]["images"]
        self.assertEqual(len(images), 10)
        self.assertEqual(images[-1]["source_sheet"], extra.title)
        result = read_topology_picture(BytesIO(_archive(data, source)), source, images[-1]["id"])
        self.assertEqual(result[1], picture)
        book, _ = _sheet("physical_host")
        main = book.create_sheet("系统拓扑图")
        for index in range(1, 12):
            _image(main, index=index)
        with self.assertRaisesRegex(WorkbookExtractionError, "10 张"):
            parse_workbook(_bytes(book), "assets", source, new_review=True)

    def test_invalid_topology_next_to_valid_image_is_not_silently_ignored(self):
        book, _ = _sheet("physical_host")
        main = book.create_sheet("系统拓扑图")
        _image(main)
        _image(main, "GIF", 2)
        data = _bytes(book)
        with self.assertRaisesRegex(WorkbookExtractionError, "PNG"):
            parse_workbook(data, "assets", "sample.xlsx", new_review=True)
        legacy = parse_workbook(data, "assets", "sample.xlsx")
        self.assertEqual(len(legacy["sheets"][-1]["images"]), 2)
