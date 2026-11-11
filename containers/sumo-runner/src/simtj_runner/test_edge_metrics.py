"""Edge metrics from SUMO ``edgeData`` (3d-playback A-01, X-02): mapping, determinism,
contract validity and the manifest fields that carry them (trajectoryChunks, edgeMetricsKey)."""

from __future__ import annotations

import json
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import parse_contract
from simtj_contracts._generated.constants import (
    MAX_OCCUPANCY_PERCENT,
    MAX_SPEED_MPS,
)

from simtj_runner.edge_metrics import edge_metrics_bytes, parse_edgedata
from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.manifest import OutputKeys
from simtj_runner.outputs import strip_generated_comment
from simtj_runner.sumocfg import (
    EDGEDATA_ADD_FILE,
    EDGEDATA_OUTPUT_FILE,
    edgedata_additional,
)
from simtj_runner.test_manifest import PROJECT, RUN, _build, _inputs

NET = "net-edge-test"


def _edge(
    edge_id: str,
    *,
    speed: str = "10.00",
    waiting: str = "0.00",
    occupancy: str = "1.00",
    entered: int = 1,
    departed: int = 0,
) -> str:
    return (
        f'<edge id="{edge_id}" sampledSeconds="5.00" speed="{speed}" waitingTime="{waiting}" '
        f'occupancy="{occupancy}" entered="{entered}" departed="{departed}" left="1" arrived="0"/>'
    )


def _doc(*edges: str) -> bytes:
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n<!-- generated on 2026 by SUMO\n-->\n'
        '<meandata>\n    <interval begin="0.00" end="60.00" id="edge-metrics">\n'
        + "\n".join(f"        {e}" for e in edges)
        + "\n    </interval>\n</meandata>\n"
    ).encode()


def _parse(*edges: str) -> list[Any]:
    return parse_edgedata(strip_generated_comment(_doc(*edges)))


def test_happy_path_maps_speed_waiting_per_vehicle_and_occupancy() -> None:
    # waitingTime is the SUM over vehicles: 12 s over (3 entered + 1 departed) = 3 s each.
    (item,) = _parse(
        _edge("e1", speed="7.25", waiting="12.00", occupancy="4.50", entered=3, departed=1)
    )
    assert (item.edge_id, item.mean_speed_mps) == ("e1", 7.25)
    assert (item.mean_waiting_time_seconds, item.occupancy_percent) == (3.0, 4.5)


def test_edges_are_sorted_and_the_bytes_are_a_valid_edge_metrics_document() -> None:
    figures = _parse(_edge("b"), _edge("-a#1"), _edge("a"))
    assert [f.edge_id for f in figures] == ["-a#1", "a", "b"]
    data = edge_metrics_bytes(NET, figures)
    assert data.endswith(b"\n")
    parsed = parse_contract("EdgeMetrics", json.loads(data))
    assert parsed.ok
    assert edge_metrics_bytes(NET, list(reversed(figures))) != data  # input order is the caller's
    assert edge_metrics_bytes(NET, figures) == data  # same figures, same bytes


def test_an_edge_nobody_drove_on_is_absent_not_zero() -> None:
    assert [f.edge_id for f in _parse(_edge("used"))] == ["used"]
    assert _parse() == []
    empty = parse_contract("EdgeMetrics", json.loads(edge_metrics_bytes(NET, [])))
    assert empty.ok


def test_occupancy_and_speed_are_capped_at_the_contract_maximum() -> None:
    (item,) = _parse(_edge("e", speed="250.00", occupancy="140.00"))
    assert item.occupancy_percent == MAX_OCCUPANCY_PERCENT
    assert item.mean_speed_mps == MAX_SPEED_MPS


@pytest.mark.parametrize(
    "edges",
    [
        ['<edge id="e" sampledSeconds="1.00"/>'],  # attributes missing
        [_edge("e", speed="nan")],
        [_edge("e", speed="-1.00")],
        [_edge("dup"), _edge("dup")],
        ['<edge id="" sampledSeconds="1.00"/>'],
    ],
)
def test_a_malformed_edgedata_is_output_inconsistent(edges: list[str]) -> None:
    with pytest.raises(RunnerFailure) as caught:
        _parse(*edges)
    assert caught.value.exit_code == RunnerExit.SUMO_ERROR
    assert caught.value.detail_code == "OUTPUT_INCONSISTENT"


def test_a_second_interval_or_a_doctype_is_refused() -> None:
    two = b"<meandata><interval/><interval/></meandata>"
    with pytest.raises(RunnerFailure):
        parse_edgedata(two)
    with pytest.raises(RunnerFailure):
        parse_edgedata(b'<!DOCTYPE x [<!ENTITY a "b">]><meandata/>')
    with pytest.raises(RunnerFailure):
        parse_edgedata(b"<meandata>")


def test_an_edge_id_outside_the_contract_pattern_fails_the_document() -> None:
    figures = _parse(_edge("has space"))
    with pytest.raises(RunnerFailure):
        edge_metrics_bytes(NET, figures)


_number = st.integers(min_value=0, max_value=10_000_000).map(lambda n: f"{n / 100:.2f}")


@given(
    st.dictionaries(
        st.text(st.sampled_from("abcXYZ019-_#.:"), min_size=1, max_size=12).filter(
            lambda s: not s.startswith(":")
        ),
        st.tuples(_number, _number, _number, st.integers(0, 50), st.integers(0, 50)),
        max_size=40,
    ),
    st.randoms(use_true_random=False),
)
def test_property_edge_metrics_are_order_independent_and_contract_valid(
    rows: dict[str, tuple[str, str, str, int, int]], rnd: Any
) -> None:
    """For all edgeData documents: the output validates as EdgeMetrics, edges are sorted by id,
    and the bytes do not depend on the order SUMO wrote the edges in."""
    edges = [
        _edge(i, speed=s, waiting=w, occupancy=o, entered=e, departed=d)
        for i, (s, w, o, e, d) in rows.items()
    ]
    shuffled = list(edges)
    rnd.shuffle(shuffled)
    first, second = _parse(*edges), _parse(*shuffled)
    assert [f.edge_id for f in first] == sorted(rows)
    data = edge_metrics_bytes(NET, first)
    assert data == edge_metrics_bytes(NET, second)
    assert parse_contract("EdgeMetrics", json.loads(data)).ok


def test_the_edgedata_definition_is_constant_and_excludes_empty_edges() -> None:
    first = edgedata_additional()
    assert first == edgedata_additional()
    text = first.decode()
    assert f'file="{EDGEDATA_OUTPUT_FILE}"' in text and 'excludeEmpty="true"' in text
    assert "period" not in text  # one interval for the whole run
    assert EDGEDATA_ADD_FILE.endswith(".add.xml")


def test_the_manifest_carries_trajectory_chunks_and_the_edge_metrics_key() -> None:
    inputs = _inputs(duration=3600)
    keys = OutputKeys(PROJECT, RUN)
    edge_key = keys.output("edge-metrics.json")
    manifest = _build(
        inputs,
        chunks=2,
        trajectory_chunks=[(25, 1800), (1800, 3600)],
        edge_metrics_key=edge_key,
    )
    assert manifest.edge_metrics_key == edge_key
    assert [c.chunk_index for c in manifest.trajectory_chunks] == [1, 2]
    assert manifest.trajectory_chunks[-1].end_sim_time_seconds == 3600


def test_a_last_chunk_end_past_the_duration_is_rejected_by_the_contract() -> None:
    from simtj_runner.manifest import ManifestError

    with pytest.raises(ManifestError):
        _build(_inputs(duration=3600), chunks=1, trajectory_chunks=[(25, 3601)])
