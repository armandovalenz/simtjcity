"""Python parity artifact writer (design "Parity artifacts", tasks 16.1, 16.2).

The Python-side counterpart of ``src/tools/parity.ts``. ``src/tools/generate.ts`` spawns
this module through ``uv run --frozen python -m simtj_contracts.tools.gen_parity`` after it
has generated the Pydantic models, and ``check:generated`` (task 16.3) regenerates the output
into a temporary tree and compares it byte-for-byte. Every value is therefore produced
deterministically:

- the Hypothesis strategies draw with ``derandomize=True`` and ``database=None`` (design
  table), so the same ``max_examples`` draws the same documents on every machine and run;
- each ``.jsonl.gz`` is one JSON object per line, keys sorted at every depth, compact
  separators, LF line endings with a trailing LF, gzipped with ``mtime`` 0 and a fixed
  compression level so the bytes do not depend on the clock or the zlib build.

It writes the two Python-written files of the design "Parity artifacts" table:

- ``py/corpus-<Contract>.jsonl.gz`` — 200 valid Hypothesis documents for each D-14-era
  Contract whose Python Hypothesis strategy lives here (``ProjectDeletionRecord`` and
  ``EvaluationReportList``; design line "Python properties with their own Hypothesis
  strategies"). TS Property 4 accepts each document and checks ``canonicalJson(value)``
  equals ``canonicalJson(input)`` (24.53, 17.5).
- ``py/project-deletion-candidates.jsonl.gz`` — 200 candidates from the Property 50 strategy,
  each paired with the Python ``parse_contract`` decision (``accepted``, ``code``, ``paths``).
  TS Property 52 asserts ``parseContract`` returns the same decision (26.19).

The shared Hypothesis strategies this module exports are the ones the earlier Python property
tests noted "do not exist yet (created in task 16)": the valid deletion-record and
report-list generators (Property 56), the operation-list generators (Property 44/48) and the
deletion-record candidate generator (Property 50). Those tests keep their own local copies,
per task 16.2; this module is the single place a later test can import them from.

This module follows R-11: it never calls ``json.loads``. It only writes JSON
(``json.dumps``) and reads values from the imported package.
"""

from __future__ import annotations

import argparse
import gzip
import json
import sys
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

from hypothesis import Phase, given, settings
from hypothesis import strategies as st

from simtj_contracts._generated.constants import (
    ERROR_CODE_TABLE,
    ERROR_CODES,
    MAX_EVALUATION_REPORTS_PAGE,
    PLANNING_GOALS,
    PLANNING_LOCALES,
    PROJECT_DELETION_RECORD_RETENTION_SECONDS,
    PROJECT_DELETION_STATUSES,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import parse_contract, to_wire

# ---------------------------------------------------------------------------
# Output location and sample count
# ---------------------------------------------------------------------------

#: The package root (parent of ``fixtures/``), the default output base.
PACKAGE_ROOT: Final = FIXTURES_DIR.parent

#: The Python-written parity artifacts directory under the default (committed) output base.
PY_PARITY_DIR: Final = FIXTURES_DIR / "parity" / "py"


def _parity_dir(out_base: Path) -> Path:
    """The ``fixtures/parity/py`` directory under ``out_base``.

    ``generate.ts`` passes a staging directory as ``out_base`` so artifacts land in the
    staging tree and are installed into the committed tree only when every step succeeded.
    """
    return out_base / "fixtures" / "parity" / "py"


#: Number of Hypothesis examples per sampled corpus (design "Parity artifacts").
SAMPLE_COUNT: Final = 200

JsonValue = Any

_UUID = "0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b"
_CORRELATION_ID = "1c7f2d4f-7b5f-4e3c-8a2b-3d4e5f6a7b8c"
_PROJECT_ID = "prj-zona-rio"

# Instants kept well inside the UtcTimestamp range so every derived expiresAt stays within
# 0..MAX_EPOCH_SECONDS. Milliseconds are drawn too, so the floor-to-seconds step of RF-34 /
# 26.11 is exercised. Mirrors the bounds in the local Property 50 and 56 tests.
_STARTED_MIN_MILLIS: Final = int(datetime(1970, 1, 2, tzinfo=UTC).timestamp() * 1_000)
_STARTED_MAX_MILLIS: Final = int(datetime(3000, 1, 1, tzinfo=UTC).timestamp() * 1_000)


# ---------------------------------------------------------------------------
# Deterministic bulk sampling
# ---------------------------------------------------------------------------


def sample(strategy: st.SearchStrategy[Any], count: int, *, label: str) -> list[Any]:
    """Draws exactly ``count`` deterministic examples from ``strategy`` (design table).

    Hypothesis has no public "draw N" helper, so the draws run through a throw-away ``@given``
    function in the generation phase only, with ``derandomize=True`` and ``database=None`` so
    the seed is fixed and no cached example leaks in. ``derandomize`` seeds from the wrapped
    function's qualified name, so ``label`` is set as that name to keep each corpus's seed
    stable and distinct; changing a label changes the committed bytes.
    """
    drawn: list[Any] = []

    @settings(
        max_examples=count,
        derandomize=True,
        database=None,
        deadline=None,
        phases=(Phase.generate,),
    )
    @given(strategy)
    def collect(value: Any) -> None:
        drawn.append(value)

    collect.__name__ = label
    collect.__qualname__ = label
    collect()
    return drawn


# ---------------------------------------------------------------------------
# JSON Lines + gzip, deterministic bytes
# ---------------------------------------------------------------------------


def _record_line(value: JsonValue) -> str:
    """One record as a single line with keys sorted at every depth, compact separators.

    ``sort_keys`` and the no-space separators mirror the TS ``JSON.stringify(sortKeysDeep(v))``
    convention of ``src/tools/parity.ts``. ``ensure_ascii=False`` keeps multi-byte characters
    as themselves, as ``JSON.stringify`` does; every corpus string is drawn ASCII here, so in
    practice the output is ASCII anyway.
    """
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _write_jsonl_gz(parity_dir: Path, name: str, records: Sequence[JsonValue]) -> None:
    """Writes ``<parity_dir>/<name>.jsonl.gz``: records joined by LF, trailing LF, gzipped.

    gzip is written with ``mtime`` 0 and a fixed compression level so the bytes are
    reproducible for the byte-exact drift check.
    """
    text = "".join(f"{_record_line(record)}\n" for record in records)
    compressed = gzip.compress(text.encode("utf-8"), compresslevel=9, mtime=0)
    target = parity_dir / f"{name}.jsonl.gz"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(compressed)


# ---------------------------------------------------------------------------
# Timestamps, independent of the package helpers
# ---------------------------------------------------------------------------


def _iso_millis(epoch_millis: int) -> str:
    """A canonical ``YYYY-MM-DDTHH:MM:SS.mmmZ`` string, independent of the package helpers."""
    moment = datetime.fromtimestamp(epoch_millis / 1_000, tz=UTC)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{epoch_millis % 1_000:03d}Z"


# ---------------------------------------------------------------------------
# Shared Hypothesis strategies (the generators the earlier property tests named)
# ---------------------------------------------------------------------------


@st.composite
def valid_deletion_record(draw: st.DrawFn) -> dict[str, object]:
    """A valid ``ProjectDeletionRecord`` of a drawn status, accepted by construction.

    The status coupling (RF-33), the time arithmetic (RF-34) and the ``retryable`` rule
    (RF-15) all hold by construction. Mirrors the Property 56 generator.
    """
    status = draw(st.sampled_from(PROJECT_DELETION_STATUSES))
    started_millis = draw(st.integers(min_value=_STARTED_MIN_MILLIS, max_value=_STARTED_MAX_MILLIS))
    # finishedAt at or after startedAt (RF-34a): a non-negative gap, up to a day.
    elapsed_millis = draw(st.integers(min_value=0, max_value=86_400_000))
    finished_millis = started_millis + elapsed_millis

    doc: dict[str, object] = {
        "schemaVersion": "1.0.0",
        "projectId": _PROJECT_ID,
        "status": status,
        "requestedBy": _UUID,
        "startedAt": _iso_millis(started_millis),
        "correlationId": _CORRELATION_ID,
    }
    # RF-33 status coupling: finishedAt absent only when DELETING.
    if status != "DELETING":
        doc["finishedAt"] = _iso_millis(finished_millis)
    if status == "DELETED":
        # Counts and expiresAt present exactly when DELETED. expiresAt is the retention window
        # after the floored finished seconds (RF-34b, 26.11), computed here as an oracle.
        doc["deletedObjectCount"] = draw(st.integers(min_value=0, max_value=1_000_000))
        doc["deletedItemCount"] = draw(st.integers(min_value=0, max_value=1_000_000))
        doc["expiresAt"] = finished_millis // 1_000 + PROJECT_DELETION_RECORD_RETENTION_SECONDS
    if status == "FAILED":
        # failure present exactly when FAILED; retryable matches the error code table (RF-15).
        code = draw(st.sampled_from(ERROR_CODES))
        doc["failure"] = {"code": code, "retryable": ERROR_CODE_TABLE[code]["retryable"]}
    return doc


@st.composite
def _report_summary(draw: st.DrawFn, index: int) -> dict[str, object]:
    """One valid ``EvaluationReportSummary``; ``requestId`` carries the item index for RF-35."""
    created_millis = draw(st.integers(min_value=_STARTED_MIN_MILLIS, max_value=_STARTED_MAX_MILLIS))
    goal = draw(st.one_of(st.none(), st.sampled_from(PLANNING_GOALS)))
    return {
        # Distinct per item (zero-padded index) so RF-35 uniqueness holds by construction.
        "requestId": f"req-{index:03d}",
        "reportId": f"rep-{index:03d}",
        "goal": goal,
        "locale": draw(st.sampled_from(PLANNING_LOCALES)),
        "createdAt": _iso_millis(created_millis),
    }


@st.composite
def valid_report_list(draw: st.DrawFn) -> dict[str, object]:
    """A valid ``EvaluationReportList`` with 0 to MAX_EVALUATION_REPORTS_PAGE unique items.

    Mirrors the Property 56 generator.
    """
    count = draw(st.integers(min_value=0, max_value=MAX_EVALUATION_REPORTS_PAGE))
    items = [draw(_report_summary(index)) for index in range(count)]
    return {"items": items}


@st.composite
def deletion_record_candidate(draw: st.DrawFn) -> dict[str, object]:
    """A ``ProjectDeletionRecord`` candidate drawn across the accept/reject boundary.

    Mirrors the Property 50 / TS Property 49 generator: a status and an independent presence
    flag for every status-dependent field, plus the raw values RF-34 and RF-15 constrain, so
    acceptance turns only on the coupling. Unlike ``valid_deletion_record`` this draws both
    accepted and rejected documents; the decision is left to ``parse_contract``.
    """
    status = draw(st.sampled_from(PROJECT_DELETION_STATUSES))
    has_finished_at = draw(st.booleans())
    has_object_count = draw(st.booleans())
    has_item_count = draw(st.booleans())
    has_expires_at = draw(st.booleans())
    has_failure = draw(st.booleans())
    started_millis = draw(st.integers(min_value=_STARTED_MIN_MILLIS, max_value=_STARTED_MAX_MILLIS))
    # A non-negative gap gives a finishedAt at or after startedAt; a small negative gap lets
    # finishedAt fall before startedAt (RF-34a).
    elapsed_millis = draw(st.integers(min_value=-5_000, max_value=86_400_000))
    expires_at_correct = draw(st.booleans())
    failure_code = draw(st.sampled_from(ERROR_CODES))
    retryable_correct = draw(st.booleans())

    finished_millis = started_millis + elapsed_millis
    doc: dict[str, object] = {
        "schemaVersion": "1.0.0",
        "projectId": "prj-tijuana",
        "status": status,
        "requestedBy": "11111111-2222-3333-4444-555555555555",
        "startedAt": _iso_millis(started_millis),
        "correlationId": "11111111-2222-3333-4444-555555555555",
    }
    if has_finished_at:
        doc["finishedAt"] = _iso_millis(finished_millis)
    if has_object_count:
        doc["deletedObjectCount"] = 7
    if has_item_count:
        doc["deletedItemCount"] = 3
    if has_expires_at:
        correct = finished_millis // 1_000 + PROJECT_DELETION_RECORD_RETENTION_SECONDS
        doc["expiresAt"] = correct if expires_at_correct else correct + 1
    if has_failure:
        table_retryable = ERROR_CODE_TABLE[failure_code]["retryable"]
        doc["failure"] = {
            "code": failure_code,
            "retryable": table_retryable if retryable_correct else not table_retryable,
        }
    return doc


Operation = dict[str, object]
OperationBuilder = Callable[[str], st.SearchStrategy[Operation]]

_DIRECTIONS = ("ONE_WAY_FORWARD", "ONE_WAY_REVERSE", "TWO_WAY")
_STOP_IDS = st.lists(st.sampled_from(("s1", "s2", "s3", "s4")), min_size=2, max_size=4, unique=True)
_DURATION = st.integers(min_value=1, max_value=300)
_HEADWAY = st.integers(min_value=1, max_value=120)


def _reverse_direction(op_id: str) -> st.SearchStrategy[Operation]:
    return st.just({"opId": op_id, "type": "REVERSE_DIRECTION", "edgeId": "e1"})


def _set_edge_direction(edge_id: str) -> OperationBuilder:
    def build(op_id: str) -> st.SearchStrategy[Operation]:
        return st.fixed_dictionaries(
            {
                "opId": st.just(op_id),
                "type": st.just("SET_EDGE_DIRECTION"),
                "edgeId": st.just(edge_id),
                "direction": st.sampled_from(_DIRECTIONS),
            }
        )

    return build


def _set_signal_phase(junction_id: str, phase_id: str) -> OperationBuilder:
    def build(op_id: str) -> st.SearchStrategy[Operation]:
        return st.fixed_dictionaries(
            {
                "opId": st.just(op_id),
                "type": st.just("SET_SIGNAL_PHASE"),
                "junctionId": st.just(junction_id),
                "phaseId": st.just(phase_id),
                "durationSeconds": _DURATION,
            }
        )

    return build


def _upsert_transit_route(op_id: str) -> st.SearchStrategy[Operation]:
    return st.fixed_dictionaries(
        {
            "opId": st.just(op_id),
            "type": st.just("UPSERT_TRANSIT_ROUTE"),
            "routeId": st.just("r1"),
            "mode": st.just("BUS"),
            "stopIds": _STOP_IDS,
            "headwayMinutes": _HEADWAY,
        }
    )


def _remove_transit_route(op_id: str) -> st.SearchStrategy[Operation]:
    return st.just({"opId": op_id, "type": "REMOVE_TRANSIT_ROUTE", "routeId": "r2"})


# One builder per distinct Operation_Target_Key, mirroring the TS TARGET_POOL. Direction
# operations share the `edge` key (e1); the two SET_EDGE_DIRECTION entries use distinct edges.
TARGET_POOL: tuple[OperationBuilder, ...] = (
    _reverse_direction,
    _set_edge_direction("e2"),
    _set_edge_direction("e3"),
    _set_signal_phase("j1", "p0"),
    _set_signal_phase("j1", "p1"),
    _set_signal_phase("j2", "p0"),
    _upsert_transit_route,
    _remove_transit_route,
)


@st.composite
def operation_list(draw: st.DrawFn, prefix: str) -> list[Operation]:
    """A list drawn from a unique subset of the shared target pool (RF-02 on its own).

    The ``opId``s carry ``prefix`` so they stay globally unique across two lists. Mirrors the
    Property 44 / TS Property 43 generator.
    """
    indices = draw(
        st.lists(
            st.integers(min_value=0, max_value=len(TARGET_POOL) - 1),
            max_size=len(TARGET_POOL),
            unique=True,
        )
    )
    return [
        draw(TARGET_POOL[target_index](f"op-{prefix}{position}"))
        for position, target_index in enumerate(indices)
    ]


# ---------------------------------------------------------------------------
# Corpus writers
# ---------------------------------------------------------------------------

# The D-14-era Contracts whose valid documents are produced by the Python Hypothesis
# strategies defined above. TS writes `corpus-<Contract>` for every Contract with an
# arbitrary; Python contributes the corpora for the Contracts whose Python strategy lives
# here, which TS Property 4 then reads and round-trips.
_CORPUS_STRATEGIES: Final[tuple[tuple[str, st.SearchStrategy[Any]], ...]] = (
    ("ProjectDeletionRecord", valid_deletion_record()),
    ("EvaluationReportList", valid_report_list()),
)


def _corpus_records(name: str, strategy: st.SearchStrategy[Any]) -> list[JsonValue]:
    """Valid documents for ``name``: each is parsed and round-trip checked before recording.

    The strategies build wire-shaped documents accepted by construction, but each document is
    still parsed and its canonical round-trip is checked so a recorded corpus can never drift
    from what the Pydantic model accepts and re-serializes (the TS Property 4 invariant).
    """
    records: list[JsonValue] = []
    for doc in sample(strategy, SAMPLE_COUNT, label=f"corpus_{name}"):
        result = parse_contract(name, doc)
        if not result.ok or result.value is None:
            raise ParityError(f"corpus-{name}: generated an unaccepted document")
        if canonical_json(to_wire(result.value)) != canonical_json(doc):
            raise ParityError(f"corpus-{name}: generated a document that does not round-trip")
        records.append(doc)
    return records


def _project_deletion_candidate_records() -> list[JsonValue]:
    """``{ candidate, accepted, code, paths }`` for 200 Property 50 candidates (26.19)."""
    records: list[JsonValue] = []
    for candidate in sample(
        deletion_record_candidate(), SAMPLE_COUNT, label="project_deletion_candidates"
    ):
        result = parse_contract("ProjectDeletionRecord", candidate)
        if result.ok:
            records.append({"candidate": candidate, "accepted": True, "code": None, "paths": []})
            continue
        assert result.issues is not None
        paths = sorted({fe.path for fe in result.issues.field_errors})
        records.append(
            {
                "candidate": candidate,
                "accepted": False,
                "code": result.issues.code,
                "paths": paths,
            }
        )
    return records


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


class ParityError(Exception):
    """A corpus that cannot be generated; the message names the failing corpus."""


def generate_py_parity_artifacts(out_base: Path = PACKAGE_ROOT) -> list[Path]:
    """Writes every ``fixtures/parity/py/*.jsonl.gz`` file under ``out_base`` and returns them."""
    parity_dir = _parity_dir(out_base)
    written: list[Path] = []
    for name, strategy in _CORPUS_STRATEGIES:
        _write_jsonl_gz(parity_dir, f"corpus-{name}", _corpus_records(name, strategy))
        written.append(parity_dir / f"corpus-{name}.jsonl.gz")
    _write_jsonl_gz(
        parity_dir, "project-deletion-candidates", _project_deletion_candidate_records()
    )
    written.append(parity_dir / "project-deletion-candidates.jsonl.gz")
    return written


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point. Exit 0 on success; 1 with the corpus name and failure line otherwise.

    ``--out <dir>`` writes under ``<dir>`` instead of the committed package root, so
    ``generate.ts`` can direct the artifacts into its staging tree and install them into the
    committed tree only when every step succeeded.
    """
    parser = argparse.ArgumentParser(prog="simtj_contracts.tools.gen_parity")
    parser.add_argument("--out", default=None, help="output base directory (default: package root)")
    args = parser.parse_args(argv)
    out_base = Path(args.out).resolve() if args.out is not None else PACKAGE_ROOT
    try:
        generate_py_parity_artifacts(out_base)
    except Exception as err:  # noqa: BLE001 (surface the corpus name and the last line)
        text = str(err).strip()
        last_line = text.splitlines()[-1] if text else err.__class__.__name__
        sys.stderr.write(f"GEN-PYPARITY: {last_line}\n")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
