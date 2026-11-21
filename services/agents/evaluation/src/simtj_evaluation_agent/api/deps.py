"""Dependencies and the resolved caller for the Evaluation_API (tasks 10.2 and 10.5)."""

from dataclasses import dataclass, field

from simtj_evaluation_agent.api.comparison_client import ComparisonClient
from simtj_evaluation_agent.ports import (
    ArtifactReader,
    Clock,
    EvaluationStore,
    IdSource,
    WorkerInvoker,
)


@dataclass(frozen=True)
class ApiDeps:
    store: EvaluationStore
    artifacts: ArtifactReader
    comparisons: ComparisonClient
    worker: WorkerInvoker
    clock: Clock
    ids: IdSource


@dataclass(frozen=True)
class Caller:
    """What steps 1 to 3 resolved. ``role`` comes from the validated token claim only (1.6)."""

    sub: str
    role: str | None
    access_token: str = field(repr=False)
    correlation_id: str
    project_id: str
    is_member: bool
    project_exists: bool
