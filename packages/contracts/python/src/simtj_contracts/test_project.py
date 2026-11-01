"""Example-based unit tests for the Project helpers (Requirement 26.12, DC-18).

``is_project_deleting`` returns ``True`` only for ``deleting is True``; an absent or
``False`` ``deleting`` is ``False``. And because ``Project`` has no schema default on
``deleting`` (DC-18, no ``default=False``), a stored project that omits ``deleting``
round-trips without it: ``parse_contract`` then ``to_wire`` never inserts the key. The
TypeScript twin is ``src/project/project.test.ts``.
"""

from pathlib import Path

import pytest

from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.helpers import is_project_deleting
from simtj_contracts.validation import load_json, parse_contract, to_wire

_PROJECT_FIXTURE_DIR = Path(__file__).parents[3] / "fixtures" / "valid" / "project" / "1.0.0"


def _read_fixture(name: str) -> dict[str, object]:
    return load_json((_PROJECT_FIXTURE_DIR / name).read_bytes())


def _parse_project(name: str) -> object:
    result = parse_contract("Project", _read_fixture(name))
    assert result.ok, result.issues
    assert result.value is not None
    return result.value


# ---------------------------------------------------------------------------
# is_project_deleting
# ---------------------------------------------------------------------------


def test_is_project_deleting_false_when_absent() -> None:
    assert is_project_deleting({}) is False


def test_is_project_deleting_true_when_true() -> None:
    assert is_project_deleting({"deleting": True}) is True


def test_is_project_deleting_false_when_false() -> None:
    assert is_project_deleting({"deleting": False}) is False


@pytest.mark.parametrize(
    ("fixture", "expected"),
    [
        ("no-deleting.json", False),
        ("deleting-false.json", False),
        ("deleting-true.json", True),
    ],
)
def test_is_project_deleting_on_parsed_model(fixture: str, expected: bool) -> None:
    assert is_project_deleting(_parse_project(fixture)) is expected


# ---------------------------------------------------------------------------
# Round-trip without a schema default (DC-18)
# ---------------------------------------------------------------------------


def test_project_without_deleting_round_trips_without_it() -> None:
    raw = _read_fixture("no-deleting.json")
    assert "deleting" not in raw

    # Parse through the registered Contract, then re-serialize with ``to_wire``.
    # Because ``deleting`` is optional with no default, an absent value is not
    # ``model_dump``ed back in (``exclude_unset=True``).
    model = _parse_project("no-deleting.json")
    wire = to_wire(model)  # type: ignore[arg-type]
    assert "deleting" not in wire

    # The canonical form is byte-for-byte equal to the canonical form of the
    # input: no field was added or dropped.
    assert canonical_json(wire) == canonical_json(raw)
    assert "deleting" not in canonical_json(wire)


def test_project_with_explicit_deleting_keeps_it() -> None:
    # A stored ``deleting: false`` is preserved (it is not confused with absent).
    model = _parse_project("deleting-false.json")
    wire = to_wire(model)  # type: ignore[arg-type]
    assert wire["deleting"] is False
