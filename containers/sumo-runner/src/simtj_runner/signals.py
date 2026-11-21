"""Signal states from SUMO's ``tls-states.xml`` (3d-sumo-scene design "Runner", Requirement 6).

``iter_tls_states`` streams the output SUMO writes for the ``SaveTLSStates`` timed event of
``tls-states.add.xml`` (one row per traffic light per step). ``decimate`` keeps, per traffic
light, the first row and every row whose state differs from the last kept one. ``chunk_signals``
cuts the change lists into ``SignalStateChunk`` windows, writes the state in force at the start of
each window as its ``initial``, gives every traffic light one entry in every chunk, and halves a
window that exceeds the bounds. ``signal_chunk_object`` validates a chunk against the contract and
returns its key and deterministic gzip bytes.

Pure and I/O-free except ``signalized_links`` and ``iter_tls_states``, which read files the
runner itself produced. A traffic light is a ``tlLogic`` of the candidate network: its ``tlsId``
is the ``tlLogic`` id (a joined traffic light covers several junctions) and its link count is the
length of the first phase state. SUMO local x/y never appears here.
"""

from __future__ import annotations

import bisect
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final, NamedTuple
from xml.etree import ElementTree as ET  # noqa: S405 - tls-states.xml is written by our own sumo run

import sumolib
from simtj_contracts import parse_contract, signal_state_chunk_key
from simtj_contracts._generated.constants import (
    CONNECTION_STATES,
    MAX_SIGNAL_CHANGES_PER_CHUNK,
    MAX_SIGNAL_CHUNK_BYTES,
    MAX_SIGNAL_STATE_KEYS,
    MAX_SIGNALS_PER_CHUNK,
    MAX_TLS_LINK_COUNT,
    SIGNAL_CHUNK_SECONDS,
)
from simtj_contracts.canonical_json import canonical_json

from simtj_runner.outputs import deterministic_gzip

SCHEMA_VERSION: Final[str] = "1.0.0"
_STATE_CHARACTERS: Final[frozenset[str]] = frozenset(CONNECTION_STATES)


class SignalOutputError(ValueError):
    """The signal output is missing, empty, unparsable or inconsistent with the network
    (``SIGNAL_OUTPUT_INVALID``). No value is echoed."""


class SignalExportTooLarge(ValueError):  # noqa: N818 - mirrors the detail code
    """A window of one step still exceeds the bounds (``SIGNAL_EXPORT_TOO_LARGE``)."""


class TlsRow(NamedTuple):
    time: float
    tls_id: str
    state: str


# One decimated entry: the state that holds from ``time`` until the next entry.
SignalChanges = list[tuple[float, str]]


@dataclass(frozen=True)
class SignalBounds:
    """The limits of one chunk. Defaults are the contract constants (A-04)."""

    max_signals: int = MAX_SIGNALS_PER_CHUNK
    max_changes: int = MAX_SIGNAL_CHANGES_PER_CHUNK
    max_bytes: int = MAX_SIGNAL_CHUNK_BYTES
    max_chunks: int = MAX_SIGNAL_STATE_KEYS


DEFAULT_BOUNDS: Final[SignalBounds] = SignalBounds()


@dataclass(frozen=True)
class SignalArtifact:
    """One uploadable chunk: its key, deterministic gzip bytes and window."""

    key: str
    body: bytes
    chunk_index: int
    start_seconds: int | float
    end_seconds: int | float
    change_count: int


def signalized_links(net_path: Path) -> dict[str, int]:
    """``{tlsId: link count}`` of the traffic lights of ``net_path``, read with ``sumolib``.

    The first ``tlLogic`` of an id gives the link count (the length of its first phase state).
    A network with no ``tlLogic`` gives ``{}``.
    """
    links: dict[str, int] = {}
    try:
        for logic in sumolib.xml.parse(str(net_path), "tlLogic"):
            if logic.id in links:
                continue
            phases = logic.phase or []
            count = len(phases[0].state) if phases else 0
            if not 1 <= count <= MAX_TLS_LINK_COUNT:
                raise SignalOutputError("traffic light has no usable state length")
            links[logic.id] = count
    except ET.ParseError:
        raise SignalOutputError("network is not valid XML") from None
    return links


def iter_tls_states(path: Path) -> Iterator[TlsRow]:
    """Stream the ``tlsState`` rows of ``tls-states.xml``. Memory stays bounded: every element
    is cleared as it closes. A missing file or a row that cannot be read raises
    ``SignalOutputError``."""
    try:
        context = ET.iterparse(path, events=("start", "end"))  # noqa: S314
        root: ET.Element | None = None
        for event, element in context:
            if event == "start":
                if root is None:
                    root = element
                continue
            if element.tag != "tlsState":
                continue
            row = TlsRow(
                float(element.attrib["time"]),
                element.attrib["id"],
                element.attrib["state"],
            )
            element.clear()
            if root is not None:
                root.clear()
            yield row
    except (OSError, ET.ParseError, KeyError, ValueError):
        raise SignalOutputError("signal output cannot be read") from None


def decimate(rows: Iterable[TlsRow], *, signals: Mapping[str, int]) -> dict[str, SignalChanges]:
    """The change list of every traffic light in ``signals`` (``{tlsId: link count}``).

    Per traffic light the first row (which must be at time 0) is the initial state and every later
    row whose state differs from the last kept state is a change; the result never holds two
    equal states in a row, and never more entries than rows. A row for an unknown traffic light,
    a state of the wrong length or with an unknown character, a time that does not increase, or a
    traffic light without any row raises ``SignalOutputError``.
    """
    kept: dict[str, SignalChanges] = {}
    last_time: dict[str, float] = {}
    for row in rows:
        link_count = signals.get(row.tls_id)
        if link_count is None or len(row.state) != link_count:
            raise SignalOutputError("row does not match the network")
        if not set(row.state) <= _STATE_CHARACTERS or not row.time >= 0:
            raise SignalOutputError("row has an invalid time or state")
        entries = kept.get(row.tls_id)
        if entries is None:
            if row.time != 0:
                raise SignalOutputError("a traffic light has no state at time 0")
            kept[row.tls_id] = [(row.time, row.state)]
        else:
            if row.time <= last_time[row.tls_id]:
                raise SignalOutputError("row times do not increase")
            if row.state != entries[-1][1]:
                entries.append((row.time, row.state))
        last_time[row.tls_id] = row.time
    if set(signals) - set(kept):
        raise SignalOutputError("a traffic light has no rows")
    return kept


def _time_value(value: float) -> int | float:
    return int(value) if value == int(value) else round(value, 2)


def _window_chunk(
    changes: Mapping[str, SignalChanges],
    times: Mapping[str, list[float]],
    *,
    start: int,
    end: int,
) -> dict[str, Any]:
    """The chunk body (without identity fields) for the window ``(start, end]``."""
    signals: list[dict[str, Any]] = []
    for tls_id in sorted(changes):
        entries = changes[tls_id]
        at = times[tls_id]
        first = bisect.bisect_right(at, start) - 1  # the entry in force at ``start``
        last = bisect.bisect_right(at, end)
        initial = entries[first][1]
        signals.append(
            {
                "tlsId": tls_id,
                "linkCount": len(initial),
                "initial": initial,
                "changes": [
                    {"t": _time_value(entries[k][0]), "state": entries[k][1]}
                    for k in range(first + 1, last)
                ],
            }
        )
    return {"startSeconds": start, "endSeconds": end, "signals": signals}


def _too_large(body: Mapping[str, Any], identity: Mapping[str, Any], bounds: SignalBounds) -> bool:
    """Whether the whole document (identity fields included, uncompressed) is over a bound."""
    if any(len(signal["changes"]) > bounds.max_changes for signal in body["signals"]):
        return True
    return len(canonical_json({**identity, **body})) + 1 > bounds.max_bytes


def chunk_signals(
    changes: Mapping[str, SignalChanges],
    *,
    run_id: str,
    network_revision_id: str,
    duration_seconds: int,
    chunk_seconds: int = SIGNAL_CHUNK_SECONDS,
    bounds: SignalBounds = DEFAULT_BOUNDS,
) -> list[dict[str, Any]]:
    """``SignalStateChunk`` documents (camelCase wire form) covering ``(0, duration_seconds]``.

    Windows are ``chunk_seconds`` long (the last one ends at ``duration_seconds``), numbered from
    1 in time order. A traffic light's ``initial`` is the state in force at the window start and
    its ``changes`` are the entries in ``(start, end]``. A window over the bounds is halved until
    each half fits; a window of one second that still exceeds them raises ``SignalExportTooLarge``,
    as does more than ``bounds.max_signals`` traffic lights or ``bounds.max_chunks`` chunks. No
    traffic light gives no chunk.
    """
    if chunk_seconds < 1 or duration_seconds < 1:
        raise SignalOutputError("window sizes must be positive")
    if not changes:
        return []
    if len(changes) > bounds.max_signals:
        raise SignalExportTooLarge("too many traffic lights for one chunk")
    times = {tls_id: [t for t, _state in entries] for tls_id, entries in changes.items()}
    identity = {
        "schemaVersion": SCHEMA_VERSION,
        "runId": run_id,
        "networkRevisionId": network_revision_id,
        "chunkIndex": bounds.max_chunks,  # the widest index, so the measure is an upper bound
    }
    bodies: list[dict[str, Any]] = []

    def emit(start: int, end: int) -> None:
        body = _window_chunk(changes, times, start=start, end=end)
        if not _too_large(body, identity, bounds):
            bodies.append(body)
            return
        if end - start < 2:
            raise SignalExportTooLarge("a one-second window exceeds the bounds")
        middle = start + (end - start) // 2
        emit(start, middle)
        emit(middle, end)

    for start in range(0, duration_seconds, chunk_seconds):
        emit(start, min(start + chunk_seconds, duration_seconds))
        if len(bodies) > bounds.max_chunks:
            raise SignalExportTooLarge("too many chunks")
    return [
        {
            "schemaVersion": SCHEMA_VERSION,
            "runId": run_id,
            "networkRevisionId": network_revision_id,
            "chunkIndex": index,
            **body,
        }
        for index, body in enumerate(bodies, start=1)
    ]


def chunk_bytes(chunk: Mapping[str, Any]) -> bytes:
    """``canonical_json(chunk) + "\\n"``, validated against ``SignalStateChunk`` first."""
    if not parse_contract("SignalStateChunk", dict(chunk)).ok:
        raise SignalOutputError("chunk does not satisfy the SignalStateChunk contract")
    return (canonical_json(dict(chunk)) + "\n").encode("utf-8")


def signal_chunk_object(chunk: Mapping[str, Any], project_id: str) -> SignalArtifact:
    """The key and deterministic gzip bytes (fixed header: no name, ``mtime`` 0) of one chunk."""
    body = deterministic_gzip(chunk_bytes(chunk))
    return SignalArtifact(
        key=signal_state_chunk_key(
            project_id=project_id, run_id=chunk["runId"], chunk_index=chunk["chunkIndex"]
        ),
        body=body,
        chunk_index=chunk["chunkIndex"],
        start_seconds=chunk["startSeconds"],
        end_seconds=chunk["endSeconds"],
        change_count=sum(len(signal["changes"]) for signal in chunk["signals"]),
    )


def export_signals(
    states_path: Path,
    *,
    signals: Mapping[str, int],
    run_id: str,
    network_revision_id: str,
    project_id: str,
    duration_seconds: int,
    chunk_seconds: int = SIGNAL_CHUNK_SECONDS,
    bounds: SignalBounds = DEFAULT_BOUNDS,
) -> list[SignalArtifact]:
    """Parse, decimate, chunk and encode the output of one run. ``signals`` must not be empty:
    a network with traffic lights and an empty or missing output is ``SignalOutputError``."""
    if not signals:
        raise SignalOutputError("no traffic lights to export")
    last_row_time = 0.0

    def rows() -> Iterator[TlsRow]:
        nonlocal last_row_time
        for row in iter_tls_states(states_path):
            last_row_time = max(last_row_time, row.time)
            yield row

    changes = decimate(rows(), signals=signals)
    # The simulation may end before ``duration_seconds`` (nothing left to depart); the chunks cover
    # only the simulated seconds, never a state SUMO did not write (each row holds one step).
    covered = min(duration_seconds, int(last_row_time) + 1)
    chunks = chunk_signals(
        changes,
        run_id=run_id,
        network_revision_id=network_revision_id,
        duration_seconds=covered,
        chunk_seconds=chunk_seconds,
        bounds=bounds,
    )
    return [signal_chunk_object(chunk, project_id) for chunk in chunks]
