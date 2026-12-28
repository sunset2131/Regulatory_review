"""One-shot document-service reading protocol. Never persist or extract supplied paths."""
import asyncio
import hashlib
import io
import json
import re
import zipfile

from PIL import Image

from services import document_service_client as client
from services.runtime_settings.catalog import FIELDS

MAX_PACKAGE = 64 << 20
IMAGE_TYPES = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}


def options_for(kind, values, caps, window=None):
    def setting(key):
        name = "READING_" + key
        return values.get(name, FIELDS[name].default)

    def bound(key, limit):
        n = caps["limits"].get("reading_" + limit)
        if type(n) is not int or n <= 0:
            raise client.DocumentServiceError("DOCUMENT_SERVICE_RESPONSE_INVALID")
        return min(setting(key), n)

    extract = kind != "txt" and setting("IMAGES")
    opts = {"response": "package", "images": {"mode": "off"}}
    if extract:
        opts["images"] = {"mode": "extract", "maxEdgePx": setting("EDGE"), "quality": setting("QUALITY"),
                          "maxCount": bound("COUNT", "image_count"), "deduplicate": setting("DEDUP")}
    if kind == "xlsx":
        opts["xlsx"] = {
            "maxRowsPerSheet": bound("ROWS", "rows"), "maxColumnsPerSheet": bound("COLUMNS", "columns"),
            "lineBreaks": "preserve" if setting("BREAKS") else "space",
            "valueMode": "both" if setting("FORMAT") else "raw",
        }
        if window:
            opts["xlsx"]["ranges"] = [window]
    elif kind == "docx":
        opts["docx"] = {"includeHeaders": setting("WORD_HEADERS"), "includeFooters": setting("WORD_HEADERS")}
    elif kind == "pdf" and extract:
        opts["pdf"] = {"pageDpi": setting("PDF_DPI"), "maxRenderedPages": bound("PDF_PAGES", "rendered_pages")}
    return opts


def require(ok):
    if not ok:
        raise ValueError("Invalid reading package")


def verified_package(payload, kind, request_id):
    # Rebuild from verified members so neither ZIP extra fields nor ambiguous paths reach clients.
    output = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(payload)) as src, zipfile.ZipFile(output, "w") as dst:
        names = set(src.namelist())
        require(len(names) == len(src.infolist()) <= 203 and sum(f.file_size for f in src.infolist()) <= MAX_PACKAGE)
        require(src.getinfo("manifest.json").file_size <= client.PARSE_RESPONSE_LIMIT)
        raw = src.read("manifest.json")
        m = json.loads(raw.decode("utf8"))
        require(m["request_id"] == request_id and client._trusted_id(request_id) and m["protocol_version"] == "1.0")
        require(m["format"] == kind and m["status"] in ("complete", "partial"))
        for key in ("assets", "blocks", "occurrences", "sheets", "warnings"):
            require(isinstance(m[key], list) and all(isinstance(x, dict) for x in m[key]))
        require(len(m["assets"]) <= 100 and len(m["occurrences"]) <= 100)
        ids = {a["asset_id"] for a in m["assets"]}
        require(len(ids) == len(m["assets"]) and all(o["asset_id"] in ids for o in m["occurrences"]))
        expected = {"assets/", "manifest.json", "document.md"}
        dst.writestr("manifest.json", raw)
        dst.writestr("document.md", src.read("document.md"))
        dst.writestr("assets/", b"")
        pixels = 0
        for asset in m["assets"]:
            if not asset["included"]:
                require(asset.get("path") is None)
                continue
            for part in (asset, asset.get("thumbnail")):
                if part is None:
                    continue
                name = part["path"]
                require(name not in expected and re.fullmatch(r"assets/(img|thumb)-[0-9]{4,}\.(png|jpeg|webp)", name))
                expected.add(name)
                require(src.getinfo(name).file_size == part["bytes"] <= 8 << 20)
                data = src.read(name)
                require(hashlib.sha256(data).hexdigest() == part["sha256"])
                with Image.open(io.BytesIO(data), formats=list(IMAGE_TYPES)) as image:
                    pixels += image.width * image.height
                    require(image.width * image.height <= 25_000_000 and pixels <= 100_000_000)
                    require(image.size == (part["width_px"], part["height_px"]) and IMAGE_TYPES[image.format] == part["mime"])
                    image.verify()
                dst.writestr(name, data)
        require(names == expected)
    require(output.tell() <= MAX_PACKAGE)
    return output.getvalue()


async def probe(values):
    return await client._Call("capabilities", fail_fast=True).run(values, 10, lambda c: c.capabilities())


def read(path, values, budget, window=None):
    kind = path.suffix[1:].lower()

    async def work(call):
        caps = await call.capabilities()
        if not caps or kind not in caps["formats"]:
            return None
        payload = await call._file(path, "/v1/office/reading", "application/zip", MAX_PACKAGE, None,
                                   options=options_for(kind, values, caps, window))
        try:
            return verified_package(payload, kind, call.request_id), call.request_id
        except (ValueError, KeyError, TypeError, OSError, RuntimeError, zipfile.BadZipFile,
                Image.DecompressionBombError, RecursionError) as exc:
            raise call._invalid() from exc

    return asyncio.run(client._Call("reading", kind, fail_fast=True).run(values, budget, work))
