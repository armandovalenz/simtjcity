"""Feature: ai-evaluation-agent, Property 31: A checksum or Contract failure returns no content.
Validates: Requirements 7.5, 7.6
"""

import hashlib

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import canonical_json, load_json
from simtj_evaluation_agent.testing.harness import ApiWorld, seed_succeeded

CONTENT = ("report", "findings", "narrative", "recommendation", "limitations")


@given(
    mutation=st.sampled_from(
        ("none", "flip-byte", "truncate", "missing", "contract-break-with-valid-checksum")
    ),
    position=st.integers(min_value=0, max_value=10_000),
)
def test_property_31_checksum_or_contract_failure_returns_no_content(
    mutation: str, position: int
) -> None:
    world = ApiWorld()
    key = seed_succeeded(world, "req-kone")
    original = world.artifacts.objects[key]
    if mutation == "flip-byte":
        index = position % len(original)
        world.artifacts.objects[key] = (
            original[:index] + bytes([original[index] ^ 1]) + original[index + 1 :]
        )
    elif mutation == "truncate":
        world.artifacts.objects[key] = original[: max(1, position % len(original))]
    elif mutation == "missing":
        del world.artifacts.objects[key]
    elif mutation == "contract-break-with-valid-checksum":
        broken = load_json(original)
        broken["undeclaredField"] = "x"
        data = canonical_json(broken).encode()
        world.artifacts.objects[key] = data
        world.store._items[("EVALREQ#req-kone", "META")]["resultChecksum"] = (
            "sha256:" + hashlib.sha256(data).hexdigest()
        )
    status, body = world.get("req-kone")
    if mutation == "none" or world.artifacts.objects.get(key) == original:
        assert status == 200 and "report" in body
        return
    assert (status, body["code"]) == (500, "INTERNAL_ERROR")
    assert not [k for k in CONTENT if k in body]
    assert "undeclaredField" not in str(body)
