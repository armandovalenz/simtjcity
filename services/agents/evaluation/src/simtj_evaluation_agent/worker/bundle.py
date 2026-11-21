"""The evidence the worker loaded as the caller (task 4.1)."""

from typing import Any, Literal

from simtj_evaluation_agent.contracts import ComparisonResult
from simtj_evaluation_agent.models import StrictModel

ResultsKind = Literal["OK", "NOT_FOUND", "CONFLICT", "CHECKSUM_FAILURE"]


class RunEvidence(StrictModel):
    """One run: its status, the ``/results`` outcome, the raw manifest and ``metrics.json`` bytes.

    ``manifest`` and ``run`` are wire dicts (camelCase) so the Insufficient_Data_Check parses
    them with the Contract itself.
    """

    run_id: str
    status: str | None = None
    results_kind: ResultsKind = "OK"
    run: dict[str, Any] | None = None
    manifest: dict[str, Any] | None = None
    metrics_bytes: bytes | None = None


class EvidenceBundle(StrictModel):
    comparison: ComparisonResult
    runs: tuple[RunEvidence, ...]

    def run_evidence(self, run_id: str) -> RunEvidence | None:
        return next((r for r in self.runs if r.run_id == run_id), None)
