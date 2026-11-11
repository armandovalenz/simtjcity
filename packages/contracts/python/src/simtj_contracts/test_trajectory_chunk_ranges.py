"""3d-playback X-01 and X-02 (DC-32) on ``ResultManifest`` (Python twin).

``trajectoryChunks`` is one time range per trajectory key, ordered, non-overlapping and
within ``durationSeconds``; a present ``edgeMetricsKey`` on a SUCCEEDED manifest needs an
``artifactChecksums`` entry. Fixture parity is covered by ``test_fixtures`` and the invalid
fixture parity test; this file holds the property and the backward-compatibility example.
"""

from __future__ import annotations

import copy
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts import ResultManifest, load_json, parse_contract
from simtj_contracts.fixtures import FIXTURES_DIR

SEED: dict[str, Any] = load_json(
    (FIXTURES_DIR / "valid/result-manifest/1.0.0/succeeded-chunks-edge-metrics.json").read_bytes()
)
PREFIX = "projects/prj-tijuana/runs/run-zonario01/outputs"
CHECKSUM = "sha256:" + "3" * 64


def _issues(document: dict[str, Any]) -> list[tuple[str, str]]:
    result = parse_contract("ResultManifest", document)
    assert not result.ok
    assert result.issues is not None
    return [(e.path, e.code) for e in result.issues.field_errors]


@st.composite
def _manifest(draw: st.DrawFn) -> dict[str, Any]:
    duration = draw(st.integers(min_value=60, max_value=7_200))
    n = draw(st.integers(min_value=1, max_value=8))
    cuts = draw(
        st.lists(
            st.integers(min_value=0, max_value=duration),
            min_size=n + 1,
            max_size=n + 1,
            unique=True,
        )
    )
    bounds = sorted(cuts)
    keys = [f"{PREFIX}/trajectories-{i + 1:04d}.json.gz" for i in range(n)]
    metrics_key = f"{PREFIX}/metrics.json"
    edge_key = f"{PREFIX}/edge-metrics.json"
    doc = copy.deepcopy(SEED)
    doc.update(
        durationSeconds=duration,
        metricsKey=metrics_key,
        edgeMetricsKey=edge_key,
        trajectoryKeys=keys,
        trajectoryChunks=[
            {
                "chunkIndex": i + 1,
                "startSimTimeSeconds": bounds[i],
                "endSimTimeSeconds": bounds[i + 1],
            }
            for i in range(n)
        ],
        artifactChecksums=[
            {"s3Key": k, "checksum": CHECKSUM} for k in [metrics_key, *keys, edge_key]
        ],
    )
    return doc


def _inject(m: dict[str, Any], name: str) -> tuple[dict[str, Any], str, str] | None:
    d = copy.deepcopy(m)
    chunks = d["trajectoryChunks"]
    last = len(chunks) - 1
    if name == "missingRange":
        chunks.pop()
        return d, "/trajectoryChunks", "INVARIANT_VIOLATED"
    if name == "wrongIndex":
        chunks[last]["chunkIndex"] = last + 2
        return d, f"/trajectoryChunks/{last}/chunkIndex", "INVARIANT_VIOLATED"
    if name == "emptyWindow":
        chunks[0]["endSimTimeSeconds"] = chunks[0]["startSimTimeSeconds"]
        return d, "/trajectoryChunks/0/endSimTimeSeconds", "INVARIANT_VIOLATED"
    if name == "beyondDuration":
        chunks[last]["endSimTimeSeconds"] = d["durationSeconds"] + 1
        return d, f"/trajectoryChunks/{last}/endSimTimeSeconds", "OUT_OF_RANGE"
    if name == "overlap":
        if len(chunks) < 2:
            return None
        chunks[1]["startSimTimeSeconds"] = chunks[0]["startSimTimeSeconds"]
        return d, "/trajectoryChunks/1/startSimTimeSeconds", "INVARIANT_VIOLATED"
    d["artifactChecksums"].pop()
    return d, "/artifactChecksums", "INVARIANT_VIOLATED"


DEFECTS = (
    "missingRange",
    "wrongIndex",
    "emptyWindow",
    "beyondDuration",
    "overlap",
    "edgeMetricsUnchecksummed",
)


@given(_manifest(), st.sampled_from(DEFECTS))
def test_chunk_ranges_valid_and_one_defect_fails_at_its_path(
    manifest: dict[str, Any], defect: str
) -> None:
    """Property X-01: valid chunk ranges parse; one defect fails at its path.

    Validates: 3d-playback X-01, X-02 (DC-32); data-contracts Requirement 10.8
    """
    assert parse_contract("ResultManifest", manifest).ok
    injected = _inject(manifest, defect)
    if injected is None:
        return
    doc, path, code = injected
    assert _issues(doc) == [(path, code)]


def test_manifest_without_new_fields_still_parses() -> None:
    legacy = copy.deepcopy(SEED)
    del legacy["trajectoryChunks"]
    edge_key = legacy.pop("edgeMetricsKey")
    legacy["artifactChecksums"] = [e for e in legacy["artifactChecksums"] if e["s3Key"] != edge_key]
    assert parse_contract("ResultManifest", legacy).ok


def test_typed_model_exposes_the_new_fields() -> None:
    model = ResultManifest.model_validate(SEED)
    assert model.edge_metrics_key == SEED["edgeMetricsKey"]
    chunks = model.trajectory_chunks
    assert [c.chunk_index for c in chunks] == [1, 2]  # type: ignore[union-attr]
