"""Pure workbook fixture tests; no database or network access."""

import sys
import unittest
from copy import deepcopy
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from services.asset_ledger.review_hosts import validate_hosts


def rows(*items):
    return list(enumerate(items, 2))


def host(name, ip=None, **fields):
    return {"host_name": name, "business_ipv4": ip, **fields}


def user(expression, address=None, account="ops"):
    return {"host_or_group": expression, "ip_address": address, "account_name": account}


def blocking(tables):
    return [item["code"] for item in validate_hosts(tables) if item["severity"] == "P0"]


class HostReviewTests(unittest.TestCase):
    def setUp(self):
        self.tables = {
            "physical_host": rows(host("pod01", "192.0.2.1", storage_network_ip="198.51.100.1")),
            "cloud_host": rows(host("pod02", "192.0.2.2", mapped_ip="198.51.100.2")),
        }

    def test_names_unique_across_physical_and_cloud_but_special_inventory_is_separate(self):
        self.tables["cloud_host"].append((7, host(" POD01 ")))
        self.tables["database_server"] = rows({"server_name": "pod01"}, {"server_name": "POD01"})
        first, second = validate_hosts(self.tables)
        self.assertEqual((first["table_code"], first["row_number"], first["first_row_number"]), ("cloud_host", 7, 2))
        self.assertIn("物理主机清单", first["message"])
        self.assertEqual((second["table_code"], second["field"]), ("database_server", "server_name"))
        self.assertEqual(first["code"], second["code"])

    def test_overview_scopes_lookup_and_uses_name_as_identity(self):
        self.tables.update(database_server=rows({"server_name": "pod01"}), asset_overview=rows(
            {"host_name": "pod01", "inventory_name": "物理主机清单"},
            {"host_name": " POD01 ", "inventory_name": "数据库及特殊服务器"},
            {"host_name": "198.51.100.2", "inventory_name": "云主机清单"},
            {"host_name": "pod02", "inventory_name": "物理主机清单"},
            {"host_name": "not-a-host", "inventory_name": "主机清单"},
        ))
        self.assertEqual(blocking(self.tables), ["DUPLICATE_OVERVIEW_HOST", "SOURCE_MISMATCH", "INVALID_SOURCE"])

    def test_shared_address_only_blocks_ambiguous_references(self):
        self.tables["physical_host"][0][1].update(vip="203.0.113.1", management_ip="203.0.113.1")
        self.tables["cloud_host"][0][1].update(vip="203.0.113.1")
        self.tables.update(middleware=rows({"server_name": "POD01、198.51.100.2"}, {"server_name": "203.0.113.1"}),
                           database_source=rows({"server_name": "db"}, {"server_name": "192.0.2.1"}),
                           database_server=rows({"server_name": "db"}))
        shared, ambiguity, wrong = validate_hosts(self.tables)
        self.assertEqual((shared["severity"], shared["code"]), ("P2", "SHARED_HOST_IP"))
        self.assertEqual((ambiguity["code"], ambiguity["row_number"]), ("AMBIGUOUS_HOST", 3))
        self.assertEqual(wrong["code"], "SOURCE_MISMATCH")
        self.assertNotIn("203.0.113.1", str(ambiguity))

    def test_missing_sheet_does_not_create_cascading_failures_but_empty_sheet_is_checked(self):
        tables = {"asset_overview": rows({"host_name": "pod01", "inventory_name": "云主机清单"}),
                  "middleware": rows({"server_name": "pod01"}), "user_plan": rows(user("pod01"))}
        self.assertEqual(validate_hosts(tables), [])
        self.assertEqual(blocking({**tables, "cloud_host": []}), ["UNKNOWN_HOST"] * 3)

    def test_single_host_accepts_storage_mapped_or_default_ip_and_rejects_vip(self):
        self.tables["cloud_host"][0][1].update(vip="203.0.113.1")
        self.tables["user_plan"] = rows(user("pod01", "198.51.100.1"), user("pod02", "198.51.100.2"),
                                        user("POD01", None, "other"), user("pod02", "203.0.113.1", "other"))
        self.assertEqual(blocking(self.tables), ["IP_MISMATCH"])

    def test_named_groups_use_inventory_only_preserve_rows_and_check_expanded_keys(self):
        self.tables.update(user_plan=rows(user("pod01～02", "invalid"), user("POD02", None, " OPS ")),
                           filesystem_plan=rows({"host_or_group": "pod01/02", "mount_path": "/var"},
                                                {"host_or_group": "pod01", "mount_path": "/VAR"}))
        before = deepcopy(self.tables)
        issues = validate_hosts(self.tables)
        self.assertEqual(self.tables, before)
        self.assertEqual([issue["code"] for issue in issues],
                         ["DUPLICATE_PLANNING_IDENTITY", "PLANNING_IP_IGNORED", "DUPLICATE_PLANNING_IDENTITY"])
        self.assertEqual(issues[1]["severity"], "P3")
        self.assertEqual(issues[-1]["first_row_number"], 2)
        self.assertNotIn("invalid", str(issues))

    def test_named_group_must_have_unique_business_ipv4_even_when_given_storage_ips(self):
        self.tables["user_plan"] = rows(user("pod01-02", "198.51.100.1-2"))
        for value in ("2001:db8::1", None, "not an address"):
            self.tables["cloud_host"][0][1]["business_ipv4"] = value
            self.assertEqual(blocking(self.tables), ["MISSING_IP"])
        self.tables["cloud_host"][0][1]["business_ipv4"] = "192.0.2.1"
        self.assertEqual(blocking(self.tables), ["PLANNING_DUPLICATE_IP"])

    def test_bare_suffix_uses_non_greedy_matching_and_requires_a_unique_solution(self):
        self.tables["physical_host"][0][1].update(mapped_ip="192.0.2.2")
        self.tables["user_plan"] = rows(user("01-02", "192.0.2.2\n192.0.2.1"))
        self.assertEqual(blocking(self.tables), [])
        self.tables["cloud_host"][0][1].update(mapped_ip="192.0.2.1")
        self.assertEqual(blocking(self.tables), ["PLANNING_IP_AMBIGUOUS"])

    def test_bare_suffix_rejects_multiple_prefixes_and_unknown_hosts(self):
        self.tables["user_plan"] = rows(user("01-02", "198.51.100.1~2"))
        self.assertEqual(blocking(self.tables), [])
        self.tables["physical_host"].extend([(3, host("app01", "198.51.100.1")), (4, host("app02", "198.51.100.2"))])
        self.assertEqual(blocking(self.tables), ["PLANNING_PREFIX_AMBIGUOUS"])
        self.assertEqual(blocking({"user_plan": self.tables["user_plan"], "physical_host": []}), ["PLANNING_IP_MISMATCH"])

    def test_ambiguous_literal_is_only_an_error_when_all_names_exist(self):
        self.tables["physical_host"].append((9, host("pod01-02", "192.0.2.3")))
        self.tables["user_plan"] = rows(user("pod01-02", "192.0.2.3"))
        self.assertEqual(blocking(self.tables), ["PLANNING_LITERAL_AMBIGUOUS"])
        self.tables["cloud_host"] = []
        self.assertEqual(blocking(self.tables), [])

    def test_expression_errors_do_not_leak_raw_values(self):
        cases = (
            ("pod02-01", None, "PLANNING_RANGE_DESCENDING"),
            ("pod01-02/02", None, "PLANNING_DUPLICATE_MEMBER"),
            ("pod01/2", None, "INVALID_PLANNING_EXPRESSION"),
            ("pod0001-9999", None, "PLANNING_ROW_LIMIT"),
            ("01-02", None, "PLANNING_BARE_IP_REQUIRED"),
            ("01-02", "192.0.2.1", "PLANNING_IP_COUNT"),
            ("01-02", "192.0.2.1,192.0.2 . 1", "PLANNING_DUPLICATE_IP"),
            ("01-02", "192.0.2.1~192.0.3.2", "INVALID_PLANNING_IP"),
            ("confidential-host", None, "UNKNOWN_HOST"),
            (7, None, "PLANNING_CELL_NOT_TEXT"),
        )
        for expression, ip, code in cases:
            with self.subTest(expression=expression, code=code):
                self.tables["user_plan"] = rows(user(expression, ip))
                self.assertEqual(blocking(self.tables), [code])
                self.assertNotIn("confidential-host", str(validate_hosts(self.tables)))

    def test_identity_limits_apply_to_resolved_members(self):
        self.tables["user_plan"] = rows(user("pod01-02", None, "a|b"), user("pod01", None, "a" * 513))
        self.assertEqual(blocking(self.tables), ["INVALID_PLANNING_IDENTITY"] * 2)

    def test_bad_ip_cell_is_ignored_only_for_a_resolved_named_group(self):
        formula = {"formula": "=PRIVATE()", "cached": False}
        self.tables["user_plan"] = rows(user("01~02", 123), user("pod01", formula), user("pod01~02", formula))
        issues = validate_hosts(self.tables)
        self.assertEqual([item["code"] for item in issues],
                         ["PLANNING_CELL_NOT_TEXT", "PLANNING_IP_FORMULA_UNCACHED", "PLANNING_IP_IGNORED"])
        self.assertNotIn("PRIVATE", str(issues))

    def test_host_and_overview_identity_constraints(self):
        self.tables["database_server"] = rows({"server_name": "db|01"})
        self.tables["asset_overview"] = rows({"host_name": "pod" * 171})
        self.assertEqual(blocking(self.tables), ["INVALID_HOST_NAME", "HOST_NAME_TOO_LONG"])

    def test_shared_budget_counts_expansions_only_and_resets_for_new_domain(self):
        tables = {
            "cloud_host": rows(*(host(f"vm-{i}", f"10.1.0.{i}") for i in range(1, 251))),
            "filesystem_plan": rows(*({"host_or_group": "vm-1~250", "mount_path": f"/{i}"} for i in range(39))),
            "user_plan": rows(user("vm-1"), user("vm-1~250", None, "reader"), user("vm-1~2", None, "other")),
        }
        issue, = validate_hosts(tables)
        self.assertEqual((issue["table_code"], issue["row_number"], issue["code"]),
                         ("user_plan", 4, "PLANNING_WORKBOOK_LIMIT"))
        self.assertEqual(validate_hosts({**tables, "filesystem_plan": []}), [])


if __name__ == "__main__":
    unittest.main()
