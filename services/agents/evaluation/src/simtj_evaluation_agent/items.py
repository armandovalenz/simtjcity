"""The Evaluation_Request item model (design "Data Models"). Builders come in task 9.2.

Metadata only, under 16 KB (7.8). No prompt, model text or token is stored. Keys:
``PK = EVALREQ#<requestId>``, ``SK = META``; ``ProjectItemsPK`` (EA-22) is set by the builder.
"""

from typing import Any, Literal

from simtj_evaluation_agent.models import StrictModel

RequestStatus = Literal["QUEUED", "RUNNING", "SUCCEEDED", "INSUFFICIENT_DATA", "FAILED"]


class EvaluationRequestItem(StrictModel):
    request_id: str
    project_id: str
    comparison_id: str | None
    goal: str | None
    locale: str
    status: RequestStatus
    created_at: str
    created_by: str
    correlation_id: str
    evaluation_key: str | None = None
    attempt: int = 0
    started_at: str | None = None
    finished_at: str | None = None
    report_id: str | None = None
    result_s3_key: str | None = None
    result_checksum: str | None = None
    insufficient_runs: tuple[dict[str, Any], ...] | None = None
    suggested_action: Literal["RERUN"] | None = None
    failure: dict[str, Any] | None = None
    failure_category: str | None = None
    guard_reject_reasons: tuple[str, ...] = ()
    model_id: str | None = None
    prompt_version: str | None = None
    tool_set_version: str | None = None
    usage: dict[str, int] | None = None
