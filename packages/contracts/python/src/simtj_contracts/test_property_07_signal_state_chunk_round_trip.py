"""Feature: 3d-sumo-scene, Property 7: SignalStateChunk round trip and decode preservation.

Contract half (task 1.4): serializing a valid SignalStateChunk to canonical JSON, parsing it in
TypeScript, serializing again and parsing in Python gives an equal value. The TypeScript side is
the committed TS-written corpus ``fixtures/parity/ts/corpus-SignalStateChunk.jsonl.gz`` (written
from ``signalStateChunkArbitrary``, parsed and canonicalized by TypeScript); this test parses every
line in Python and requires the Python canonical form to equal the TS-written bytes. A Hypothesis
property over ``strategies.signal_state_chunks`` checks the Python-built documents the same way.
The decode-preservation half is ``@simtj/playback`` task 7.12.

Validates: Requirements 5.9
"""

import gzip

from hypothesis import given

from simtj_contracts import strategies as strat
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import load_json, parse_contract, to_wire

_CORPUS = FIXTURES_DIR / "parity" / "ts" / "corpus-SignalStateChunk.jsonl.gz"


def _round_trip(raw: str) -> None:
    wire = load_json(raw)
    result = parse_contract("SignalStateChunk", wire)
    assert result.ok, result.issues
    assert result.value is not None
    again = canonical_json(to_wire(result.value))
    assert again == canonical_json(wire)
    second = parse_contract("SignalStateChunk", load_json(again))
    assert second.ok
    assert second.value == result.value


def test_property_07_ts_written_corpus_round_trips_in_python() -> None:
    """Property 7 (TS to Python): each TS-written chunk parses in Python, re-serializes equal."""
    lines = [
        line for line in gzip.decompress(_CORPUS.read_bytes()).decode("utf-8").splitlines() if line
    ]
    assert lines, "the TS corpus of SignalStateChunk is empty"
    for line in lines:
        _round_trip(line)


@given(strat.signal_state_chunks())
def test_property_07_python_built_chunks_round_trip(wire: dict[str, object]) -> None:
    """Property 7 (Python): a valid chunk parses, serializes canonically and re-parses equal."""
    _round_trip(canonical_json(wire))
