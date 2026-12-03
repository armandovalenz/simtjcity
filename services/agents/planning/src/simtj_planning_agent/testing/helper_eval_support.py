"""AI Helper Eval_Dataset support (test support, not exported).

A case is ``evals/helper/cases/<caseId>.json``: a chat request, optional SYNTHETIC world
overrides (route and edge names), the authored model ``turns`` and the ``expect`` block. The
recorder (``evals/helper/record.py``) replays the turns through the real Strands loop and tools
and stores the model stream per request hash in ``evals/helper/recordings``. The suite replays
that recording with ``RecordedModel``. The model is never live here and the authored replies
test the code around the model (tools, guards, citations), not model quality.
"""

from collections.abc import AsyncGenerator
from dataclasses import dataclass, field
from typing import Any, Final

from simtj_contracts import load_json

from simtj_planning_agent.agent.recorded_model import RecordedModel, Recording
from simtj_planning_agent.helper.chat import HelperResult, run_helper_chat
from simtj_planning_agent.testing.eval_support import EVALS_DIR
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    SUB_A,
    chat_request,
    helper_api,
    make_deps,
    make_token,
)
from simtj_planning_agent.testing.scenario_world import (
    comparison_summary,
    failed_run,
    recommendation_record,
    running_run,
    second_succeeded_run,
)
from simtj_planning_agent.testing.scripted_model import ScriptedModel

HELPER_EVALS_DIR: Final = EVALS_DIR / "helper"
HELPER_CASES_DIR: Final = HELPER_EVALS_DIR / "cases"
HELPER_RECORDINGS_DIR: Final = HELPER_EVALS_DIR / "recordings"
TOKEN: Final = make_token(SUB_A)


def helper_case_ids() -> list[str]:
    return sorted(p.stem for p in HELPER_CASES_DIR.glob("*.json"))


def load_helper_case(case_id: str) -> dict[str, Any]:
    result: dict[str, Any] = load_json((HELPER_CASES_DIR / f"{case_id}.json").read_bytes())
    return result


def load_helper_recording(case_id: str) -> Recording:
    return Recording.from_wire(load_json((HELPER_RECORDINGS_DIR / f"{case_id}.json").read_bytes()))


def case_request(case: dict[str, Any]) -> dict[str, Any]:
    """The ``HelperChatRequest`` of a case: the shared defaults plus the case's overrides."""
    request = chat_request(**case["request"])
    if case.get("omitNetwork"):
        for key in ("areaId", "networkRevisionId"):
            request.pop(key, None)
    return request


@dataclass
class SpyRecordedModel(RecordedModel):
    """A ``RecordedModel`` that keeps the messages it was sent (for the independent checks)."""

    sent: list[Any] = field(default_factory=list)

    def __init__(self, recording: Recording) -> None:
        super().__init__(recording)
        self.sent = []

    async def stream(
        self,
        messages: Any,
        tool_specs: Any = None,
        system_prompt: str | None = None,
        **kwargs: Any,
    ) -> AsyncGenerator[Any, None]:
        self.sent.append(list(messages))
        async for event in super().stream(messages, tool_specs, system_prompt, **kwargs):
            yield event


def run_helper_case(case: dict[str, Any], model: Any) -> HelperResult:
    api = helper_api(
        route_names=case.get("routeNames"),
        edge_names=case.get("edgeNames"),
        signal_programs=case.get("signalPrograms"),  # SYNTHETIC phase durations (FAKE)
    )
    world = case.get("world", {})  # SYNTHETIC scenario-world overrides (names, failed run)
    api.world.names.update(world.get("names", {}))
    if world.get("failedRun"):
        api.world.extra_runs.append(failed_run())
    if world.get("runningRun"):
        api.world.extra_runs.append(running_run())
    if "edgeMetrics" in world:  # SYNTHETIC per-edge whole-run figures (FAKE)
        api.world.edge_metrics = world["edgeMetrics"]
    if world.get("noBaselineRun"):
        api.with_baseline_run = False
    _delegation_world(api, world)
    deps, _ = make_deps(api, [])
    deps.model = lambda: model
    deps.delegation_enabled = bool(case.get("delegation"))  # SPIN_DELEGATION_ENABLED of the case
    token = make_token(SUB_A, case["role"]) if "role" in case else TOKEN  # optional Caller_Role
    return run_helper_chat(case_request(case), token, CORRELATION_ID, deps)


def _delegation_world(api: Any, world: dict[str, Any]) -> None:
    """SYNTHETIC delegation data of a case (FAKE): runs, comparisons, reports, stored records.

    ``secondRun`` adds a SUCCEEDED run next to the baseline run (comparable runs), ``comparison``
    a comparison of the two, ``report`` an evaluation report of it, ``failRuns`` makes the run
    list answer 403 (the stage is then unknown), and ``recommendations`` lists stored records
    (each ``{"text", "targets"?, "overrides"?}``).
    """
    if world.get("secondRun"):
        api.world.extra_runs.append(second_succeeded_run())
    if world.get("comparison") or world.get("report"):
        api.world.comparisons.append(comparison_summary())
    if world.get("report"):
        api.world.reports[comparison_summary()["comparisonId"]] = [
            {
                "requestId": "req-fixture-evaluation",
                "reportId": "rep-fixture",
                "goal": None,
                "locale": "en-US",
                "createdAt": "2026-11-02T14:00:00.000Z",
            }
        ]
    if world.get("failRuns"):
        api.world.fail["runs"] = 403
    for item in world.get("recommendations", []):
        entry: dict[str, Any] = {"text": item["text"]}
        if "targets" in item:
            entry["targets"] = item["targets"]
        record = recommendation_record(recommendations=[entry], **item.get("overrides", {}))
        api.world.recommendations.append(record)


def scripted_model(case: dict[str, Any]) -> ScriptedModel:
    return ScriptedModel(case["turns"])


def tool_results_text(sent: list[Any]) -> list[str]:
    """Every tool-result string the model was sent over a turn (last request has them all)."""
    texts: list[str] = []
    for message in sent[-1] if sent else []:
        for block in message.get("content", []):
            if "toolResult" in block:
                texts += [c["text"] for c in block["toolResult"]["content"] if "text" in c]
    return texts


def tools_called(sent: list[Any]) -> list[str]:
    names: list[str] = []
    for message in sent[-1] if sent else []:
        for block in message.get("content", []):
            if "toolUse" in block:
                names.append(block["toolUse"]["name"])
    return names
