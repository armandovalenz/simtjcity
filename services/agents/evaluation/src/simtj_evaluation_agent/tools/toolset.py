"""The three read-only Evaluation_Tools (task 13.6, Requirement 8).

Scope comes from the invocation payload only (8.2): every handler discards the model's input, and
run IDs and patch set paths come only from the bound comparison's ``provenance``. Each result is
shaped (allowlist), capped, recorded in the Tool_Ledger and returned inside an untrusted block.
Reads are memoized per attempt. HTTP failures become data-free tool errors (8.6).
"""

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final

from strands.tools.tools import PythonAgentTool
from strands.types.tools import AgentTool, ToolResult, ToolSpec, ToolUse

from simtj_evaluation_agent.agent.untrusted import wrap_untrusted
from simtj_evaluation_agent.contracts import load_json, parse_contract
from simtj_evaluation_agent.evidence import EvidenceReader, Response
from simtj_evaluation_agent.tools.caps import cap_comparison, cap_result, to_tool_error
from simtj_evaluation_agent.tools.ledger import ToolLedger
from simtj_evaluation_agent.tools.shaping import (
    comparison_payload,
    manifest_summary,
    patch_set_diff,
    run_manifest_payload,
)
from simtj_evaluation_agent.tools.specs import TOOL_NAMES, TOOL_SPECS

REQUEST_HEADERS_ATTRIBUTE: Final = "request_headers"
TOKEN_HEADER: Final = "X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token"
_ERROR_CODES: Final = ("UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND", "SERVICE_UNAVAILABLE")


@dataclass(frozen=True)
class BoundScope:
    """From the invocation payload only (8.2)."""

    project_id: str
    comparison_id: str
    correlation_id: str


def access_token_from_context(context: Any) -> str | None:
    """The caller's token from the allowlisted runtime header, matched case-insensitively."""
    headers: Mapping[str, str] | None = getattr(context, REQUEST_HEADERS_ATTRIBUTE, None)
    for name, value in (headers or {}).items():
        if name.lower() == TOKEN_HEADER.lower() and isinstance(value, str) and value:
            return value
    return None


def _error_payload(code: str) -> dict[str, Any]:
    return {"error": {"code": code if code in _ERROR_CODES else "SERVICE_UNAVAILABLE"}}


class EvaluationToolset:
    def __init__(
        self, scope: BoundScope, reader: EvidenceReader, ledger: ToolLedger, nonce: str
    ) -> None:
        self._scope = scope
        self._reader = reader
        self.ledger = ledger
        self._nonce = nonce
        self._memo: dict[str, dict[str, Any]] = {}
        self._comparison: Mapping[str, Any] | None = None

    # -- the three tools -----------------------------------------------------------------
    def tools(self) -> tuple[AgentTool, AgentTool, AgentTool]:
        built = tuple(self._build(spec) for spec in TOOL_SPECS)
        assert len(built) == len(TOOL_NAMES) == 3
        return built  # type: ignore[return-value]

    def _build(self, spec: Mapping[str, Any]) -> AgentTool:
        name = spec["name"]
        tool_spec: ToolSpec = {
            "name": name,
            "description": spec["description"],
            "inputSchema": {"json": spec["inputSchema"]},
        }

        def handler(tool_use: ToolUse, **_: Any) -> ToolResult:
            # The model's input is discarded on purpose (8.2).
            return self.invoke(name, {}, tool_use_id=tool_use["toolUseId"])

        return PythonAgentTool(name, tool_spec, handler)

    def invoke(
        self, name: str, model_args: Mapping[str, Any], *, tool_use_id: str = "tool-use"
    ) -> ToolResult:
        """Run one tool. ``model_args`` is ignored."""
        del model_args
        if name not in TOOL_NAMES:
            raise KeyError(name)
        if name not in self._memo:
            self._memo[name] = self._run(name)
        outcome = self._memo[name]
        block = wrap_untrusted(name, outcome["payload"], self._nonce)
        return {
            "toolUseId": tool_use_id,
            "status": "error" if outcome["error"] else "success",
            "content": [{"text": block}],
        }

    def _run(self, name: str) -> dict[str, Any]:
        payload = {
            "get_comparison_result": self._comparison_result,
            "get_run_manifests": self._run_manifests,
            "get_patch_set_diff": self._patch_set_diff,
        }[name]()
        failed = "error" in payload
        if failed:
            self.ledger.record_error(name, payload["error"]["code"])
        else:
            self.ledger.record_result(name, payload, truncated=bool(payload.get("truncated")))
        return {"payload": payload, "error": failed}

    # -- reads -------------------------------------------------------------------------
    def _get(self, path: str) -> tuple[Response, dict[str, Any] | None]:
        response = self._reader.get_json(path)
        error = to_tool_error(response.outcome)
        return response, error

    def _load_comparison(self) -> tuple[Mapping[str, Any] | None, dict[str, Any] | None]:
        if self._comparison is not None:
            return self._comparison, None
        response, error = self._get(f"/comparisons/{self._scope.comparison_id}")
        if error is not None:
            return None, error
        body = response.body
        if (
            not isinstance(body, Mapping)
            or body.get("comparisonId") != self._scope.comparison_id
            or body.get("projectId") != self._scope.project_id
            or not parse_contract("ComparisonResult", dict(body)).ok
        ):
            return None, _error_payload("NOT_FOUND")  # not the bound comparison: no data
        self._comparison = body
        return body, None

    def _comparison_result(self) -> dict[str, Any]:
        comparison, error = self._load_comparison()
        if error is not None or comparison is None:
            return error or _error_payload("SERVICE_UNAVAILABLE")
        return cap_comparison(comparison_payload(dict(comparison)))

    def _run_manifests(self) -> dict[str, Any]:
        comparison, error = self._load_comparison()
        if error is not None or comparison is None:
            return error or _error_payload("SERVICE_UNAVAILABLE")
        summaries: list[dict[str, Any]] = []
        for entry in comparison["provenance"]:  # run IDs come only from the bound comparison
            run_id = entry["runId"]
            run_response, error = self._get(f"/runs/{run_id}")
            if error is not None:
                return error
            results, error = self._get(f"/runs/{run_id}/results")
            if error is not None:
                return error
            body = results.body if isinstance(results.body, Mapping) else {}
            run = parse_contract("Run", run_response.body)
            manifest = parse_contract("ResultManifest", body.get("manifest"))
            if not (run.ok and manifest.ok):
                return _error_payload("SERVICE_UNAVAILABLE")
            summaries.append(manifest_summary(run.value, manifest.value))
        return cap_result(run_manifest_payload(summaries), frozenset({"runs"}))

    def _patch_set(self, entry: Mapping[str, Any]) -> tuple[Any, dict[str, Any] | None]:
        path = (
            f"/projects/{self._scope.project_id}/scenarios/{entry['scenarioId']}"
            f"/versions/{entry['scenarioVersionId']}/artifacts/interventions"
        )
        response, error = self._get(path)
        if error is not None:
            return None, error
        presigned = parse_contract("PresignedArtifact", response.body)
        if not presigned.ok:
            return None, _error_payload("SERVICE_UNAVAILABLE")
        fetched, content = self._reader.get_presigned(presigned.value.url)
        if not fetched.ok or content is None:
            return None, _error_payload("SERVICE_UNAVAILABLE")
        try:
            patch_set = parse_contract("PatchSet", load_json(content))
        except ValueError:
            return None, _error_payload("SERVICE_UNAVAILABLE")
        if not patch_set.ok:
            return None, _error_payload("SERVICE_UNAVAILABLE")
        return patch_set.value, None

    def _patch_set_diff(self) -> dict[str, Any]:
        comparison, error = self._load_comparison()
        if error is not None or comparison is None:
            return error or _error_payload("SERVICE_UNAVAILABLE")
        by_run = {e["runId"]: e for e in comparison["provenance"]}
        baseline, error = self._patch_set(by_run[comparison["baselineRunId"]])
        if error is not None:
            return error
        candidates: list[dict[str, Any]] = []
        for run_id in comparison["comparisonRunIds"]:
            candidate, error = self._patch_set(by_run[run_id])
            if error is not None:
                return error
            diff = patch_set_diff(baseline, candidate)
            candidates.append({"candidateRunId": run_id, **diff})
        payload = cap_result({"candidates": candidates}, frozenset())
        payload["truncated"] = bool(payload.get("truncated")) or any(
            c["truncated"] for c in candidates
        )
        return payload
