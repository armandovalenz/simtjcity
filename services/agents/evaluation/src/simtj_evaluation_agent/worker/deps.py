"""Dependencies of the Evaluation_Worker (task 11.6)."""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Protocol

from simtj_evaluation_agent.evidence import EvidenceReader
from simtj_evaluation_agent.ports import ArtifactStore, Clock, EvaluationStore, IdSource
from simtj_evaluation_agent.worker.invoke import RuntimeInvoker


class EventLogger(Protocol):
    def __call__(self, event: str, **fields: Any) -> Any: ...


@dataclass(frozen=True)
class WorkerConfig:
    """Values the handler reads from the environment (never a literal in source)."""

    model_id: str
    prompt_version: str
    tool_set_version: str


@dataclass(frozen=True)
class WorkerDeps:
    store: EvaluationStore
    artifacts: ArtifactStore
    runtime: RuntimeInvoker
    evidence_factory: Callable[[str, str], EvidenceReader]  # (accessToken, correlationId)
    clock: Clock
    ids: IdSource
    log: EventLogger
    config: WorkerConfig
