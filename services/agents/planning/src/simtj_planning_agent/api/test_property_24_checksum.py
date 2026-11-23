from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.testing.api_support import (
    call,
    get_event,
    post_event,
    proposal_for,
    seeded_world,
    store_succeeded,
)

changes = st.one_of(
    st.tuples(st.just("flip"), st.integers(0, 10_000), st.integers(1, 255)),
    st.tuples(st.just("truncate"), st.integers(0, 10_000), st.just(0)),
    st.tuples(st.just("append"), st.integers(1, 64), st.integers(0, 255)),
    st.tuples(st.just("none"), st.just(0), st.just(0)),
)


def _apply(raw: bytes, change: tuple[str, int, int]) -> bytes:
    kind, n, value = change
    if kind == "flip":
        index = n % len(raw)
        return raw[:index] + bytes([raw[index] ^ value]) + raw[index + 1 :]
    if kind == "truncate":
        return raw[: n % len(raw)]
    if kind == "append":
        return raw + bytes([value]) * n
    return raw


@given(change=changes, locale=st.sampled_from(["en-US", "es-MX"]))
def test_property_24_a_checksum_mismatch_returns_no_content(
    change: tuple[str, int, int], locale: str
) -> None:
    """Feature: ai-planning-agent, Property 24: A checksum mismatch returns no content
    Validates: Requirements 10.4
    """
    from simtj_planning_agent.testing.api_support import body

    world = seeded_world()
    status, accepted = call(world, post_event(body(locale=locale)))
    assert status == 202
    request_id = accepted["requestId"]
    proposal = proposal_for(request_id, world)
    raw = store_succeeded(world, request_id, proposal)
    stored = _apply(raw, change)
    world.artifacts.objects[world.store.get(f"PLANREQ#{request_id}", "META")["resultS3Key"]] = (  # type: ignore[index]
        stored
    )
    status, out = call(world, get_event(request_id))
    if stored == raw:
        assert status == 200 and out["proposal"] == proposal
    else:
        assert (status, out["code"]) == (500, "INTERNAL_ERROR")
        assert "proposal" not in out and "candidates" not in str(out)
