"""Signal parse, decimate, chunk and encode (3d-sumo-scene task 3.2; Requirement 6.3 to 6.9)."""

from __future__ import annotations

import gzip
import json
from pathlib import Path

import pytest

from simtj_runner.signals import (
    SignalBounds,
    SignalExportTooLarge,
    SignalOutputError,
    TlsRow,
    chunk_signals,
    decimate,
    export_signals,
    iter_tls_states,
    signal_chunk_object,
    signalized_links,
)

RUN = "run-signals"
NET = "net-signals"
PROJECT = "prj-signals"


def _states_file(path: Path, rows: list[tuple[str, str, str]]) -> Path:
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', "<!-- generated -->", "<tlsStates>"]
    lines += [
        f'    <tlsState time="{t}" id="{i}" programID="0" phase="0" state="{s}"/>'
        for t, i, s in rows
    ]
    lines.append("</tlsStates>")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def _rows(per_signal: dict[str, str], seconds: int) -> list[TlsRow]:
    """One row per second per signal; the state of signal ``a`` at ``t`` is ``per_signal[a][t]``
    (a string of one letter per second, a one-link signal)."""
    return [
        TlsRow(float(t), name, states[t])
        for t in range(seconds)
        for name, states in sorted(per_signal.items())
    ]  # noqa: E501


def test_iter_tls_states_streams_rows(tmp_path: Path) -> None:
    path = _states_file(tmp_path / "t.xml", [("0.00", "j1", "Gr"), ("1.00", "j1", "yr")])
    assert list(iter_tls_states(path)) == [TlsRow(0.0, "j1", "Gr"), TlsRow(1.0, "j1", "yr")]


@pytest.mark.parametrize("content", ["", "<tlsStates><tlsState time='0'/></tlsStates>", "<a>"])
def test_iter_tls_states_rejects_unreadable_output(tmp_path: Path, content: str) -> None:
    path = tmp_path / "t.xml"
    path.write_text(content, encoding="utf-8")
    with pytest.raises(SignalOutputError):
        list(iter_tls_states(path))


def test_iter_tls_states_rejects_a_missing_file(tmp_path: Path) -> None:
    with pytest.raises(SignalOutputError):
        list(iter_tls_states(tmp_path / "absent.xml"))


def test_decimate_keeps_the_initial_state_and_drops_repeats() -> None:
    rows = _rows({"a": "GGGrrG"}, 6)
    assert decimate(rows, signals={"a": 1}) == {"a": [(0.0, "G"), (3.0, "r"), (5.0, "G")]}


def test_decimate_keeps_the_initial_state_when_nothing_ever_changes() -> None:
    assert decimate(_rows({"a": "rrr"}, 3), signals={"a": 1}) == {"a": [(0.0, "r")]}


@pytest.mark.parametrize(
    "rows",
    [
        [TlsRow(0.0, "unknown", "G")],
        [TlsRow(0.0, "a", "GG")],
        [TlsRow(0.0, "a", "X")],
        [TlsRow(1.0, "a", "G")],
        [TlsRow(0.0, "a", "G"), TlsRow(0.0, "a", "r")],
        [TlsRow(0.0, "a", "G"), TlsRow(2.0, "a", "r"), TlsRow(1.0, "a", "G")],
        [],
    ],
)
def test_decimate_rejects_output_that_does_not_match_the_network(rows: list[TlsRow]) -> None:
    with pytest.raises(SignalOutputError):
        decimate(rows, signals={"a": 1})


def test_decimate_rejects_a_signal_without_rows() -> None:
    with pytest.raises(SignalOutputError):
        decimate([TlsRow(0.0, "a", "G")], signals={"a": 1, "b": 1})


def _two_signals() -> dict[str, list[tuple[float, str]]]:
    # a changes at 600 (a chunk boundary) and 700; b never changes.
    return {"a": [(0.0, "G"), (600.0, "r"), (700.0, "G")], "b": [(0.0, "rG")]}


def test_a_change_at_a_chunk_boundary_ends_one_chunk_and_starts_the_next() -> None:
    chunks = chunk_signals(
        _two_signals(),
        run_id=RUN,
        network_revision_id=NET,
        duration_seconds=1200,
        chunk_seconds=600,
    )
    assert [(c["chunkIndex"], c["startSeconds"], c["endSeconds"]) for c in chunks] == [
        (1, 0, 600),
        (2, 600, 1200),
    ]
    first, second = ({s["tlsId"]: s for s in c["signals"]} for c in chunks)
    assert first["a"]["initial"] == "G"
    assert first["a"]["changes"] == [{"t": 600, "state": "r"}]  # (start, end] holds t = 600
    assert second["a"]["initial"] == "r"  # the state in force at its start
    assert second["a"]["changes"] == [{"t": 700, "state": "G"}]
    assert first["b"] == {"tlsId": "b", "linkCount": 2, "initial": "rG", "changes": []}
    assert second["b"]["initial"] == "rG" and second["b"]["changes"] == []


def test_every_chunk_has_one_entry_per_signalized_junction() -> None:
    chunks = chunk_signals(
        _two_signals(),
        run_id=RUN,
        network_revision_id=NET,
        duration_seconds=1500,
        chunk_seconds=600,
    )
    assert [c["endSeconds"] for c in chunks] == [600, 1200, 1500]
    assert all([s["tlsId"] for s in c["signals"]] == ["a", "b"] for c in chunks)


def test_no_signalized_junction_writes_no_chunk() -> None:
    assert chunk_signals({}, run_id=RUN, network_revision_id=NET, duration_seconds=600) == []
    with pytest.raises(SignalOutputError):
        export_signals(
            Path("unused.xml"),
            signals={},
            run_id=RUN,
            network_revision_id=NET,
            project_id=PROJECT,
            duration_seconds=600,
        )


def test_an_empty_output_with_signalized_junctions_fails(tmp_path: Path) -> None:
    path = _states_file(tmp_path / "t.xml", [])
    with pytest.raises(SignalOutputError):
        export_signals(
            path,
            signals={"a": 1},
            run_id=RUN,
            network_revision_id=NET,
            project_id=PROJECT,
            duration_seconds=60,
        )


def test_a_window_over_the_bounds_is_halved_until_it_fits() -> None:
    flips = [(float(t), "G" if t % 2 == 0 else "r") for t in range(0, 40)]
    chunks = chunk_signals(
        {"a": flips},
        run_id=RUN,
        network_revision_id=NET,
        duration_seconds=40,
        chunk_seconds=40,
        bounds=SignalBounds(max_changes=10),
    )
    assert [(c["startSeconds"], c["endSeconds"]) for c in chunks] == [
        (0, 10), (10, 20), (20, 30), (30, 40),
    ]  # fmt: skip
    assert [c["chunkIndex"] for c in chunks] == [1, 2, 3, 4]
    assert all(len(c["signals"][0]["changes"]) <= 10 for c in chunks)


def test_a_one_second_window_over_the_bounds_fails_as_too_large() -> None:
    with pytest.raises(SignalExportTooLarge):
        chunk_signals(
            {"a": [(0.0, "G"), (1.0, "r")]},
            run_id=RUN,
            network_revision_id=NET,
            duration_seconds=4,
            chunk_seconds=4,
            bounds=SignalBounds(max_changes=0),
        )


def test_too_many_signals_or_chunks_fail_as_too_large() -> None:
    changes = {"a": [(0.0, "G")], "b": [(0.0, "G")]}
    with pytest.raises(SignalExportTooLarge):
        chunk_signals(
            changes, run_id=RUN, network_revision_id=NET, duration_seconds=10,
            bounds=SignalBounds(max_signals=1),
        )  # fmt: skip
    with pytest.raises(SignalExportTooLarge):
        chunk_signals(
            changes, run_id=RUN, network_revision_id=NET, duration_seconds=10, chunk_seconds=1,
            bounds=SignalBounds(max_chunks=3),
        )  # fmt: skip


def test_a_byte_bound_halves_the_window() -> None:
    flips = {"a": [(float(t), "G" if t % 2 == 0 else "r") for t in range(60)]}
    whole = chunk_signals(flips, run_id=RUN, network_revision_id=NET, duration_seconds=60)
    assert len(whole) == 1
    size = len(json.dumps(whole[0], separators=(",", ":")))
    split = chunk_signals(
        flips, run_id=RUN, network_revision_id=NET, duration_seconds=60,
        bounds=SignalBounds(max_bytes=size - 50),
    )  # fmt: skip
    assert len(split) > 1


def test_the_chunk_object_is_a_valid_deterministic_gzip() -> None:
    (chunk,) = chunk_signals(
        _two_signals(), run_id=RUN, network_revision_id=NET, duration_seconds=600, chunk_seconds=600
    )
    first = signal_chunk_object(chunk, PROJECT)
    second = signal_chunk_object(chunk, PROJECT)
    assert first == second
    assert first.key == f"projects/{PROJECT}/runs/{RUN}/outputs/signal-states-0001.json.gz"
    assert first.body[4:8] == b"\x00\x00\x00\x00"  # gzip mtime 0
    assert json.loads(gzip.decompress(first.body)) == chunk
    assert first.change_count == 1


def test_an_invalid_chunk_is_refused_before_it_is_encoded() -> None:
    (chunk,) = chunk_signals(
        _two_signals(), run_id=RUN, network_revision_id=NET, duration_seconds=600, chunk_seconds=600
    )
    chunk["signals"][0]["initial"] = "GG"  # not linkCount characters
    with pytest.raises(SignalOutputError):
        signal_chunk_object(chunk, PROJECT)


def test_signalized_links_reads_the_tl_logics_of_a_network(tmp_path: Path) -> None:
    net = tmp_path / "n.net.xml"
    net.write_text(
        '<net><tlLogic id="t1" type="static" programID="0" offset="0">'
        '<phase duration="30" state="GGrr"/><phase duration="5" state="yyrr"/></tlLogic>'
        '<tlLogic id="t2" type="static" programID="0" offset="0">'
        '<phase duration="30" state="Gr"/></tlLogic></net>',
        encoding="utf-8",
    )
    assert signalized_links(net) == {"t1": 4, "t2": 2}
    empty = tmp_path / "e.net.xml"
    empty.write_text("<net></net>", encoding="utf-8")
    assert signalized_links(empty) == {}


def test_export_signals_end_to_end_from_a_file(tmp_path: Path) -> None:
    rows = [(f"{t}.00", "a", "G" if t < 3 else "r") for t in range(6)]
    path = _states_file(tmp_path / "t.xml", rows)
    artifacts = export_signals(
        path,
        signals={"a": 1},
        run_id=RUN,
        network_revision_id=NET,
        project_id=PROJECT,
        duration_seconds=6,
    )
    assert [(a.chunk_index, a.start_seconds, a.end_seconds, a.change_count) for a in artifacts] == [
        (1, 0, 6, 1)
    ]
