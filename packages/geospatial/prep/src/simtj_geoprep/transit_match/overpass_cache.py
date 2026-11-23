"""One-shot, cached Overpass download of drivable roads (OSM, ODbL).

Policy: descriptive User-Agent, a single request for the whole box, retry with exponential
backoff (honoring ``Retry-After``), and only on failure at most four tiles (a 2x2 split). The raw
responses and a metadata file (retrievedAt, sha256, bytes, request log, attribution) are written
under ``cache_dir``; a later run that finds valid metadata and matching checksums makes no request.
"""

from __future__ import annotations

import hashlib
import json
import os
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from simtj_geoprep.errors import GeoValidationError, PrepFailure
from simtj_geoprep.transit_match.road_graph import DRIVABLE_HIGHWAYS

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
USER_AGENT = (
    "simtj-city-transit-match/0.1 (traffic simulation research; "
    "+https://github.com/armandovalenz/simtjcity)"
)
META_NAME = "osm-roads.meta.json"
ATTRIBUTION = "© OpenStreetMap contributors"
LICENSE = "ODbL-1.0"
BBox = tuple[float, float, float, float]  # west, south, east, north


@dataclass(frozen=True, slots=True)
class HttpResult:
    status: int
    headers: Mapping[str, str]
    body: bytes


# Injected transport: ``(url, body, headers, timeout_s) -> HttpResult``; raises OSError on failure.
Http = Callable[[str, bytes, Mapping[str, str], float], HttpResult]


def urllib_http(url: str, body: bytes, headers: Mapping[str, str], timeout_s: float) -> HttpResult:
    import urllib.error
    import urllib.request

    request = urllib.request.Request(url, data=body, headers=dict(headers), method="POST")  # noqa: S310
    try:
        with urllib.request.urlopen(request, timeout=timeout_s) as response:  # noqa: S310
            return HttpResult(response.status, dict(response.headers), response.read())
    except urllib.error.HTTPError as error:
        return HttpResult(error.code, dict(error.headers), error.read())
    except (urllib.error.URLError, TimeoutError) as error:
        raise OSError(str(error)) from error


def validate_bbox(bbox: BBox) -> None:
    w, s, e, n = bbox
    if not all(isinstance(v, (int, float)) and v == v and abs(v) != float("inf") for v in bbox):
        raise GeoValidationError("bbox values must be finite numbers", "bbox")
    if w >= e or s >= n or w < -180 or e > 180 or s < -90 or n > 90:
        raise GeoValidationError(
            "bbox must be [west, south, east, north], west<east, south<north", "bbox"
        )


def build_query(bbox: BBox, server_timeout_s: int = 300) -> str:
    """Overpass QL for drivable ways with geometry. Overpass order is (south, west, north, east)."""
    validate_bbox(bbox)
    w, s, e, n = bbox
    classes = "|".join(DRIVABLE_HIGHWAYS)
    return (
        f"[out:json][timeout:{server_timeout_s}][maxsize:1073741824];\n"
        f'way["highway"~"^({classes})$"]({s},{w},{n},{e});\n'
        "out geom qt;"
    )


def split_bbox(bbox: BBox) -> list[BBox]:
    w, s, e, n = bbox
    mx, my = (w + e) / 2, (s + n) / 2
    return [(w, s, mx, my), (mx, s, e, my), (w, my, mx, n), (mx, my, e, n)]


def _sha256(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def _write_atomic(path: Path, data: bytes) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def _valid_body(body: bytes) -> str | None:
    """None when the body is a complete Overpass answer, else a short reason."""
    try:
        doc = json.loads(body)
    except ValueError:
        return "not JSON"
    if not isinstance(doc, dict) or not isinstance(doc.get("elements"), list):
        return "no elements array"
    remark = doc.get("remark")
    if isinstance(remark, str) and any(
        word in remark.lower() for word in ("runtime error", "timed out", "out of memory")
    ):
        return f"server remark: {remark[:120]}"
    return None


def load_cache(cache_dir: Path) -> dict[str, Any] | None:
    """Cache metadata if present and every raw file matches its recorded checksum, else None."""
    meta_path = cache_dir / META_NAME
    if not meta_path.is_file():
        return None
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    for item in meta.get("files", []):
        raw = cache_dir / item["name"]
        if not raw.is_file() or _sha256(raw.read_bytes()) != item["sha256"]:
            return None
    return meta


def read_cached_ways(cache_dir: Path, meta: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Way elements from all raw files, de-duplicated by way id (tiles can repeat a way)."""
    ways: dict[int, dict[str, Any]] = {}
    for item in meta["files"]:
        doc = json.loads((cache_dir / item["name"]).read_bytes())
        for el in doc["elements"]:
            if el.get("type") == "way":
                ways.setdefault(int(el["id"]), el)
    return list(ways.values())


def fetch_roads(
    bbox: BBox,
    cache_dir: Path,
    *,
    http: Http | None = None,
    sleep: Callable[[float], None] = time.sleep,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
    timer: Callable[[], float] = time.monotonic,
    user_agent: str = USER_AGENT,
    url: str = OVERPASS_URL,
    max_attempts: int = 3,
    base_delay_s: float = 30.0,
    request_timeout_s: float = 400.0,
    tile_pause_s: float = 15.0,
) -> dict[str, Any]:
    """Returns the cache metadata, downloading only when no valid cache exists."""
    validate_bbox(bbox)
    cached = load_cache(cache_dir)
    if cached is not None:
        return cached
    transport = http or urllib_http
    cache_dir.mkdir(parents=True, exist_ok=True)
    headers = {
        "User-Agent": user_agent,
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept": "application/json",
    }
    log: list[dict[str, Any]] = []

    def request_box(box: BBox) -> bytes | None:
        query = build_query(box)
        body = ("data=" + _quote(query)).encode()
        for attempt in range(1, max_attempts + 1):
            started = timer()
            status: int | None = None
            reason: str | None = None
            data = b""
            retry_after: float | None = None
            try:
                result = transport(url, body, headers, request_timeout_s)
                status, data = result.status, result.body
                if status == 200:
                    reason = _valid_body(data)
                else:
                    reason = f"HTTP {status}"
                    raw_wait = next(
                        (v for k, v in result.headers.items() if k.lower() == "retry-after"), None
                    )
                    retry_after = float(raw_wait) if raw_wait and raw_wait.isdigit() else None
            except OSError as error:
                reason = f"network error or timeout: {type(error).__name__}"
            log.append(
                {
                    "bbox": list(box),
                    "attempt": attempt,
                    "status": status,
                    "bytes": len(data),
                    "seconds": round(timer() - started, 3),
                    "outcome": "ok" if reason is None else reason,
                }
            )
            if reason is None:
                return data
            if attempt < max_attempts:
                sleep(max(retry_after or 0.0, min(base_delay_s * 2 ** (attempt - 1), 300.0)))
        return None

    files: list[tuple[BBox, bytes]] = []
    whole = request_box(bbox)
    if whole is not None:
        files.append((bbox, whole))
    else:
        for i, tile in enumerate(split_bbox(bbox)):
            if i:
                sleep(tile_pause_s)
            data = request_box(tile)
            if data is None:
                raise PrepFailure(
                    "OVERPASS_FAILED",
                    f"Overpass request failed for tile {i}; no cache written (see request log)",
                )
            files.append((tile, data))

    retrieved_at = now().astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    entries: list[dict[str, Any]] = []
    for i, (box, data) in enumerate(files):
        name = f"osm-roads.raw-{i}.json"
        _write_atomic(cache_dir / name, data)
        entries.append(
            {"name": name, "bbox": list(box), "bytes": len(data), "sha256": _sha256(data)}
        )
    meta = {
        "source": "openstreetmap-overpass",
        "url": url,
        "license": LICENSE,
        "attribution": ATTRIBUTION,
        "copyright": "https://www.openstreetmap.org/copyright",
        "retrievedAt": retrieved_at,
        "bbox": list(bbox),
        "query": build_query(bbox),
        "tiled": len(files) > 1,
        "highwayClasses": list(DRIVABLE_HIGHWAYS),
        "files": entries,
        "requests": log,
        "requestCount": len(log),
        "totalBytes": sum(e["bytes"] for e in entries),
    }
    _write_atomic(cache_dir / META_NAME, json.dumps(meta, indent=2).encode())
    return meta


def _quote(text: str) -> str:
    from urllib.parse import quote

    return quote(text, safe="")
