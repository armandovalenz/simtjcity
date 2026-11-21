"""Shared pieces of the Eval_Dataset suite, the recorder and the G5 bundle (test support).

The eval world is the Planning_API and Planning_Worker on the in-memory FAKES, the agent run
in process (``InProcessRuntime``) with the Recorded_Model, and the Fixture_Api FAKE of the read
APIs over the committed Zona Río fixture. MODEL MODE: RECORDED (not a live model).
"""

import json
from pathlib import Path
from typing import Any, Final

from simtj_contracts import load_json

from simtj_planning_agent.agent.recorded_model import RecordedModel, Recording
from simtj_planning_agent.guard.wording import CausalWordingList
from simtj_planning_agent.testing.api_support import (
    SCENARIO_ADMIN,
    SUB,
    TOKEN,
    World,
    body,
    call,
    get_event,
    post_event,
    seeded_world,
)
from simtj_planning_agent.testing.fakes import (
    AREA_ID,
    DEMAND_REVISION_ID,
    NETWORK_REVISION_ID,
    PROJECT_ID,
    SCENARIO_ID,
    VERSION_ID,
    CapturingLogger,
    FakeIndexLoader,
)
from simtj_planning_agent.testing.fixture_api import FixtureApi
from simtj_planning_agent.testing.runtime_support import InProcessRuntime, fixed_bytes
from simtj_planning_agent.worker.handler import WorkerDeps, handle

EVALS_DIR: Final = Path(__file__).resolve().parents[3] / "evals"
CASES_DIR: Final = EVALS_DIR / "cases"
RECORDINGS_DIR: Final = EVALS_DIR / "recordings"
OUT_DIR: Final = EVALS_DIR / "out"


def write_json(path: Path, doc: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def load_case(case_id: str) -> dict[str, Any]:
    result: dict[str, Any] = load_json((CASES_DIR / f"{case_id}.json").read_bytes())
    return result


def load_recording(case_id: str) -> Recording:
    return Recording.from_wire(load_json((RECORDINGS_DIR / f"{case_id}.json").read_bytes()))


def case_ids() -> list[str]:
    return sorted(p.stem for p in CASES_DIR.glob("*.json"))


def eval_fixture_api() -> tuple[FixtureApi, str]:
    api = FixtureApi()
    api.add_caller(TOKEN, SUB, SCENARIO_ADMIN)
    return api, TOKEN


def case_payload(case: dict[str, Any], request_id: str = "req-" + "1".zfill(26)) -> dict[str, Any]:
    """The agent payload the worker builds for this case (IDs are Volatile and normalized)."""
    request = case["request"]
    payload = {
        "requestId": request_id,
        "correlationId": "00000000-0000-4000-8000-000000000001",
        "projectId": PROJECT_ID,
        "areaId": AREA_ID,
        "scenarioId": SCENARIO_ID,
        "sourceScenarioVersionId": VERSION_ID,
        "baseNetworkRevisionId": NETWORK_REVISION_ID,
        "demandRevisionId": DEMAND_REVISION_ID,
        "goal": request["goal"],
        "locale": request["locale"],
    }
    if request.get("note"):
        payload["note"] = request["note"]
    return payload


class EvalRun:
    """One case end to end: POST on the API, the worker with the recorded runtime, then GET."""

    def __init__(
        self,
        case: dict[str, Any],
        recording: Recording,
        *,
        id_offset: int = 41,
        nonce_seed: int = 4242,
        monotonic: Any = None,
    ) -> None:
        self.case = case
        self.world: World = seeded_world()
        for _ in range(id_offset):
            # New request, correlation and proposal IDs than the recorder used, so the replay
            # depends on Volatile_Id normalization (13.8), not on equal IDs.
            self.world.ids.request_id()
            self.world.ids.correlation_id()
            self.world.ids.proposal_id()
        self.fixture_api, _ = eval_fixture_api()
        self.runtime = InProcessRuntime(
            self.fixture_api,
            lambda _n: RecordedModel(recording),
            f"recorded:{recording.model_id}",
            random_bytes=fixed_bytes(nonce_seed),  # a different nonce than the recording's
            monotonic=monotonic,
        )
        self.logs = CapturingLogger()

    def run(self) -> tuple[int, dict[str, Any], dict[str, Any]]:
        request = self.case["request"]
        overrides = {"goal": request["goal"], "locale": request["locale"]}
        if request.get("note"):
            overrides["note"] = request["note"]
        with self.logs:
            status, accepted = call(self.world, post_event(body(**overrides)))
            assert status == 202, accepted
            (event,) = self.world.worker.events
            deps = WorkerDeps(
                store=self.world.store,
                artifacts=self.world.artifacts,
                runtime=self.runtime,
                index_loader=FakeIndexLoader.zona_rio(),
                wording=CausalWordingList.load(),  # the contract fixture (A-14)
                clock=self.world.clock,
                ids=self.world.ids,
            )
            handle(event, deps)
            status, view = call(self.world, get_event(accepted["requestId"]))
        item = self.world.store.get(f"PLANREQ#{accepted['requestId']}", "META")
        assert item is not None
        return status, view, item
