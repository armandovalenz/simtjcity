"""Planning_Request item builder for tests (test support, not exported)."""

from datetime import UTC, datetime

from simtj_planning_agent.api.models import PlanningRequestItem
from simtj_planning_agent.worker.policy import failure_envelope

T0 = datetime(2026, 11, 1, 12, 0, 0, tzinfo=UTC)
CID = "11111111-1111-4111-8111-111111111111"


def _iso(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def make_item(
    status: str, created: datetime, started: datetime | None, locale: str
) -> PlanningRequestItem:
    failure = failure_envelope("MODEL_ERROR", locale, CID) if status == "FAILED" else None
    return PlanningRequestItem.model_validate(
        {
            "requestId": "req-1",
            "projectId": "prj-a",
            "areaId": "area-a",
            "scenarioId": "scn-a",
            "sourceScenarioVersionId": "v000001",
            "baseNetworkRevisionId": "net-a",
            "demandRevisionId": "demand-a",
            "goal": "reduce_travel_time",
            "locale": locale,
            "status": status,
            "createdAt": _iso(created),
            "startedAt": _iso(started) if started else None,
            "createdBy": CID,
            "correlationId": CID,
            "failure": failure,
            "ProjectItemsPK": "PROJECTITEMS#prj-a",
        }
    )
