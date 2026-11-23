"""Request-hash parity with the geo gate, over the shared contract fixture."""

import base64
import json
from pathlib import Path

import pytest

from simtj_planning_agent.api.idempotency import request_hash

FIXTURE = next(
    p / "packages/contracts/fixtures/idempotency/request-hash.json"
    for p in Path(__file__).resolve().parents
    if (p / "packages/contracts/fixtures/idempotency/request-hash.json").is_file()
)
CASES = json.loads(FIXTURE.read_text(encoding="utf-8"))["cases"]


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_request_hash_matches_contract_fixture(case: dict) -> None:
    body = base64.b64decode(case["bodyBase64"])
    assert request_hash(case["routeKey"], case["pathParams"], body) == case["expectedRequestHash"]
