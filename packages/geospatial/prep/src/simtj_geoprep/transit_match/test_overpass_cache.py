"""Overpass cache: request counts, retry policy, tiling and checksum validation (fake HTTP)."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from simtj_geoprep.errors import GeoValidationError, PrepFailure
from simtj_geoprep.transit_match.fakes import grid_ways
from simtj_geoprep.transit_match.overpass_cache import (
    USER_AGENT,
    HttpResult,
    build_query,
    fetch_roads,
    load_cache,
    read_cached_ways,
    split_bbox,
)

BBOX = (-117.2, 32.2, -116.0, 32.65)
NOW = datetime(2026, 11, 23, 12, 0, 0, tzinfo=UTC)


def _ok(ways: list[dict]) -> HttpResult:
    return HttpResult(200, {}, json.dumps({"elements": ways}).encode())


class FakeHttp:
    def __init__(self, *results: HttpResult | OSError) -> None:
        self.results = list(results)
        self.calls: list[tuple[str, bytes, dict[str, str], float]] = []

    def __call__(self, url, body, headers, timeout_s):  # type: ignore[no-untyped-def]
        self.calls.append((url, body, dict(headers), timeout_s))
        result = self.results.pop(0)
        if isinstance(result, OSError):
            raise result
        return result


def _fetch(tmp_path: Path, http: FakeHttp, sleeps: list[float] | None = None):  # type: ignore[no-untyped-def]
    clock = iter(range(0, 10_000, 2))
    return fetch_roads(
        BBOX,
        tmp_path,
        http=http,
        sleep=(sleeps if sleeps is not None else []).append,
        now=lambda: NOW,
        timer=lambda: float(next(clock)),
    )


def test_single_request_writes_cache_and_second_run_makes_no_request(tmp_path: Path) -> None:
    http = FakeHttp(_ok(grid_ways(3, 3)))
    meta = _fetch(tmp_path, http)
    assert len(http.calls) == 1 and meta["requestCount"] == 1 and not meta["tiled"]
    assert meta["retrievedAt"] == "2026-11-23T12:00:00Z"
    assert meta["license"] == "ODbL-1.0" and meta["attribution"] == "© OpenStreetMap contributors"
    assert meta["files"][0]["sha256"].startswith("sha256:")
    assert http.calls[0][2]["User-Agent"] == USER_AGENT

    again = FakeHttp()  # any call would pop from an empty list and fail
    assert _fetch(tmp_path, again)["files"] == meta["files"]
    assert again.calls == []
    assert len(read_cached_ways(tmp_path, meta)) == 6


def test_tampered_cache_is_not_trusted(tmp_path: Path) -> None:
    _fetch(tmp_path, FakeHttp(_ok(grid_ways(2, 2))))
    (tmp_path / "osm-roads.raw-0.json").write_bytes(b'{"elements": []}')
    assert load_cache(tmp_path) is None


def test_retry_honors_retry_after_and_backs_off(tmp_path: Path) -> None:
    http = FakeHttp(HttpResult(429, {"Retry-After": "120"}, b""), _ok(grid_ways(2, 2)))
    sleeps: list[float] = []
    meta = _fetch(tmp_path, http, sleeps)
    assert meta["requestCount"] == 2 and sleeps == [120.0]
    assert [r["outcome"] for r in meta["requests"]] == ["HTTP 429", "ok"]


def test_server_remark_is_a_retryable_failure(tmp_path: Path) -> None:
    bad = HttpResult(
        200, {}, json.dumps({"elements": [], "remark": "runtime error: timed out"}).encode()
    )
    meta = _fetch(tmp_path, FakeHttp(bad, _ok(grid_ways(2, 2))))
    assert meta["requests"][0]["outcome"].startswith("server remark")


def test_whole_box_failure_falls_back_to_four_tiles_and_dedupes(tmp_path: Path) -> None:
    ways = grid_ways(2, 2)
    fail = [OSError("timeout")] * 3
    http = FakeHttp(*fail, _ok(ways), _ok(ways[:1]), _ok([]), _ok([]))
    sleeps: list[float] = []
    meta = _fetch(tmp_path, http, sleeps)
    assert meta["tiled"] and len(meta["files"]) == 4
    assert meta["requestCount"] == 3 + 4
    assert [f["bbox"] for f in meta["files"]] == [list(b) for b in split_bbox(BBOX)]
    assert len(read_cached_ways(tmp_path, meta)) == len(ways)  # duplicate way kept once


def test_all_attempts_failing_raises_and_writes_no_cache(tmp_path: Path) -> None:
    http = FakeHttp(*([OSError("down")] * 3), *([HttpResult(503, {}, b"")] * 3))
    with pytest.raises(PrepFailure) as error:
        _fetch(tmp_path, http)
    assert error.value.code == "OVERPASS_FAILED"
    assert load_cache(tmp_path) is None


def test_query_covers_requested_classes_and_validates_bbox() -> None:
    q = build_query(BBOX)
    assert "(32.2,-117.2,32.65,-116.0)" in q and "motorway_link" in q and "residential" in q
    assert "service" not in q and "out geom" in q
    with pytest.raises(GeoValidationError):
        build_query((-116.0, 32.2, -117.2, 32.65))
