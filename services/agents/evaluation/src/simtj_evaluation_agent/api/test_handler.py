"""Unit tests for the Evaluation_API (task 10.15). Handler under test is real; stores are FAKES."""

import time

import httpx
import pytest

from simtj_evaluation_agent.api.comparison_client import (
    HttpComparisonClient,
    Insufficient,
    Ok,
    PassThrough,
    Unavailable,
    map_comparison_response,
)
from simtj_evaluation_agent.api.handler import GET_ROUTE, LIST_ROUTE, POST_ROUTE
from simtj_evaluation_agent.contracts import MAX_REQUEST_BODY_BYTES, parse_contract
from simtj_evaluation_agent.testing.harness import (
    COMPARISON_ID,
    PLAYER,
    PROJECT_ID,
    SCENARIO_ADMIN,
    SCENARIO_RUNNER,
    SUB,
    TOKEN,
    ApiWorld,
    create_body,
    make_event,
    seed_succeeded,
)

PAIR = {"baselineRunId": "run-baseline0", "comparisonRunIds": ["run-candidate0"], "locale": "es-MX"}


def stored(world: ApiWorld, request_id: str) -> dict:
    item = world.store.get_item(f"EVALREQ#{request_id}", "META")
    assert item is not None
    return item


# -- admission: happy paths -----------------------------------------------------------------
def test_comparison_id_form_returns_202_and_stores_a_queued_item() -> None:
    world = ApiWorld()
    status, body = world.post(create_body(goal="reduce_travel_time", locale="es-MX"))
    assert status == 202
    assert body["status"] == "QUEUED"
    assert parse_contract("EvaluationRequestAccepted", body).ok
    item = stored(world, body["requestId"])
    assert (item["status"], item["locale"], item["createdBy"], item["attempt"]) == (
        "QUEUED",
        "es-MX",
        SUB,
        0,
    )
    assert item["goal"] == "reduce_travel_time"
    assert item["ProjectItemsPK"] == f"PROJECTITEMS#{PROJECT_ID}"
    assert world.worker.events == [
        {"requestId": body["requestId"], "projectId": PROJECT_ID, "accessToken": TOKEN}
    ]


def test_pair_form_calls_the_comparison_service_with_the_caller_token_and_correlation_id() -> None:
    world = ApiWorld()
    world.script(Ok(COMPARISON_ID))
    status, body = world.post(PAIR)
    assert status == 202
    call = world.comparisons.calls[0]
    assert call["accessToken"] == TOKEN
    assert call["correlationId"] == body["correlationId"]
    assert (call["baselineRunId"], call["comparisonRunIds"]) == (
        "run-baseline0",
        ["run-candidate0"],
    )
    assert stored(world, body["requestId"])["comparisonId"] == COMPARISON_ID


def test_pair_form_with_a_run_that_did_not_succeed_is_202_insufficient_and_invokes_nothing() -> (
    None
):
    world = ApiWorld()
    world.script(Insufficient((("run-candidate0", "FAILED"),)))
    status, body = world.post(PAIR)
    assert (status, body["status"]) == (202, "INSUFFICIENT_DATA")
    item = stored(world, body["requestId"])
    assert item["comparisonId"] is None
    assert item["insufficientRuns"] == [
        {"runId": "run-candidate0", "reason": "RUN_NOT_SUCCEEDED", "status": "FAILED"}
    ]
    assert world.worker.events == []
    code, view = world.get(body["requestId"])
    assert (code, view["status"], view["suggestedAction"]) == (200, "INSUFFICIENT_DATA", "RERUN")
    assert "report" not in view


# -- admission: invalid input ----------------------------------------------------------------
def test_missing_idempotency_key_is_400_at_the_header_path_and_writes_nothing() -> None:
    world = ApiWorld()
    before = world.store.snapshot()
    status, body = world.post(create_body(), idempotency_key=None)
    assert status == 400
    assert body["code"] == "VALIDATION_ERROR"
    assert body["fieldErrors"][0]["path"] == "/headers/Idempotency-Key"
    assert world.store.snapshot() == before


def test_invalid_body_reports_the_offending_path() -> None:
    world = ApiWorld()
    status, body = world.post(create_body(goal="reduce_everything"))
    assert (status, body["code"], body["fieldErrors"][0]["path"]) == (
        400,
        "VALIDATION_ERROR",
        "/goal",
    )


def test_oversized_body_is_413_before_parsing() -> None:
    world = ApiWorld()
    status, body = world.post(b"{" + b" " * MAX_REQUEST_BODY_BYTES)
    assert (status, body["code"]) == (413, "PAYLOAD_TOO_LARGE")


def test_unknown_comparison_pointer_is_the_shared_404() -> None:
    world = ApiWorld()
    status, body = world.post(create_body(comparisonId="cmp-doesnotexist"))
    assert (status, body["code"]) == (404, "NOT_FOUND")
    assert body["message"] == world.get("req-kabsent")[1]["message"]


def test_comparison_of_another_project_is_the_shared_404() -> None:
    world = ApiWorld()
    world.store.seed_comparison_pointer("cmp-other", "prj-elsewhere")
    assert world.post(create_body(comparisonId="cmp-other"))[0] == 404


# -- access ----------------------------------------------------------------------------------
@pytest.mark.parametrize("role", [SCENARIO_RUNNER, PLAYER])
def test_view_only_roles_cannot_post_but_can_read_both_get_routes(role: str) -> None:
    world = ApiWorld()
    seed_succeeded(world, "req-kdone")
    spoof = {"x-role": "simtj-admin", "x-amzn-groups": "simtj-admin"}
    event = make_event(
        POST_ROUTE,
        groups=[role],
        body={**create_body(), "role": "simtj-admin", "cognito:groups": ["simtj-admin"]},
        extra_headers=spoof,
        query={"role": "simtj-admin"},
    )
    status, body = world.call(event)
    assert (status, body["code"]) == (403, "FORBIDDEN")
    assert world.store.get_item("IDEMP#" + SUB, f"KEY#{'idem_key_0000000001'}") is None
    assert world.worker.events == []
    assert world.get("req-kdone", groups=[role], extra_headers=spoof)[0] == 200
    code, listing = world.list(groups=[role])
    assert code == 200
    assert [i["requestId"] for i in listing["items"]] == ["req-kdone"]


def test_role_comes_from_the_token_claim_only() -> None:
    world = ApiWorld()
    status, _ = world.call(
        make_event(
            POST_ROUTE,
            groups=["simtj-unknown"],
            body=create_body(),
            extra_headers={"cognito:groups": SCENARIO_ADMIN},
        )
    )
    assert status == 403


@pytest.mark.parametrize("route", [POST_ROUTE, LIST_ROUTE, GET_ROUTE])
def test_deleting_project_is_404_on_every_route(route: str) -> None:
    world = ApiWorld()
    world.store.set_deleting(PROJECT_ID)
    event = make_event(
        route,
        body=create_body() if route == POST_ROUTE else None,
        request_id="req-ka",
        query={"comparisonId": COMPARISON_ID},
    )
    assert world.call(event)[0] == 404


def test_project_flipping_to_deleting_during_admission_is_404_and_leaves_no_item() -> None:
    world = ApiWorld()
    world.store.before["transact_write"] = lambda: world.store.set_deleting(PROJECT_ID)
    status, body = world.post(create_body())
    assert (status, body["code"]) == (404, "NOT_FOUND")
    assert not [k for k in world.store.snapshot() if k[0].startswith(("EVALREQ#", "IDEMP#"))]
    assert world.worker.events == []


def test_non_member_is_404() -> None:
    world = ApiWorld()
    world.store.remove_member(PROJECT_ID, SUB)
    assert world.post(create_body())[0] == 404


# -- Comparison_Service boundary (recorded-shape bodies, FIXTURE) -------------------------------
def _envelope(status: int, errors: list[dict]) -> dict:
    return {
        "code": "VALIDATION_ERROR" if status == 400 else "NOT_FOUND",
        "message": "The request failed validation.",
        "correlationId": "11111111-2222-3333-4444-555555555555",
        "retryable": False,
        **({"fieldErrors": errors} if errors else {}),
    }


def _run_error(path: str, status: str) -> dict:
    return {"path": path, "code": "RUN_NOT_SUCCEEDED", "message": f"Run status is {status}."}


def _client(status: int, body: dict) -> HttpComparisonClient:
    def respond(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == f"Bearer {TOKEN}"
        assert "requirecomparable" not in request.content.decode().lower()
        return httpx.Response(status, json=body)

    return HttpComparisonClient(
        "https://api.example.test", httpx.Client(transport=httpx.MockTransport(respond))
    )


def _create(client: HttpComparisonClient):
    return client.create(
        PROJECT_ID,
        "run-baseline0",
        ["run-candidate0", "run-candidate1"],
        access_token=TOKEN,
        correlation_id="11111111-2222-3333-4444-555555555555",
    )


@pytest.mark.parametrize("status", [200, 201])
def test_comparison_client_maps_200_and_201_to_ok(status: int) -> None:
    assert _create(_client(status, {"comparisonId": COMPARISON_ID})) == Ok(COMPARISON_ID)


def test_comparison_client_maps_all_run_not_succeeded_to_insufficient() -> None:
    errors = [
        _run_error("/baselineRunId", "FAILED"),
        _run_error("/comparisonRunIds/1", "CANCELLED"),
    ]
    assert _create(_client(400, _envelope(400, errors))) == Insufficient(
        (("run-baseline0", "FAILED"), ("run-candidate1", "CANCELLED"))
    )


def test_a_400_mixing_run_not_succeeded_with_another_code_passes_through() -> None:
    errors = [
        _run_error("/baselineRunId", "FAILED"),
        {"path": "/x", "code": "REQUIRED", "message": "m"},
    ]
    outcome = _create(_client(400, _envelope(400, errors)))
    assert isinstance(outcome, PassThrough) and outcome.status == 400


def test_a_404_passes_through_with_the_same_status_and_code() -> None:
    world = ApiWorld()
    world.script(PassThrough(404, _envelope(404, [])))
    status, body = world.post(PAIR)
    assert (status, body["code"]) == (404, "NOT_FOUND")
    assert world.worker.events == [] and not [
        k for k in world.store.snapshot() if "EVALREQ" in k[0]
    ]


@pytest.mark.parametrize(("status", "timed_out"), [(500, False), (503, False), (None, True)])
def test_comparison_5xx_and_timeouts_are_unavailable_and_return_503(status, timed_out) -> None:
    assert (
        map_comparison_response(
            status, {}, baseline_run_id="run-baseline0", comparison_run_ids=[], timed_out=timed_out
        )
        == Unavailable()
    )
    world = ApiWorld()
    world.script(Unavailable())
    code, body = world.post(PAIR)
    assert (code, body["code"], body["retryable"]) == (503, "SERVICE_UNAVAILABLE", True)


# -- failure and status cases --------------------------------------------------------------------
def test_list_is_500_when_a_stored_entry_breaks_the_contract() -> None:
    world = ApiWorld()
    seed_succeeded(world, "req-kdone")
    entry = next(v for k, v in world.store._items.items() if k[1].startswith("LIST#"))
    entry["reportId"] = "NOT-A-REPORT-ID"
    status, body = world.list()
    assert (status, body["code"]) == (500, "INTERNAL_ERROR")
    assert "items" not in body


def test_list_requires_a_valid_comparison_id() -> None:
    world = ApiWorld()
    status, body = world.list(None)
    assert (status, body["fieldErrors"][0]["path"]) == (400, "/comparisonId")
    assert world.list("not-an-id")[0] == 400


def test_list_of_a_comparison_with_no_reports_is_an_empty_page() -> None:
    assert ApiWorld().list() == (200, {"items": []})


def test_corrupt_request_item_is_500_without_internal_detail() -> None:
    world = ApiWorld()
    seed_succeeded(world, "req-kdone")
    world.store._items[("EVALREQ#req-kdone", "META")]["status"] = "MAYBE"
    status, body = world.get("req-kdone")
    assert (status, body["code"]) == (500, "INTERNAL_ERROR")
    assert "MAYBE" not in str(body)


def test_worker_invoke_failure_returns_202_and_the_next_get_shows_failed() -> None:
    world = ApiWorld()
    world.worker.fail = True
    status, body = world.post(create_body())
    assert (status, body["status"]) == (202, "QUEUED")
    code, view = world.get(body["requestId"])
    assert (code, view["status"], view["failure"]["code"]) == (200, "FAILED", "SERVICE_UNAVAILABLE")
    assert view["failure"]["retryable"] is True
    assert "report" not in view


def test_get_past_300_seconds_persists_failed_and_a_late_success_condition_fails() -> None:
    world = ApiWorld()
    _, body = world.post(create_body())
    request_id = body["requestId"]
    world.clock.advance(seconds=301)
    code, view = world.get(request_id)
    assert (code, view["status"], view["failure"]["code"]) == (200, "FAILED", "SERVICE_UNAVAILABLE")
    assert stored(world, request_id)["status"] == "FAILED"
    from simtj_evaluation_agent.ports import ConditionFailed

    with pytest.raises(ConditionFailed):
        world.store.update_item(
            f"EVALREQ#{request_id}", "META", {"status": "SUCCEEDED"}, expect_status=("RUNNING",)
        )


def test_get_of_a_request_in_another_project_is_the_shared_404() -> None:
    world = ApiWorld()
    seed_succeeded(world, "req-kdone")
    world.store.seed_project("prj-elsewhere")
    world.store.seed_member("prj-elsewhere", SUB)
    assert world.get("req-kdone", project_id="prj-elsewhere")[0] == 404


def test_succeeded_get_returns_the_stored_report_with_a_valid_checksum() -> None:
    world = ApiWorld()
    seed_succeeded(world, "req-kdone")
    status, view = world.get("req-kdone")
    assert (status, view["status"]) == (200, "SUCCEEDED")
    assert view["report"]["comparisonId"] == COMPARISON_ID
    assert parse_contract("EvaluationRequestView", view).ok


def test_unknown_route_and_bad_project_id_are_404() -> None:
    world = ApiWorld()
    assert world.call(make_event("GET /nothing"))[0] == 404
    assert world.call(make_event(LIST_ROUTE, project_id="NOT-A-PROJECT"))[0] == 404


def test_missing_token_or_subject_is_401() -> None:
    world = ApiWorld()
    assert world.post(create_body(), token=None)[0] == 401
    assert world.post(create_body(), sub=None)[0] == 401


def test_admission_p95_against_the_fakes_is_measured_not_asserted(capsys) -> None:
    """Recorded in the PR; it is not the 1.11 target, which needs a deployed measurement."""
    world = ApiWorld()
    samples = []
    for i in range(50):
        started = time.perf_counter()
        status, _ = world.post(create_body(), idempotency_key=f"idem-key-{i:010d}")
        samples.append(time.perf_counter() - started)
        assert status in (200, 202)
        world.clock.advance(seconds=0, milliseconds=1)
    p95_ms = sorted(samples)[int(0.95 * len(samples)) - 1] * 1000
    with capsys.disabled():
        print(f"\nMEASURED (FAKES, local, not AWS): admission p95 over 50 calls = {p95_ms:.3f} ms")
    assert len(samples) == 50
