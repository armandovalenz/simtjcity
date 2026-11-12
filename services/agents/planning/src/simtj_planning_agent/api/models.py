"""Internal models of the Planning_API (not contracts; they never leave this package).

``PlanningRequestItem`` is the DynamoDB item ``PLANREQ#<requestId>`` / ``META`` (design
"Planning_Request item"). Wire names are camelCase. It holds metadata only: no note, prompt,
model text or token (A-07).
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from simtj_contracts import ErrorEnvelope


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)


class RejectionRecord(_Strict):
    candidate_index: int = Field(alias="candidateIndex", ge=0, le=4)
    reason: str
    unresolved_ids: list[str] = Field(alias="unresolvedIds", default_factory=list, max_length=10)
    unresolved_id_count: int = Field(alias="unresolvedIdCount", default=0, ge=0)


class UsageRecord(_Strict):
    attempts: int = Field(ge=0, le=10)
    input_tokens: int = Field(alias="inputTokens", ge=0)
    output_tokens: int = Field(alias="outputTokens", ge=0)
    agent_latency_ms: int = Field(alias="agentLatencyMs", ge=0)


class PlanningRequestItem(_Strict):
    request_id: str = Field(alias="requestId")
    project_id: str = Field(alias="projectId")
    area_id: str = Field(alias="areaId")
    scenario_id: str = Field(alias="scenarioId")
    source_scenario_version_id: str = Field(alias="sourceScenarioVersionId")
    base_network_revision_id: str = Field(alias="baseNetworkRevisionId")
    demand_revision_id: str = Field(alias="demandRevisionId")
    goal: str
    locale: Literal["es-MX", "en-US"]
    status: Literal["QUEUED", "RUNNING", "SUCCEEDED", "FAILED"]
    created_at: str = Field(alias="createdAt")
    started_at: str | None = Field(alias="startedAt", default=None)
    finished_at: str | None = Field(alias="finishedAt", default=None)
    attempt: int = Field(default=0, ge=0, le=10)
    created_by: str = Field(alias="createdBy")  # audit only, grants nothing (1.13)
    caller_role: str | None = Field(alias="callerRole", default=None)  # 7.1 log line only
    correlation_id: str = Field(alias="correlationId")
    result_s3_key: str | None = Field(alias="resultS3Key", default=None)
    result_checksum: str | None = Field(alias="resultChecksum", default=None)
    failure: ErrorEnvelope | None = None
    failure_category: str | None = Field(alias="failureCategory", default=None)
    rejections: list[RejectionRecord] = Field(default_factory=list, max_length=5)
    model_id: str | None = Field(alias="modelId", default=None)
    prompt_version: str | None = Field(alias="promptVersion", default=None)
    tool_set_version: str | None = Field(alias="toolSetVersion", default=None)
    usage: UsageRecord | None = None
    project_items_pk: str = Field(alias="ProjectItemsPK")
