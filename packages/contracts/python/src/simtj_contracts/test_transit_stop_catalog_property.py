"""Transit stop catalog properties 62 to 65 (DC-48), Python side.

The twin of ``src/network/transit-stop-catalog*.test.ts``. Base documents are the valid
TS-written documents of the parity corpus, so each base is one the Contract already accepts
and a mutation is the only defect.

Property 62: the new key builders build the documented keys and reject bad versions.
Property 63: a bad stop catalog version is rejected with the ``stopCatalogVersion`` argument.
Property 64: the TS corpus parses; bad spacing and labels are rejected at their field.
Property 65: at IdMapping 1.1.x an empty ``osmRefs`` needs a ``catalogRef``; 1.0.x is exempt.
"""

from __future__ import annotations

import copy
import gzip
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts import (
    KeyBuilderError,
    transit_catalog_original_routes_key,
    transit_stop_catalog_manifest_key,
    transit_stop_catalog_stops_key,
)
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import load_json, parse_contract

type Doc = dict[str, Any]

_CORPUS_DIR = FIXTURES_DIR / "parity" / "ts"


def _corpus(contract: str) -> list[Doc]:
    text = gzip.decompress((_CORPUS_DIR / f"corpus-{contract}.jsonl.gz").read_bytes())
    return [load_json(line) for line in text.decode("utf-8").splitlines() if line]


def _fixture(*parts: str) -> Doc:
    return load_json((FIXTURES_DIR.joinpath(*parts)).read_bytes())


def _paths(contract: str, doc: Doc) -> list[str]:
    result = parse_contract(contract, doc)
    if result.ok:
        return []
    assert result.issues is not None
    return [e.path for e in result.issues.field_errors]


_MANIFESTS = _corpus("TransitStopCatalogManifest")
_STOPS = _corpus("TransitStopCatalogStops")
_ID_MAPPINGS = _corpus("IdMapping")
_HEX = "0123456789abcdef"
_STOP_VERSIONS = st.text(alphabet=_HEX, min_size=12, max_size=12).map(
    lambda h: f"transit-stops-{h}"
)
_CATALOG_VERSIONS = st.text(alphabet=_HEX, min_size=12, max_size=12).map(
    lambda h: f"transit-catalog-{h}"
)


@given(_CATALOG_VERSIONS, _STOP_VERSIONS)
def test_property_62_builders_build_the_documented_keys(catalog: str, stop: str) -> None:
    assert (
        transit_catalog_original_routes_key(catalog_version=catalog)
        == f"transit/catalogs/{catalog}/original/routes.geojson"
    )
    assert (
        transit_stop_catalog_manifest_key(stop_catalog_version=stop)
        == f"transit/stop-catalogs/{stop}/manifest.json"
    )
    assert (
        transit_stop_catalog_stops_key(stop_catalog_version=stop)
        == f"transit/stop-catalogs/{stop}/stops.geojson"
    )


@given(
    st.one_of(
        st.sampled_from(["latest", "", "transit-stops-", "transit-catalog-0123456789ab"]),
        _STOP_VERSIONS.map(lambda v: v[:-1]),
        _STOP_VERSIONS.map(lambda v: v + "0"),
        _STOP_VERSIONS.map(str.upper),
        _STOP_VERSIONS.map(lambda v: v + "\n"),
        _STOP_VERSIONS.map(lambda v: v + "/../x"),
    )
)
def test_property_63_bad_stop_catalog_version_is_rejected(bad: str) -> None:
    for build in (transit_stop_catalog_manifest_key, transit_stop_catalog_stops_key):
        with pytest.raises(KeyBuilderError) as raised:
            build(stop_catalog_version=bad)
        assert raised.value.argument == "stopCatalogVersion"


def test_corpus_is_not_trivial() -> None:
    assert _MANIFESTS
    assert any(doc["features"] for doc in _STOPS)
    assert any(s.get("catalogRef") for doc in _ID_MAPPINGS for s in doc["transitStops"])


@given(st.sampled_from(_MANIFESTS), st.sampled_from(_STOPS), st.integers(2_001, 100_000))
def test_property_64_documents_parse_and_bounds_hold(manifest: Doc, stops: Doc, big: int) -> None:
    assert _paths("TransitStopCatalogManifest", manifest) == []
    assert _paths("TransitStopCatalogStops", stops) == []
    for spacing in (big, 99):
        assert _paths("TransitStopCatalogManifest", {**manifest, "spacingMeters": spacing}) == [
            "/spacingMeters"
        ]
    assert _paths("TransitStopCatalogManifest", {**manifest, "dataLabel": "OBSERVED"}) == [
        "/dataLabel"
    ]
    assert _paths("TransitStopCatalogStops", {**stops, "dataLabel": "OBSERVED"}) == ["/dataLabel"]


@given(st.sampled_from(_ID_MAPPINGS))
def test_property_65_empty_osm_refs_needs_catalog_ref(doc: Doc) -> None:
    assert _paths("IdMapping", doc) == []
    for k, stop in enumerate(doc["transitStops"]):
        stripped = copy.deepcopy(doc)
        stripped["transitStops"][k].pop("catalogRef", None)
        expected = [f"/transitStops/{k}/catalogRef"] if not stop["osmRefs"] else []
        assert _paths("IdMapping", stripped) == expected
        assert _paths("IdMapping", {**stripped, "schemaVersion": "1.0.0"}) == []


def test_fixtures_parse_and_back_compat() -> None:
    parts = [
        (
            "valid",
            "transit-stop-catalog-manifest",
            "1.0.0",
            "full.json",
            "TransitStopCatalogManifest",
        ),
        ("valid", "transit-stop-catalog-stops", "1.0.0", "full.json", "TransitStopCatalogStops"),
        ("valid", "conversion-settings", "1.1.0", "catalog-routes.json", "ConversionSettings"),
        ("valid", "id-mapping", "1.1.0", "catalog-stops.json", "IdMapping"),
        ("valid", "id-mapping", "1.0.0", "full.json", "IdMapping"),
        ("valid", "id-mapping", "1.0.0", "empty.json", "IdMapping"),
        ("valid", "conversion-settings", "1.0.0", "full.json", "ConversionSettings"),
        ("valid", "conversion-settings", "1.0.0", "no-transit.json", "ConversionSettings"),
        ("valid", "conversion-settings", "1.0.0", "quality-gates.json", "ConversionSettings"),
    ]
    for *path, contract in parts:
        assert _paths(contract, _fixture(*path)) == [], path
