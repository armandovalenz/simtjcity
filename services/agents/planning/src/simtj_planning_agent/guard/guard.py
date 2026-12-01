"""Output_Guard (design "Output_Guard"; Requirements 3, 4, 10.7, 14).

``guard_output`` turns raw model text into a stored-quality ``PlanningProposal`` or a
rejection. Everything is deterministic and local: no model, network or clock. The guard never
substitutes, sorts or rewrites an ID (4.3); kept operations are the model's own objects.
A candidate that fails a check is removed, and the first failing check, in a fixed order, is
its reason. The guard does not run the Patch_Set_Validator: mechanical validation happens
when a human approves (the Approval_Endpoint), so ``validated`` stays ``false`` (4.7).
"""

import re
from dataclasses import dataclass
from typing import Any, Literal, NamedTuple

from simtj_contracts import (
    GOAL_METRIC,
    ContractIssues,
    NetworkIdIndex,
    PlanningProposal,
    load_json,
    parse_contract,
)
from simtj_contracts._generated.constants import CURRENT_SCHEMA_VERSION
from simtj_contracts.validation import ContractValidationError

from simtj_planning_agent.guard.assumptions import (
    expected_direction_ok,
    has_synthetic_assumption,
    missing_fields,
)
from simtj_planning_agent.guard.numeric import candidate_texts, disallowed_numeric_tokens
from simtj_planning_agent.guard.references import IndexRevisionMismatch, unresolved_references
from simtj_planning_agent.guard.wording import CausalWordingList, find_causal_phrases, note_echo
from simtj_planning_agent.tools.ledger import ToolLedger

type RejectionReason = Literal[
    "SCHEMA",
    "APPROVAL_FLAGS",
    "MISSING_FIELDS",
    "SYNTHETIC_ASSUMPTION_MISSING",
    "EXPECTED_DIRECTION_METRIC",
    "CAUSAL_WORDING",
    "NOTE_ECHO",
    "NUMERIC_TOKEN",
    "UNKNOWN_REFERENCE",
]
type AttemptError = Literal["NOT_JSON", "TOP_LEVEL_SCHEMA", "NO_CANDIDATE"]

_CANDIDATE_PATH = re.compile(r"^/candidates/([0-9]+)(?:/|$)")


@dataclass(frozen=True, slots=True)
class GuardContext:
    """Server-side invocation context. The model's values for these fields are overwritten."""

    proposal_id: str
    project_id: str
    source_scenario_version_id: str
    base_network_revision_id: str
    demand_revision_id: str
    goal: str
    locale: str
    correlation_id: str
    created_at: str
    note: str | None = None  # in memory only, for the NOTE_ECHO check
    source_request_id: str | None = None  # the stored recommendation's request (4a.4)


class Rejection(NamedTuple):
    candidate_index: int
    reason: RejectionReason
    detail: tuple[str, ...] = ()  # unresolved IDs (at most 10); offending tokens are not kept
    unresolved_count: int = 0


class GuardResult(NamedTuple):
    proposal: PlanningProposal | None  # None: the attempt is rejected
    rejections: tuple[Rejection, ...]
    attempt_error: AttemptError | None


def _overlay(doc: dict[str, Any], ctx: GuardContext) -> dict[str, Any]:
    """Server-set fields replace whatever the model wrote (3.3, 14.6)."""
    out = dict(doc)
    out.update(
        {
            "schemaVersion": CURRENT_SCHEMA_VERSION["PlanningProposal"],
            "proposalId": ctx.proposal_id,
            "projectId": ctx.project_id,
            "sourceScenarioVersionId": ctx.source_scenario_version_id,
            "baseNetworkRevisionId": ctx.base_network_revision_id,
            "goal": ctx.goal,
            "locale": ctx.locale,
            "correlationId": ctx.correlation_id,
            "createdAt": ctx.created_at,
        }
    )
    # Server-set like the rest: a value the model wrote is dropped when there is none.
    if ctx.source_request_id is None:
        out.pop("sourceRequestId", None)
    else:
        out["sourceRequestId"] = ctx.source_request_id
    return out


def _schema_failure(issues: ContractIssues, live: list[int]) -> tuple[set[int], bool]:
    """Split issues into candidates to remove (original indices) and a top-level failure."""
    remove: set[int] = set()
    top_level = False
    for issue in issues.field_errors:
        match = _CANDIDATE_PATH.match(issue.path)
        if match is None or int(match.group(1)) >= len(live):
            top_level = True
        else:
            remove.add(live[int(match.group(1))])
    return remove, top_level


def _first_failing_check(
    candidate: dict[str, Any],
    ctx: GuardContext,
    index: NetworkIdIndex,
    ledger: ToolLedger,
    wording: CausalWordingList,
) -> Rejection | None:
    """The first failing check for one schema-valid candidate, in the fixed order."""
    placeholder = -1  # the caller fills in the candidate index
    if missing_fields(candidate):
        return Rejection(placeholder, "MISSING_FIELDS")
    if not has_synthetic_assumption(candidate, ctx.locale, ctx.demand_revision_id):
        return Rejection(placeholder, "SYNTHETIC_ASSUMPTION_MISSING")
    if not expected_direction_ok(candidate, ctx.goal):
        return Rejection(placeholder, "EXPECTED_DIRECTION_METRIC")
    texts = candidate_texts(candidate)
    if any(find_causal_phrases(text, wording) for text in texts):
        return Rejection(placeholder, "CAUSAL_WORDING")
    if ctx.note is not None and any(note_echo(text, ctx.note) for text in texts):
        return Rejection(placeholder, "NOTE_ECHO")
    if disallowed_numeric_tokens(
        candidate, ledger, locale=ctx.locale, demand_revision_id=ctx.demand_revision_id
    ):
        return Rejection(placeholder, "NUMERIC_TOKEN")
    unresolved, count = unresolved_references(candidate, ctx.base_network_revision_id, index)
    if count:
        return Rejection(placeholder, "UNKNOWN_REFERENCE", unresolved, count)
    return None


def guard_output(
    raw_output: str | None,
    ctx: GuardContext,
    index: NetworkIdIndex,
    ledger: ToolLedger,
    wording: CausalWordingList,
) -> GuardResult:
    """Validate and filter one model output (steps 1 to 7 of the design)."""
    if index.network_revision_id != ctx.base_network_revision_id:
        raise IndexRevisionMismatch("network id index revision differs from the context")
    assert GOAL_METRIC[ctx.goal]  # an unknown goal is a server bug, not a model fault

    # 1. Parse.
    if raw_output is None:
        return GuardResult(None, (), "NOT_JSON")
    try:
        parsed = load_json(raw_output)
    except ContractValidationError:
        return GuardResult(None, (), "NOT_JSON")
    if not isinstance(parsed, dict):
        return GuardResult(None, (), "NOT_JSON")

    # 2. Overlay the server-set context.
    doc = _overlay(parsed, ctx)

    # 3. Approval flags.
    if doc.get("requiresUserApproval") is not True:
        return GuardResult(None, (), "TOP_LEVEL_SCHEMA")
    candidates = doc.get("candidates")
    if not isinstance(candidates, list) or not all(isinstance(c, dict) for c in candidates):
        return GuardResult(None, (), "TOP_LEVEL_SCHEMA")
    rejections: list[Rejection] = []
    live: list[int] = []
    for position, candidate in enumerate(candidates):
        if "validated" in candidate and candidate["validated"] is not False:
            rejections.append(Rejection(position, "APPROVAL_FLAGS"))
        else:
            live.append(position)
    if not live:
        return GuardResult(None, tuple(rejections), "NO_CANDIDATE")

    # 4. Schema. An issue under /candidates/{c} removes candidate c; any other is top level.
    doc["candidates"] = [candidates[i] for i in live]
    result = parse_contract("PlanningProposal", doc)
    if not result.ok:
        assert result.issues is not None
        remove, top_level = _schema_failure(result.issues, live)
        if top_level or not remove:
            return GuardResult(None, tuple(rejections), "TOP_LEVEL_SCHEMA")
        rejections += [Rejection(i, "SCHEMA") for i in sorted(remove)]
        live = [i for i in live if i not in remove]
        if not live:
            return GuardResult(None, tuple(rejections), "NO_CANDIDATE")

    # 5. Per-candidate checks, first failure wins.
    kept: list[int] = []
    for position in live:
        failure = _first_failing_check(candidates[position], ctx, index, ledger, wording)
        if failure is None:
            kept.append(position)
        else:
            rejections.append(failure._replace(candidate_index=position))

    # 6. No candidate left.
    rejections.sort(key=lambda r: r.candidate_index)
    if not kept:
        return GuardResult(None, tuple(rejections), "NO_CANDIDATE")

    # 7. Parse the remaining document again so what is stored is a valid contract.
    doc["candidates"] = [candidates[i] for i in kept]
    final = parse_contract("PlanningProposal", doc)
    if not final.ok or not isinstance(final.value, PlanningProposal):
        return GuardResult(None, tuple(rejections), "TOP_LEVEL_SCHEMA")
    return GuardResult(final.value, tuple(rejections), None)
