import base64
import json
from pathlib import Path

from simtj_contracts.validation import load_json
from simtj_realtime import PublishTarget, prepare_publish

FIXTURE = Path(__file__).resolve().parents[2] / "fixtures" / "publish-parity.json"


def test_property_20_python_makes_the_same_publish_decision_with_the_same_bytes() -> None:
    """Feature: realtime-mqtt, Property 20: TypeScript and Python make the same publish decision
    with the same bytes.

    Validates: Requirements 8.9
    """
    # load_json gives the JS number semantics the contracts require (R-11).
    document = load_json(FIXTURE.read_bytes())
    target = PublishTarget(
        env=document["target"]["env"], project_id=document["target"]["projectId"]
    )
    correlation = document["correlationId"]
    cases = document["cases"]
    assert len(cases) >= 200 + 7  # the seeded corpus plus the contract fixtures
    mismatches: list[str] = []
    for case in cases:
        got = prepare_publish(case["input"], target, lambda: correlation)
        if got.ok != case["ok"]:
            mismatches.append(f"{case['source']}: ok {got.ok} != {case['ok']}")
            continue
        if got.ok:
            expected_payload = base64.b64decode(case["payloadBase64"])
            if got.topic != case["topic"]:
                mismatches.append(f"{case['source']}: topic {got.topic} != {case['topic']}")
            if got.payload != expected_payload:
                mismatches.append(f"{case['source']}: payload bytes differ")
        else:
            assert got.error is not None
            if got.error["code"] != case["code"]:
                mismatches.append(f"{case['source']}: code {got.error['code']} != {case['code']}")
    assert not mismatches, json.dumps(mismatches[:10], indent=1)
