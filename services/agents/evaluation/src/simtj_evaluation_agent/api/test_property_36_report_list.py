"""Feature: ai-evaluation-agent, Property 36: The report list returns exactly the SUCCEEDED requests
of one comparison.
Validates: Requirements 20.9, 20.1, 20.2, 20.3, 20.7, 20.8
"""

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import MAX_EVALUATION_REPORTS_PAGE
from simtj_evaluation_agent.items import evaluation_request_item
from simtj_evaluation_agent.testing.generators import CORRELATION_ID
from simtj_evaluation_agent.testing.harness import (
    COMPARISON_ID,
    PROJECT_ID,
    SUB,
    ApiWorld,
    seed_succeeded,
)

_STATUS = ("SUCCEEDED", "QUEUED", "RUNNING", "FAILED", "INSUFFICIENT_DATA")


@st.composite
def requests_strategy(draw: st.DrawFn) -> list[tuple[str, str, int, str, str | None]]:
    """``(requestId, status, createdAt offset ms, comparison, goal)``; offsets collide."""
    count = draw(st.integers(min_value=0, max_value=MAX_EVALUATION_REPORTS_PAGE + 5))
    rows = []
    for i in range(count):
        rows.append(
            (
                f"req-k{i:03d}",
                draw(st.sampled_from(_STATUS)),
                draw(st.integers(min_value=0, max_value=6)),
                draw(st.sampled_from((COMPARISON_ID, "cmp-kother"))),
                draw(st.sampled_from((None, "reduce_travel_time"))),
            )
        )
    return rows


def _created(world: ApiWorld, offset_ms: int) -> str:
    base = world.clock.now()
    return base.replace(microsecond=offset_ms * 1000).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


@given(requests_strategy())
def test_property_36_list_is_exactly_the_succeeded_requests_of_one_comparison(
    rows: list[tuple[str, str, int, str, str | None]],
) -> None:
    world = ApiWorld()
    world.store.seed_comparison_pointer("cmp-kother", PROJECT_ID)
    expected = []
    for request_id, status, offset, comparison, goal in rows:
        created = _created(world, offset)
        if status == "SUCCEEDED":
            seed_succeeded(
                world,
                request_id,
                created_at=created,
                comparison_id=comparison,
                goal=goal,
                with_artifact=False,
            )
            if comparison == COMPARISON_ID:
                expected.append((request_id, created, goal))
        else:  # no Report_List_Entry is ever written for a non-SUCCEEDED request (20.3)
            item = evaluation_request_item(
                request_id=request_id,
                project_id=PROJECT_ID,
                comparison_id=comparison,
                goal=goal,
                locale="en-US",
                status="QUEUED",
                created_at=created,
                created_by=SUB,
                correlation_id=CORRELATION_ID,
            )
            item["status"] = status
            world.store.seed(item)
    expected.sort(key=lambda r: (_neg(r[1]), r[0]))
    status, body = world.list()
    assert status == 200
    items = body["items"]
    assert [i["requestId"] for i in items] == [r[0] for r in expected][:MAX_EVALUATION_REPORTS_PAGE]
    for entry in items:
        assert set(entry) == {"requestId", "reportId", "goal", "locale", "createdAt"}
    # Newest first, then requestId ascending for equal createdAt (20.1).
    keys = [(i["createdAt"], i["requestId"]) for i in items]
    assert keys == sorted(keys, key=lambda k: (_neg(k[0]), k[1]))


def _neg(timestamp: str) -> tuple[int, ...]:
    return tuple(-ord(c) for c in timestamp)
