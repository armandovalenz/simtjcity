"""Catalog build, write-once and load (Goal 1). Synthetic inputs only; no network access."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.transit_catalog.catalog import (
    build_catalog_docs,
    load_catalog,
    sha256_of,
    write_catalog,
)

PROVENANCE = {
    "drawnRoute": {"source": "google-my-maps-kml", "license": "not stated", "mapId": "m1"},
    "roadNetwork": {"source": "osm", "license": "ODbL-1.0", "metricCrs": "EPSG:32611"},
    "derivation": "HMM map matching; synthetic test",
}


def feature(route_id: str, mode: str = "bus", tier: str = "good", ways: int = 3) -> dict[str, Any]:
    return {
        "type": "Feature",
        "geometry": None,
        "properties": {
            "routeId": route_id,
            "name": f"name {route_id}",
            "ref": None,
            "operator": "op",
            "mode": mode,
            "orientation": "as_drawn",
            "returnTripMatched": False,
            "metrics": {"tier": tier, "matchedRatio": 0.99},
            "gaps": [{"kind": "interior", "cause": "oneway", "lengthM": 30.0}],
            "chains": [
                {
                    "fromDrawnM": 0.0,
                    "toDrawnM": 100.0,
                    "ways": [
                        {
                            "wayId": 10 + i,
                            "direction": "forward",
                            "contraflowExempt": False,
                            "lengthM": 5.5,
                        }
                        for i in range(ways)
                    ],
                }
            ],
            "provenance": PROVENANCE,
        },
    }


def docs_for(features: list[dict[str, Any]], drawn: dict[str, Any] | None = None):
    return build_catalog_docs(
        {"type": "FeatureCollection", "features": features},
        drawn,
        {
            "source": "osm",
            "retrievedAt": "2026-01-01T00:00:00Z",
            "files": [{"sha256": "sha256:aa"}],
        },
        {"params": {"sigma_m": 25}, "qualityThresholds": {"good_max_breaks": 2}},
        matched_sha256="sha256:m",
        drawn_sha256="sha256:d",
        generator_version="t",
    )


def test_happy_path_builds_versioned_catalog_with_fare_text_joined(tmp_path: Path) -> None:
    drawn = {
        "features": [
            {"properties": {"routeId": "r1", "fareText": "Tarifa: $16", "scheduleText": "5am-10pm"}}
        ]
    }
    docs = docs_for([feature("r2", "share_taxi", "review"), feature("r1")], drawn)
    assert docs.version.startswith("transit-catalog-") and len(docs.version) == 16 + 12
    path, created = write_catalog(docs, tmp_path)
    assert created and path.name == docs.version
    catalog = load_catalog(path)
    assert [r.route_id for r in catalog.routes] == ["r1", "r2"]  # sorted
    r1, r2 = catalog.routes
    assert (r1.fare_text, r1.schedule_text) == ("Tarifa: $16", "5am-10pm")
    assert r2.tier == "review" and r2.mode == "share_taxi"  # review tier is kept as-is
    assert [w.way_id for w in r1.chains[0].ways] == [10, 11, 12]
    manifest = catalog.manifest
    assert (
        manifest["counts"]["routes"] == 2 and manifest["license"]["redistribution"] == "NOT_CLEARED"
    )
    assert {f["name"] for f in manifest["files"]} == {"routes.json", "sources.json"}
    sources = json.loads((path / "sources.json").read_bytes())
    assert sources["roadNetwork"]["retrievedAt"] == "2026-01-01T00:00:00Z"
    assert sources["roadNetwork"]["sha256"] == ["sha256:aa"]
    assert sources["drawnRoutes"]["inputFiles"]["routes.matched.geojson"] == "sha256:m"


def test_same_input_gives_same_version_and_bytes() -> None:
    a = docs_for([feature("r1"), feature("r2")])
    b = docs_for([feature("r2"), feature("r1")])
    assert a.version == b.version and a.routes_bytes == b.routes_bytes
    assert docs_for([feature("r1", ways=4)]).version != docs_for([feature("r1", ways=3)]).version


def test_existing_version_is_never_overwritten(tmp_path: Path) -> None:
    docs = docs_for([feature("r1")])
    path, _ = write_catalog(docs, tmp_path)
    before = (path / "routes.json").read_bytes()
    again, created = write_catalog(docs, tmp_path)
    assert again == path and not created
    (path / "routes.json").write_bytes(before + b" ")
    with pytest.raises(PrepFailure) as caught:
        write_catalog(docs, tmp_path)
    assert caught.value.code == "CATALOG_VERSION_CONFLICT"
    assert (path / "routes.json").read_bytes() == before + b" "


@pytest.mark.parametrize(
    "mutate",
    [
        lambda f: f["properties"].update(mode="tram"),
        lambda f: f["properties"].pop("routeId"),
        lambda f: f["properties"]["metrics"].update(tier="great"),
        lambda f: f["properties"]["chains"][0]["ways"][0].update(direction="sideways"),
        lambda f: f["properties"]["chains"][0]["ways"][0].update(wayId="x"),
    ],
)
def test_invalid_input_has_a_stable_code(mutate) -> None:
    bad = copy.deepcopy(feature("r1"))
    mutate(bad)
    with pytest.raises(PrepFailure) as caught:
        docs_for([bad])
    assert caught.value.code == "CATALOG_INPUT_INVALID"


def test_duplicate_route_ids_are_rejected() -> None:
    with pytest.raises(PrepFailure) as caught:
        docs_for([feature("r1"), feature("r1")])
    assert caught.value.code == "CATALOG_INPUT_INVALID"


def test_load_rejects_tampered_file(tmp_path: Path) -> None:
    path, _ = write_catalog(docs_for([feature("r1")]), tmp_path)
    (path / "routes.json").write_bytes(b'{"routes":[],"schemaVersion":"1.0.0"}')
    with pytest.raises(PrepFailure) as caught:
        load_catalog(path)
    assert caught.value.code == "CATALOG_CHECKSUM_MISMATCH"


def test_load_rejects_unsupported_schema_version(tmp_path: Path) -> None:
    path, _ = write_catalog(docs_for([feature("r1")]), tmp_path)
    manifest = json.loads((path / "manifest.json").read_bytes())
    manifest["schemaVersion"] = "9.0.0"
    (path / "manifest.json").write_text(json.dumps(manifest))
    with pytest.raises(PrepFailure) as caught:
        load_catalog(path)
    assert caught.value.code == "CATALOG_UNSUPPORTED_SCHEMA"
    assert sha256_of(b"").startswith("sha256:")
