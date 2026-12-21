"""Optional local parity check against an asset checkout, never a production database.

Run with the review backend on PYTHONPATH and pass the other checkout as argument.
Both sides receive the same synthesized XLSX bytes. Never runs an import confirmation.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def cases():
    from test_asset_review_alignment import inventory

    yield "valid", inventory(), True
    data = inventory()
    data["middleware"] *= 2
    yield "duplicate", data, True
    data = inventory()
    data["database_source"].append(dict(server_name="APP01", data_source_config_path="/App/conf", module_name="a"))
    yield "conflict", data, False
    data = inventory()
    data["middleware"][0]["server_name"] = "unknown-db"
    yield "unknown", data, False
    data = inventory()
    data["filesystem_plan"].append(dict(host_or_group="app02", mount_path="/data"))
    yield "expanded_duplicate", data, False
    data = inventory()
    data["user_plan"][0]["host_or_group"] = "app01~03"
    yield "unknown_member", data, False
    data = inventory()
    data["certificate"].append(dict(data["certificate"][0], issuer="AB"))
    yield "certificate", data, False
    data = inventory()
    data["database_source"].append(dict(server_name="app01", data_source_config_path="/app/conf"))
    yield "casepath", data, True


def preview(directory):
    import django
    django.setup()
    from django.core.management import call_command
    from django.db import connection
    if connection.vendor != "sqlite" or connection.settings_dict["NAME"] != ":memory:":
        raise RuntimeError("Only an isolated SQLite memory database is supported")
    call_command("migrate", verbosity=0, interactive=False)
    from apps.imports.services import build_preview, read_workbook
    results = {}
    for path in directory.glob("*.xlsx"):
        result = build_preview(read_workbook(path))
        results[path.stem] = not result["blocking"]
        if path.stem == "valid" and len(result["rows"]) != 11:
            raise AssertionError("Expected 11 records after expansion")
    print(json.dumps(results))


def compare(asset_root):
    from test_asset_review_alignment import workbook
    from pipeline.workbook_review import review_current_workbooks
    from services.workbook_extraction_service import parse_workbook
    interpreter = asset_root / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    with tempfile.TemporaryDirectory(prefix="review-parity-") as temp:
        checks = {}
        for name, rows, expected in cases():
            data = workbook(rows)
            filename = name + ".xlsx"
            (Path(temp) / filename).write_bytes(data)
            parsed = parse_workbook(data, "assets", filename, new_review=True)
            result = review_current_workbooks(("assets",), {"assets": parsed}, ("B",))
            checks[name] = (result["status"] == "passed", expected)
        environment = dict(os.environ, PYTHONPATH=str(asset_root), PYTHON_DOTENV_DISABLED="1",
                           DJANGO_SETTINGS_MODULE="config.settings", DATABASE_URL="sqlite:///:memory:",
                           ASSET_UPLOAD_DIR=str(Path(temp) / "media"), FAULT_WRITE_SYNC_ENABLED="0",
                           FAULT_DELETE_SYNC_ENABLED="0", PYTHONUTF8="1")
        run = subprocess.run([interpreter, "-B", Path(__file__).resolve(), "--preview", temp],
                             env=environment, cwd=asset_root, stdout=subprocess.PIPE, check=True, timeout=180)
        previews = json.loads(run.stdout)
        for key, (reviewed, expected) in checks.items():
            print(key, "review", reviewed, "preview", previews[key], "expected", expected)
        if any(reviewed != expected or previews[key] != expected for key, (reviewed, expected) in checks.items()):
            raise SystemExit("Asset contract mismatch")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--preview":
        preview(Path(sys.argv[2]))
    elif len(sys.argv) == 2:
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        compare(Path(sys.argv[1]).resolve(strict=True))
    else:
        raise SystemExit("Usage: python tests/compare_asset_import.py PATH_TO_ASSET_PROJECT")
