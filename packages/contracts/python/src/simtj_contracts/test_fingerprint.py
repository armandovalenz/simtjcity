"""Run fingerprint unit tests, Python side (Requirement 21.5; task 13.3).

The twin of TS ``src/run/fingerprint.test.ts``. Property 25 (fingerprint sensitivity) is the
sibling property test; this file pins the fixed known-value examples and one invalid-input
rejection.

- Every case in ``fixtures/fingerprint/known-values.json`` recomputes to its committed
  ``sha256:<64 hex>`` value, and the same file is read by the TS twin, so TS and Python must
  agree (21.2, 21.3, 21.5).
- Invalid input raises ``ContractValidationError`` before hashing, and the message never
  echoes the rejected value.
"""

import re
from pathlib import Path
from typing import Any

import pytest

from simtj_contracts.fingerprint import compute_run_fingerprint
from simtj_contracts.validation import ContractValidationError, load_json

# Shared with src/run/fingerprint.test.ts so both languages assert the same digests.
_KNOWN = load_json(
    (Path(__file__).parents[3] / "fixtures" / "fingerprint" / "known-values.json").read_bytes()
)["cases"]

_SHA256 = re.compile(r"^sha256:[0-9a-f]{64}$")

# A well-formed baseline, used as the starting point for the rejection cases.
_VALID: dict[str, Any] = {
    "networkRevisionId": "net-zona-rio-01",
    "scenarioVersionId": "v000001",
    "interventionsChecksum": f"sha256:{'0' * 64}",
    "demandRevisionId": "demand-base-01",
    "sumoVersion": "1.20.0",
    "seed": 0,
    "durationSeconds": 60,
    "sumoConfigChecksum": f"sha256:{'1' * 64}",
}


def test_has_at_least_three_known_value_cases() -> None:
    assert len(_KNOWN) >= 3


@pytest.mark.parametrize("case", _KNOWN, ids=lambda case: case["expected"][:16])
def test_recomputes_committed_fingerprint(case: dict[str, Any]) -> None:
    result = compute_run_fingerprint(case["inputs"])
    assert result == case["expected"]
    assert _SHA256.match(result) is not None


def test_is_deterministic_for_equal_inputs() -> None:
    assert compute_run_fingerprint(dict(_VALID)) == compute_run_fingerprint(dict(_VALID))


def test_raises_without_echoing_value_on_invalid_input() -> None:
    bad = {**_VALID, "networkRevisionId": "bogus-id"}
    with pytest.raises(ContractValidationError) as info:
        compute_run_fingerprint(bad)
    assert info.value.issues.code == "VALIDATION_ERROR"
    assert "bogus-id" not in str(info.value)


def test_rejects_extra_field_before_hashing() -> None:
    extra = {**_VALID, "surprise": True}
    with pytest.raises(ContractValidationError):
        compute_run_fingerprint(extra)
