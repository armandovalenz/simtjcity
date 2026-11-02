"""Property 31: Authorization parity (exhaustive, parity).

The Python end of the authorization parity contract. The TypeScript parity writer
(``src/tools/parity.ts``, task 16.1) records its ``authorize`` and ``resolveRole``
outputs exhaustively (design "Parity artifacts"):

- ``fixtures/parity/ts/authorize.jsonl.gz`` — the 440 ``{ input, result }`` records,
  one per combination of ``role`` (the four Roles and ``null``), the 22 Permission
  values, ``isProjectMember`` and ``isRunCreator`` (23.20).
- ``fixtures/parity/ts/resolve-role.jsonl.gz`` — the 32 ``{ groups, result }`` records,
  one per subset of the four Role values, each with and without one unrecognized group
  name (23.21).

For every recorded input this test asserts the Python twin returns the TS-recorded
output exactly:

    authorize(role=i["role"], permission=i["permission"],
              is_project_member=i["isProjectMember"],
              is_run_creator=i["isRunCreator"]) == record["result"]
    resolve_role(record["groups"]) == record["result"]

The TS ``AuthzResult`` serializes to ``{ "allowed", "reason" }`` with ``reason`` either
a deny-reason string or JSON ``null``, which is byte-for-byte the Python ``AuthzResult``
TypedDict (``reason`` ``None`` when allowed); so an equality on plain dicts is a faithful
parity check with no shape translation. ``resolve_role`` returns the Role string or
``None``, which matches the recorded ``result`` (a Role string or JSON ``null``).

This is a parity property, so it iterates the whole committed corpus rather than drawing
with Hypothesis (``testing.md``: "parity properties iterate the whole committed corpus").
Each record is one parametrized case, so a single divergence is reported with its file
and line rather than collapsing the whole corpus into one failure. The test reads only
the committed ``fixtures/parity/ts`` artifacts; it never imports or runs TS source, and
pins no seed or ``@settings`` — the corpus is fixed on disk, nothing is stochastic.

Each raw line is decoded through ``load_json`` (never ``json.loads`` — R-11), so the JS
number semantics the TS writer used are reproduced on the Python side, matching the other
parity tests in this package.

Validates: Requirements 23.20, 23.21
"""

import gzip

import pytest

from simtj_contracts.authz import authorize, resolve_role
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import load_json

#: The committed TS-written parity artifacts (design "Parity artifacts" table).
TS_PARITY_DIR = FIXTURES_DIR / "parity" / "ts"

AUTHORIZE_ARTIFACT = TS_PARITY_DIR / "authorize.jsonl.gz"
RESOLVE_ROLE_ARTIFACT = TS_PARITY_DIR / "resolve-role.jsonl.gz"


def _records(path) -> list[tuple[int, object]]:  # noqa: ANN001 (Path; local helper)
    """Every ``(line_number, decoded_record)`` in a gzipped JSON Lines artifact.

    Raw lines are decoded through ``load_json`` so the JS number semantics the TS writer
    used are applied exactly once, at read time, before the record reaches the twin.
    """
    text = gzip.decompress(path.read_bytes()).decode("utf-8")
    return [
        (line_number, load_json(line))
        for line_number, line in enumerate(text.splitlines(), start=1)
        if line
    ]


_AUTHORIZE_CASES = _records(AUTHORIZE_ARTIFACT)
_RESOLVE_ROLE_CASES = _records(RESOLVE_ROLE_ARTIFACT)


def test_parity_artifacts_are_exhaustive() -> None:
    """The committed corpora hold exactly the exhaustive case counts (23.20, 23.21).

    Guards against a truncated or empty artifact silently turning Property 31 into fewer
    assertions than the exhaustive enumeration the requirements fix: 440 ``authorize``
    inputs and 32 ``resolveRole`` inputs.
    """
    assert len(_AUTHORIZE_CASES) == 440, (
        f"expected 440 authorize records, found {len(_AUTHORIZE_CASES)}"
    )
    assert len(_RESOLVE_ROLE_CASES) == 32, (
        f"expected 32 resolve-role records, found {len(_RESOLVE_ROLE_CASES)}"
    )


@pytest.mark.parametrize(
    ("line_number", "record"),
    _AUTHORIZE_CASES,
    ids=[f"authorize:{line_number}" for line_number, _ in _AUTHORIZE_CASES],
)
def test_authorize_matches_ts_recorded_result(line_number: int, record: dict) -> None:
    """Feature: data-contracts, Property 31: Authorization parity — Python ``authorize`` equals the TS-recorded result for every recorded input (exhaustive, parity).

    Validates: Requirements 23.20, 23.21
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    spec = record["input"]
    result = authorize(
        role=spec["role"],
        permission=spec["permission"],
        is_project_member=spec["isProjectMember"],
        is_run_creator=spec["isRunCreator"],
    )
    assert result == record["result"], (
        f"authorize line {line_number}: Python diverged from TS for input {spec!r} — "
        f"Python {result!r} vs TS {record['result']!r}"
    )


@pytest.mark.parametrize(
    ("line_number", "record"),
    _RESOLVE_ROLE_CASES,
    ids=[f"resolve-role:{line_number}" for line_number, _ in _RESOLVE_ROLE_CASES],
)
def test_resolve_role_matches_ts_recorded_result(line_number: int, record: dict) -> None:
    """Feature: data-contracts, Property 31: Authorization parity — Python ``resolve_role`` equals the TS-recorded result for every recorded input (exhaustive, parity).

    Validates: Requirements 23.20, 23.21
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    result = resolve_role(record["groups"])
    assert result == record["result"], (
        f"resolve-role line {line_number}: Python diverged from TS for groups "
        f"{record['groups']!r} — Python {result!r} vs TS {record['result']!r}"
    )
