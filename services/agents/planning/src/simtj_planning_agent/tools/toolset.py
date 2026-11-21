"""The four Planning_Tools (Requirement 2; design "Planning_Tools").

Scope comes only from the invocation payload (2.3): every tool ignores the model's input. Each
read goes through ``SimtjReadClient`` as the caller; results are shaped, capped, recorded in the
Tool_Ledger by this code (never by the model) and returned inside an untrusted block (11.4). A
denied or failed read is returned as a data-free tool error, not raised (2.2). Reads are
memoized per attempt.
"""

import hashlib
from collections.abc import AsyncGenerator, Callable, Mapping
from dataclasses import dataclass
from typing import Any, Final, Literal

from simtj_contracts import parse_contract
from simtj_contracts.canonical_json import canonical_json
from strands.types.tools import AgentTool, ToolResult, ToolSpec, ToolUse

from simtj_planning_agent.agent.untrusted import wrap_untrusted
from simtj_planning_agent.tools.caps import HttpOutcome, cap_result, payload_size, to_tool_error
from simtj_planning_agent.tools.ledger import ToolLedger
from simtj_planning_agent.tools.roads import Roads, parse_roads
from simtj_planning_agent.tools.shaping import (
    NO_VERIFIED_RUN,
    SHAPING_VERSION,
    baseline_metrics,
    network_summary,
    select_verified_run,
    signal_programs,
    transit_routes,
)
from simtj_planning_agent.tools.simtj_client import SimtjReadClient

type ToolName = Literal[
    "get_network_summary", "get_signal_programs", "get_transit_routes", "get_baseline_run_metrics"
]
TOOL_NAMES: Final[tuple[ToolName, ...]] = (
    "get_network_summary",
    "get_signal_programs",
    "get_transit_routes",
    "get_baseline_run_metrics",
)
_DESCRIPTIONS: Final[Mapping[str, str]] = {
    "get_network_summary": "Road segments (canonical edges) and intersections of the bound "
    "network revision. Takes no arguments.",
    "get_signal_programs": "Signalized intersections with their phase durations in seconds. "
    "Takes no arguments.",
    "get_transit_routes": "Transit routes with their stops and headways. Takes no arguments.",
    "get_baseline_run_metrics": "Measured metrics of the newest verified simulation run of the "
    "source scenario version, or available false. Takes no arguments.",
}
_INPUT_SCHEMA: Final = {"type": "object", "properties": {}, "additionalProperties": True}


def tool_spec(name: str) -> ToolSpec:
    return {
        "name": name,
        "description": _DESCRIPTIONS[name],
        "inputSchema": {"json": _INPUT_SCHEMA},
    }


TOOL_SPECS: Final = tuple(tool_spec(name) for name in TOOL_NAMES)
TOOL_SET_VERSION: Final = hashlib.sha256(
    (canonical_json([dict(s) for s in TOOL_SPECS]) + "\n" + SHAPING_VERSION).encode("utf-8")
).hexdigest()


@dataclass(frozen=True, slots=True)
class BoundScope:
    """From the invocation payload only (2.3)."""

    project_id: str
    area_id: str
    scenario_id: str
    source_scenario_version_id: str
    network_revision_id: str
    demand_revision_id: str
    correlation_id: str

    @classmethod
    def from_payload(cls, wire: Mapping[str, Any]) -> "BoundScope":
        return cls(
            project_id=wire["projectId"],
            area_id=wire["areaId"],
            scenario_id=wire["scenarioId"],
            source_scenario_version_id=wire["sourceScenarioVersionId"],
            network_revision_id=wire["baseNetworkRevisionId"],
            demand_revision_id=wire["demandRevisionId"],
            correlation_id=wire["correlationId"],
        )


class _ToolError(Exception):
    def __init__(self, payload: dict[str, Any]) -> None:
        super().__init__("tool error")
        self.payload = payload


def _ok_or_raise(outcome: HttpOutcome) -> Any:
    error = to_tool_error(outcome)
    if error is not None:
        raise _ToolError(error)
    return outcome.body


_NOT_FOUND: Final = {"error": {"code": "NOT_FOUND"}}


class PlanningToolset:
    def __init__(
        self, scope: BoundScope, client: SimtjReadClient, ledger: ToolLedger, nonce: str
    ) -> None:
        self.scope = scope
        self._client = client
        self.ledger = ledger
        self._nonce = nonce
        self._memo: dict[str, Any] = {}

    # ------------------------------------------------------------------- reads (memoized)
    def _memoized(self, key: str, read: Callable[[], Any]) -> Any:
        if key not in self._memo:
            try:
                self._memo[key] = ("ok", read())
            except _ToolError as error:
                self._memo[key] = ("error", error.payload)
        kind, value = self._memo[key]
        if kind == "error":
            raise _ToolError(value)
        return value

    def _area_ready(self) -> None:
        def read() -> None:
            s = self.scope
            body = _ok_or_raise(
                self._client.get_json(f"/projects/{s.project_id}/areas/{s.area_id}")
            )
            parsed = parse_contract("StudyArea", body)
            area = parsed.value if parsed.ok else None
            if (
                area is None
                or area.status != "READY"
                or area.network_revision_id != s.network_revision_id
            ):
                raise _ToolError(dict(_NOT_FOUND))

        self._memoized("area", read)

    def _roads(self) -> Roads:
        def read() -> Roads:
            self._area_ready()
            s = self.scope
            path = (
                f"/projects/{s.project_id}/areas/{s.area_id}/revisions/"
                f"{s.network_revision_id}/artifacts/roads"
            )
            presigned = _ok_or_raise(self._client.get_json(path))
            if not parse_contract("PresignedArtifact", presigned).ok:
                raise _ToolError({"error": {"code": "SERVICE_UNAVAILABLE"}})
            document = _ok_or_raise(self._client.get_presigned(presigned["url"]))
            try:
                roads = parse_roads(document)
            except ValueError as error:
                raise _ToolError({"error": {"code": "SERVICE_UNAVAILABLE"}}) from error
            if roads.network_revision_id != s.network_revision_id:
                raise _ToolError(dict(_NOT_FOUND))
            return roads

        result: Roads = self._memoized("roads", read)
        return result

    def _baseline(self) -> dict[str, Any]:
        def read() -> dict[str, Any]:
            s = self.scope
            page_body = _ok_or_raise(self._client.get_json(f"/scenarios/{s.scenario_id}/runs"))
            if not parse_contract("RunPage", page_body).ok:
                raise _ToolError({"error": {"code": "SERVICE_UNAVAILABLE"}})
            runs = []
            for raw in page_body["items"]:
                parsed = parse_contract("Run", raw)
                if parsed.ok:
                    runs.append(parsed.value)
            run = select_verified_run(runs, s.source_scenario_version_id)
            if run is None:
                return dict(NO_VERIFIED_RUN)
            outcome = self._client.get_json(f"/runs/{run.run_id}/results")
            if outcome.status == 409:  # results not verified (run-read)
                return dict(NO_VERIFIED_RUN)
            view = _ok_or_raise(outcome)
            if not parse_contract("RunResultsView", view).ok:
                raise _ToolError({"error": {"code": "SERVICE_UNAVAILABLE"}})
            key = view["manifest"]["metricsKey"]
            urls = [u["url"] for u in view["urls"] if u["s3Key"] == key]
            if not urls:
                return dict(NO_VERIFIED_RUN)
            metrics = parse_contract(
                "RunMetrics", _ok_or_raise(self._client.get_presigned(urls[0]))
            )
            if not metrics.ok or metrics.value.run_id != run.run_id:
                return dict(NO_VERIFIED_RUN)
            return baseline_metrics(run, metrics.value)

        result: dict[str, Any] = self._memoized("baseline", read)
        return result

    # ------------------------------------------------------------------- tools
    def _shaped(self, name: ToolName) -> dict[str, Any]:
        if name == "get_network_summary":
            return cap_result(network_summary(self._roads()))
        if name == "get_signal_programs":
            return cap_result(signal_programs(self._roads()))
        if name == "get_transit_routes":
            return cap_result(transit_routes(self._roads()))
        return cap_result(self._baseline())

    def invoke(self, name: ToolName, model_args: Mapping[str, Any] | None = None) -> str:
        """Run one tool. ``model_args`` is ignored on purpose (2.3)."""
        del model_args
        if name not in TOOL_NAMES:
            raise ValueError("unknown tool")
        try:
            payload = self._shaped(name)
        except _ToolError as error:
            self.ledger.record(name, ok=False, error_code=error.payload["error"]["code"])
            return wrap_untrusted(name, error.payload, self._nonce)
        self.ledger.record(
            name,
            ok=True,
            result=payload,
            result_bytes=payload_size(payload),
            truncated=bool(payload.get("truncated", False)),
        )
        return wrap_untrusted(name, payload, self._nonce)

    def tools(self) -> tuple[AgentTool, AgentTool, AgentTool, AgentTool]:
        a, b, c, d = (PlanningTool(name, self) for name in TOOL_NAMES)
        return a, b, c, d


class PlanningTool(AgentTool):
    """One custom Strands tool created from code (no MCP, no tool loading; 2.1, 11.2)."""

    def __init__(self, name: ToolName, toolset: PlanningToolset) -> None:
        super().__init__()
        self._name = name
        self._toolset = toolset

    @property
    def tool_name(self) -> str:
        return self._name

    @property
    def tool_spec(self) -> ToolSpec:
        return tool_spec(self._name)

    @property
    def tool_type(self) -> str:
        return "python"

    async def stream(
        self, tool_use: ToolUse, invocation_state: dict[str, Any], **kwargs: Any
    ) -> AsyncGenerator[Any, None]:
        text = self._toolset.invoke(self._name, tool_use.get("input"))
        result: ToolResult = {
            "toolUseId": tool_use["toolUseId"],
            "status": "success",
            "content": [{"text": text}],
        }
        yield result
