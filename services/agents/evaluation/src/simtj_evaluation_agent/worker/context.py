"""Guard context and comparability notes built by the worker (task 4.4, 2.3, 5.1 to 5.3)."""

from dataclasses import dataclass
from decimal import Decimal

from simtj_evaluation_agent.contracts import ComparisonResult
from simtj_evaluation_agent.guard.guard import GuardContext
from simtj_evaluation_agent.guard.limitations import required_limitations
from simtj_evaluation_agent.worker.bundle import EvidenceBundle


@dataclass(frozen=True)
class ReportScope:
    """The request-owned values the report carries (from the Evaluation_Request item)."""

    report_id: str
    project_id: str
    goal: str | None
    locale: str
    correlation_id: str
    created_at: str


@dataclass(frozen=True)
class ContextConfig:
    model_id: str
    prompt_version: str
    tool_set_version: str
    context_values: frozenset[Decimal] = frozenset()


def comparability_notes(c: ComparisonResult) -> tuple[str, ...]:
    """One note per mismatch, in order, with the exact 2.3 template. Empty when comparable."""
    return tuple(
        f"Not comparable: {m.field} differs for run {m.run_id} "
        f"(baseline {m.baseline_value}, candidate {m.candidate_value})."
        for m in c.mismatches
    )


def _id_strings(c: ComparisonResult, scope: ReportScope) -> frozenset[str]:
    ids = {c.comparison_id, scope.report_id, scope.project_id, c.baseline_run_id}
    ids.update(c.comparison_run_ids)
    for entry in c.provenance:
        ids.update(
            {
                entry.run_id,
                entry.scenario_id,
                entry.scenario_version_id,
                entry.network_revision_id,
                entry.demand_revision_id,
            }
        )
    return frozenset(ids)


def build_guard_context(
    scope: ReportScope, bundle: EvidenceBundle, config: ContextConfig
) -> GuardContext:
    c = bundle.comparison
    versions: list[tuple[str, str]] = []
    for run_id in (c.baseline_run_id, *c.comparison_run_ids):
        evidence = bundle.run_evidence(run_id)
        manifest = evidence.manifest if evidence is not None else None
        if manifest is None:
            raise ValueError("a manifest is required to build the guard context")
        versions.append((run_id, manifest["scenarioVersionId"]))  # 5.2: from the manifests
    return GuardContext(
        report_id=scope.report_id,
        project_id=scope.project_id,
        comparison=c,
        goal=scope.goal,
        locale=scope.locale,
        correlation_id=scope.correlation_id,
        created_at=scope.created_at,
        scenario_version_ids=tuple(versions),
        comparability_notes=comparability_notes(c),
        required_limitations=required_limitations(c),
        id_strings=_id_strings(c, scope),
        context_values=config.context_values,
        model_id=config.model_id,
        prompt_version=config.prompt_version,
        tool_set_version=config.tool_set_version,
    )
