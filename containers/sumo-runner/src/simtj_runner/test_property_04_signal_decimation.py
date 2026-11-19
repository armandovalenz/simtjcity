"""Feature: 3d-sumo-scene, Property 4: Signal decimation and chunking reproduce SUMO's states
exactly

For any sequence of ``(time, tlsId, state)`` rows over several signals (states over ``rGgyuo``,
times from 0 in steps of 1 second, constant ``linkCount`` per signal) and any ``chunk_seconds``,
``decimate`` followed by ``chunk_signals`` yields chunks such that, for every signal and every
input time, the state from ``initial`` plus the changes of the chunk containing that time equals
the input state at that time; no change has a state equal to the previous state of its signal;
the number of changes is at most the number of input rows; and every chunk holds exactly one entry
for every signal.

Validates: Requirements 6.3, 6.4, 6.9, 6.10, 6.11
"""

from __future__ import annotations

from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import parse_contract

from simtj_runner.signals import SignalBounds, TlsRow, chunk_signals, decimate

STATES = "rGgyuo"


@st.composite
def _scenarios(draw: st.DrawFn) -> tuple[dict[str, list[str]], int, int, int]:
    """``({tlsId: [state per second]}, seconds, chunk_seconds, max_changes)``."""
    seconds = draw(st.integers(1, 40))
    names = draw(st.lists(st.sampled_from(["a", "b", "c", "j1", "j2"]), min_size=1, unique=True))
    link_counts = {name: draw(st.integers(1, 3)) for name in names}
    states = {
        name: [
            "".join(draw(st.lists(st.sampled_from(STATES), min_size=n, max_size=n)))
            for _second in range(seconds)
        ]
        for name, n in link_counts.items()
    }
    # a hold-biased sequence gives long runs as well as flips
    for per_second in states.values():
        for t in range(1, seconds):
            if draw(st.booleans()):
                per_second[t] = per_second[t - 1]
    return states, seconds, draw(st.integers(1, 45)), draw(st.integers(1, 6))


def _state_from_chunk(signal: dict[str, Any], time: int) -> str:
    state = signal["initial"]
    for change in signal["changes"]:
        if change["t"] <= time:
            state = change["state"]
    return state


@given(_scenarios())
def test_property_04_signal_decimation_and_chunking_reproduce_sumos_states(
    scenario: tuple[dict[str, list[str]], int, int, int],
) -> None:
    states, seconds, chunk_seconds, max_changes = scenario
    rows = [
        TlsRow(float(t), name, states[name][t]) for t in range(seconds) for name in sorted(states)
    ]
    link_counts = {name: len(per_second[0]) for name, per_second in states.items()}

    changes = decimate(rows, signals=link_counts)
    for entries in changes.values():
        kept = [state for _time, state in entries]
        assert all(a != b for a, b in zip(kept, kept[1:], strict=False))  # 6.11: no repeats
    assert sum(len(entries) for entries in changes.values()) <= len(rows)  # 6.11: not more rows

    chunks = chunk_signals(
        changes,
        run_id="run-property",
        network_revision_id="net-property",
        duration_seconds=seconds,
        chunk_seconds=chunk_seconds,
        bounds=SignalBounds(max_changes=max_changes),
    )
    assert chunks
    for chunk in chunks:
        assert parse_contract("SignalStateChunk", chunk).ok
        assert sorted(s["tlsId"] for s in chunk["signals"]) == sorted(states)  # 6.9
        assert all(len(s["changes"]) <= max_changes for s in chunk["signals"])
    assert [c["chunkIndex"] for c in chunks] == list(range(1, len(chunks) + 1))
    assert chunks[0]["startSeconds"] == 0 and chunks[-1]["endSeconds"] == seconds
    assert all(
        a["endSeconds"] == b["startSeconds"] for a, b in zip(chunks, chunks[1:], strict=False)
    )

    for time in range(seconds):  # 6.3, 6.4, 6.10: replaying a chunk gives SUMO's state
        covering = [c for c in chunks if c["startSeconds"] <= time <= c["endSeconds"]]
        assert covering
        for chunk in covering:
            for signal in chunk["signals"]:
                assert _state_from_chunk(signal, time) == states[signal["tlsId"]][time]
