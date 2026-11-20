"""Sidewalk properties S-1 to S-5 (DC-46), Python side.

The twin of ``src/network/sidewalks.property.test.ts``. Base documents are the 200 valid
TS-written ``SidewalksFeatureCollection`` documents of the parity corpus, so each base is one
the Contract already accepts and a mutation is the only defect. Every property asserts the
exact field errors, so a path or code that differs from the TypeScript side fails here.

S-1: valid collections parse; ``visualOnly: false`` and a wrong ``dataLabel`` are rejected.
S-2: a crossing never has a sidewalk ``source``; a sidewalk line never has ``OSM_NODE``.
S-3: a geometry type or ID prefix that disagrees with the source is rejected.
S-4: a latitude-first position is rejected at that position.
S-5: a manifest at 1.0.x without ``sidewalks`` and at 1.1.x with it both parse; 1.2.0 does not.
"""

from __future__ import annotations

import copy
import gzip
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import load_json, parse_contract

type Doc = dict[str, Any]

_CORPUS_DIR = FIXTURES_DIR / "parity" / "ts"


def _corpus(contract: str) -> list[Doc]:
    text = gzip.decompress((_CORPUS_DIR / f"corpus-{contract}.jsonl.gz").read_bytes())
    return [load_json(line) for line in text.decode("utf-8").splitlines() if line]


_COLLECTIONS = _corpus("SidewalksFeatureCollection")
_NON_EMPTY = [doc for doc in _COLLECTIONS if doc["features"]]
_MANIFESTS = _corpus("NetworkRevisionManifest")


def _issues(contract: str, doc: Doc) -> list[tuple[str, str]]:
    result = parse_contract(contract, doc)
    if result.ok:
        return []
    assert result.issues is not None
    return [(e.path, e.code) for e in result.issues.field_errors]


def test_corpus_is_not_trivial() -> None:
    assert _NON_EMPTY, "the TS corpus has no collection with a feature"
    kinds = {f["properties"]["source"] for doc in _NON_EMPTY for f in doc["features"]}
    assert kinds >= {"OSM_NODE", "OSM_FOOTWAY"}


@given(st.sampled_from(_COLLECTIONS))
def test_s1_valid_parses_and_literals_are_enforced(doc: Doc) -> None:
    """S-1."""
    assert _issues("SidewalksFeatureCollection", doc) == []
    assert _issues("SidewalksFeatureCollection", {**doc, "visualOnly": False}) == [
        ("/visualOnly", "INVALID_ENUM")
    ]
    assert _issues("SidewalksFeatureCollection", {**doc, "dataLabel": "OBSERVED_SIDEWALKS"}) == [
        ("/dataLabel", "INVALID_ENUM")
    ]


@given(
    st.sampled_from(_NON_EMPTY),
    st.integers(min_value=0, max_value=1_000),
    st.sampled_from(["DERIVED_OFFSET", "OSM_SIDEWALK_TAG", "OSM_FOOTWAY"]),
)
def test_s2_crossing_source_and_sidewalk_source_do_not_mix(
    doc: Doc, index: int, sidewalk_source: str
) -> None:
    """S-2."""
    mutated = copy.deepcopy(doc)
    k = index % len(mutated["features"])
    props = mutated["features"][k]["properties"]
    props["source"] = sidewalk_source if props["kind"] == "crossing" else "OSM_NODE"
    assert _issues("SidewalksFeatureCollection", mutated) == [
        (f"/features/{k}/properties/source", "INVARIANT_VIOLATED")
    ]


@given(st.sampled_from(_NON_EMPTY), st.integers(min_value=0, max_value=1_000))
def test_s3_geometry_type_and_id_prefix_follow_the_source(doc: Doc, index: int) -> None:
    """S-3."""
    k = index % len(doc["features"])
    bad_geometry = copy.deepcopy(doc)
    feature = bad_geometry["features"][k]
    if feature["geometry"]["type"] == "Point":
        feature["geometry"] = {
            "type": "LineString",
            "coordinates": [[-117.0, 32.4], [-116.9, 32.5]],
        }
    else:
        feature["geometry"] = {"type": "Point", "coordinates": [-117.0, 32.4]}
    assert _issues("SidewalksFeatureCollection", bad_geometry) == [
        (f"/features/{k}/geometry/type", "INVARIANT_VIOLATED")
    ]
    bad_id = copy.deepcopy(doc)
    feature_id = bad_id["features"][k]["id"]
    bad_id["features"][k]["id"] = "fw:1:0" if feature_id.startswith("cr:") else "cr:1"
    assert _issues("SidewalksFeatureCollection", bad_id) == [
        (f"/features/{k}/id", "INVARIANT_VIOLATED")
    ]


@given(st.sampled_from(_NON_EMPTY), st.integers(min_value=0, max_value=1_000))
def test_s4_latitude_first_position_is_rejected(doc: Doc, index: int) -> None:
    """S-4."""
    swapped = copy.deepcopy(doc)
    k = index % len(swapped["features"])
    geometry = swapped["features"][k]["geometry"]
    is_point = geometry["type"] == "Point"
    position = geometry["coordinates"] if is_point else geometry["coordinates"][0]
    position[0], position[1] = position[1], position[0]
    path = "coordinates/1" if is_point else "coordinates/0/1"
    assert _issues("SidewalksFeatureCollection", swapped) == [
        (f"/features/{k}/geometry/{path}", "OUT_OF_RANGE")
    ]


@given(st.sampled_from(_MANIFESTS), st.integers(min_value=0, max_value=20))
def test_s5_manifest_reads_1_0_x_without_and_1_1_x_with_sidewalks(doc: Doc, patch: int) -> None:
    """S-5."""
    kept = [a for a in doc["artifacts"] if a["role"] != "sidewalks"]
    without = {**doc, "schemaVersion": f"1.0.{patch}", "artifacts": kept}
    assert _issues("NetworkRevisionManifest", without) == []
    sidewalks = {
        "role": "sidewalks",
        "s3Key": "projects/prj-a/areas/area-a/revisions/net-a/sidewalks.geojson",
        "checksum": "sha256:" + "a" * 64,
        "bytes": 1,
    }
    with_role = {**without, "schemaVersion": f"1.1.{patch}", "artifacts": [*kept, sidewalks]}
    assert _issues("NetworkRevisionManifest", with_role) == []
    newer = parse_contract("NetworkRevisionManifest", {**with_role, "schemaVersion": "1.2.0"})
    assert not newer.ok
