"""``propose_scenario_edit``: the Helper's draft of a scenario edit (Requirement 17, pure).

The tool does not persist and does not apply anything. It validates the model's operations,
resolves every reference in the bound network revision, computes the before/after numbers
itself (``Decimal``), and keeps one draft per turn in a turn-scoped holder. The chat returns that
draft as a ``proposeScenarioEdit`` UI action only for a clean turn. The Helper_API (``geo-agent``)
persists it after its own checks, and a human accepts it.

Grounding (17.20 to 17.24): a number in the draft text or the reply is grounded by (a) the user
message and map context, (b) a tool result of the turn, (c) a numeric parameter or an ID digit
run of an operation of the draft, or (d) a Computed_Change number of the draft. This module
supplies (c) and (d). A rejected call adds no number to the Tool_Ledger, so a model cannot make a
number quotable by putting it in a call that fails. One deliberate exception: a
``CYCLE_OUT_OF_RANGE`` refusal carries numbers the tool itself computed with ``Decimal`` (base and
resulting cycle, the contract's allowed range, the feasible uniform phase value). They are
``ProposalRejected.grounded_numbers`` and the toolset records exactly those, never the model's
argument values or ids, so the reply can quote the limit and the feasible option (a tool result).

``opId`` values are minted here from the injected random source, never taken from the model, and
contain no digits so that they cannot widen the set of grounded numbers.
"""

import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import ROUND_CEILING, ROUND_FLOOR, Decimal
from typing import Any, Final

from simtj_contracts import (
    HELPER_COMPUTED_CHANGE_FIELDS,
    MAX_HELPER_PROPOSAL_OPERATIONS,
    MAX_SIGNAL_CYCLE_SECONDS,
    MAX_SIGNAL_PHASE_SECONDS,
    MIN_SIGNAL_CYCLE_SECONDS,
    MIN_SIGNAL_PHASE_SECONDS,
    check_patch_set_references,
    parse_contract,
)

from simtj_planning_agent.guard.assumptions import synthetic_assumption
from simtj_planning_agent.guard.numeric import NUMERIC_TOKEN, allowed_numbers
from simtj_planning_agent.guard.wording import CausalWordingList, find_causal_phrases, note_echo
from simtj_planning_agent.helper.reply_guard import disallowed_number_tokens
from simtj_planning_agent.tools.ledger import ToolLedger
from simtj_planning_agent.tools.roads import Roads

PROPOSE_TOOL_NAME: Final = "propose_scenario_edit"

# Stable rejection codes. The model may retry once inside the tool budget; nothing is repaired.
INVALID_INPUT: Final = "INVALID_INPUT"
NO_OPERATIONS: Final = "NO_OPERATIONS"
TOO_MANY_OPERATIONS: Final = "TOO_MANY_OPERATIONS"
UNKNOWN_OPERATION_TYPE: Final = "UNKNOWN_OPERATION_TYPE"
INVALID_OPERATION: Final = "INVALID_OPERATION"
DUPLICATE_TARGET: Final = "DUPLICATE_TARGET"
UNKNOWN_REFERENCE: Final = "UNKNOWN_REFERENCE"
CYCLE_OUT_OF_RANGE: Final = "CYCLE_OUT_OF_RANGE"
# Signal rules that mirror scenario-engine (``validate/targets.ts``, DC-56): ADD on a junction that
# already has a signal, REMOVE on one that has none, and two operations that cannot share a draft.
INVALID_OPERATION_TARGET: Final = "INVALID_OPERATION_TARGET"
CONFLICTING_OPERATIONS: Final = "CONFLICTING_OPERATIONS"
CAUSAL_WORDING: Final = "CAUSAL_WORDING"
NOTE_ECHO: Final = "NOTE_ECHO"
UNGROUNDED_NUMBER: Final = "UNGROUNDED_NUMBER"
PREDICTED_QUANTITY: Final = "PREDICTED_QUANTITY"
REJECTION_CODES: Final = (
    INVALID_INPUT,
    NO_OPERATIONS,
    TOO_MANY_OPERATIONS,
    UNKNOWN_OPERATION_TYPE,
    INVALID_OPERATION,
    DUPLICATE_TARGET,
    UNKNOWN_REFERENCE,
    CYCLE_OUT_OF_RANGE,
    INVALID_OPERATION_TARGET,
    CONFLICTING_OPERATIONS,
    CAUSAL_WORDING,
    NOTE_ECHO,
    UNGROUNDED_NUMBER,
    PREDICTED_QUANTITY,
)

OPERATION_TYPES: Final = (
    "REVERSE_DIRECTION",
    "SET_EDGE_DIRECTION",
    "SET_SIGNAL_PHASE",
    "UPSERT_TRANSIT_ROUTE",
    "REMOVE_TRANSIT_ROUTE",
    "ADD_TRAFFIC_SIGNAL",
    "REMOVE_TRAFFIC_SIGNAL",
)
SIGNAL_TOPOLOGY_TYPES: Final = frozenset({"ADD_TRAFFIC_SIGNAL", "REMOVE_TRAFFIC_SIGNAL"})
TOP_LEVEL_KEYS: Final = frozenset({"operations", "rationale", "assumptions", "risks"})
# Field names that may be echoed back to the model; anything else is reported as "unknown".
KNOWN_FIELDS: Final = frozenset(
    {
        "operations",
        "rationale",
        "assumptions",
        "risks",
        "opId",
        "type",
        "edgeId",
        "direction",
        "junctionId",
        "phaseId",
        "durationSeconds",
        "routeId",
        "name",
        "mode",
        "stopIds",
        "headwayMinutes",
        "expectedEdgeRevision",
    }
)
MAX_REJECTIONS: Final = MAX_HELPER_PROPOSAL_OPERATIONS
MAX_COMPUTED_CHANGES: Final = MAX_HELPER_PROPOSAL_OPERATIONS
assert set(HELPER_COMPUTED_CHANGE_FIELDS) == {
    "phaseDurationSeconds",
    "cycleSeconds",
    "headwayMinutes",
}


# ------------------------------------------------------------------------------- rejection


@dataclass(frozen=True, slots=True)
class Rejection:
    code: str
    op_id: str | None = None
    ids: tuple[str, ...] = ()
    field: str | None = None
    tokens: tuple[str, ...] = ()
    # Tool-computed integers (name, value) of a ``CYCLE_OUT_OF_RANGE`` refusal; see the module doc.
    numbers: tuple[tuple[str, int], ...] = ()

    def to_wire(self) -> dict[str, Any]:
        out: dict[str, Any] = {"code": self.code}
        if self.op_id is not None:
            out["opId"] = self.op_id
        if self.ids:
            out["ids"] = list(self.ids)
        if self.field is not None:
            out["field"] = self.field
        if self.tokens:
            out["tokens"] = list(self.tokens)
        out.update(self.numbers)
        return out


class ProposalRejected(Exception):
    """The call is refused. ``payload`` is what the model sees; no number reaches the ledger."""

    def __init__(self, rejections: Sequence[Rejection]) -> None:
        super().__init__("proposal rejected")
        self.rejections = tuple(rejections[:MAX_REJECTIONS])
        self.payload: dict[str, Any] = {
            "ok": False,
            "rejections": [r.to_wire() for r in self.rejections],
        }
        # The only numbers a refusal makes quotable: tool-computed, never the model's arguments.
        self.grounded_numbers: frozenset[Decimal] = frozenset(
            Decimal(value) for r in self.rejections for _, value in r.numbers
        )


# ------------------------------------------------------------------------------- draft


@dataclass(frozen=True, slots=True)
class ComputedChange:
    op_id: str
    target_id: str
    operation: str
    field: str
    before: Decimal | None
    after: Decimal
    delta: Decimal | None

    def to_wire(self) -> dict[str, Any]:
        """The ``HelperComputedChange`` contract shape."""
        return {
            "opId": self.op_id,
            "field": self.field,
            "before": _number(self.before),
            "after": _number(self.after),
            "delta": _number(self.delta),
        }

    def to_tool_view(self) -> dict[str, Any]:
        """What the model sees: no ``opId`` (it carries no digits, but is not needed)."""
        return {
            "operation": self.operation,
            "targetId": self.target_id,
            "field": self.field,
            "before": _number(self.before),
            "after": _number(self.after),
            "delta": _number(self.delta),
        }

    def numbers(self) -> set[Decimal]:
        """The values and their magnitudes: a reply writes ``4``, the tool says ``-4``."""
        values = [v for v in (self.before, self.after, self.delta) if v is not None]
        return {*values, *(abs(v) for v in values)}


def _number(value: Decimal | None) -> int | float | None:
    if value is None:
        return None
    return int(value) if value == value.to_integral_value() else float(value)


@dataclass(frozen=True, slots=True)
class ProposalDraft:
    operations: tuple[dict[str, Any], ...]
    rationale: str
    assumptions: tuple[str, ...]
    risks: tuple[str, ...]
    computed_change: tuple[ComputedChange, ...]

    def action(self) -> dict[str, Any]:
        """The ``proposeScenarioEdit`` UI action (``HelperProposeScenarioEditAction``)."""
        out: dict[str, Any] = {
            "type": "proposeScenarioEdit",
            "operations": [dict(op) for op in self.operations],
            "rationale": self.rationale,
            "assumptions": list(self.assumptions),
        }
        if self.risks:
            out["risks"] = list(self.risks)
        if self.computed_change:
            out["computedChange"] = [c.to_wire() for c in self.computed_change]
        return out

    def numbers(self) -> frozenset[Decimal]:
        """Criterion 20 (c) and (d): operation parameters, ID digit runs and computed numbers."""
        found = set(operation_numbers(self.operations))
        for change in self.computed_change:
            found |= change.numbers()
        return frozenset(found)


def operation_numbers(operations: Iterable[Mapping[str, Any]]) -> frozenset[Decimal]:
    """Numeric parameters and ID digit runs of operations (criterion 20 (c)).

    Reuses ``guard.numeric.allowed_numbers`` with an empty ledger, so the rule is the one the
    planning candidates already use.
    """
    return allowed_numbers({"operations": list(operations)}, ToolLedger(), "")


@dataclass(slots=True)
class ProposalHolder:
    """Turn-scoped: at most one draft. A later successful call replaces it, a refusal clears it."""

    draft: ProposalDraft | None = None


@dataclass(slots=True)
class ProposalContext:
    """Everything the tool needs that is not the model's arguments."""

    holder: ProposalHolder
    message: str
    user_numbers: frozenset[Decimal]
    locale: str
    random_bytes: Callable[[int], bytes]
    wording: Callable[[], CausalWordingList] = CausalWordingList.load
    _ids: set[str] = field(default_factory=set)

    def mint_op_id(self) -> str:
        """``op-`` plus twelve letters: valid ``opId``, unique within the turn, no digits."""
        for _ in range(8):
            raw = self.random_bytes(6)
            op_id = "op-" + "".join(chr(97 + (b >> 4)) + chr(97 + (b & 15)) for b in raw)
            if op_id not in self._ids:
                self._ids.add(op_id)
                return op_id
        raise RuntimeError("op id source is not producing distinct values")


# ------------------------------------------------------------------- predicted quantities

# A grounded number is still not a result. A sentence that pairs a number with a D-02 metric (or
# any percentage) reads as a predicted change, which a proposal never carries (17.16, 17.22).
# Heuristic and closed: the D-02 names, their plain-language forms in both locales, and the
# percent markers. A hit is a rejection of the text, not a repair.
_METRIC_TERMS: Final = (
    "meantraveltimeseconds",
    "meanwaitingtimeseconds",
    "totaldelayseconds",
    "throughputvehicles",
    "meanstopcount",
    "travel time",
    "waiting time",
    "delay",
    "throughput",
    "stop count",
    "number of stops",
    "tiempo de viaje",
    "tiempo de espera",
    "demora",
    "retraso",
    "rendimiento",
    "número de paradas",
    "numero de paradas",
)
_PERCENT: Final = re.compile(r"%|\bpercent\b|\bper cent\b|\bpor\s*ciento\b|\bporcentaje\b", re.I)
_SENTENCE: Final = re.compile(r"[^.!?;\n]+(?:[.!?;\n]|$)")
_NUMBER: Final = re.compile(NUMERIC_TOKEN)


def predicted_quantity_tokens(text: str) -> list[str]:
    """Number tokens, as written, of every sentence that names a D-02 metric or a percentage.

    First occurrence of each, in order. Pure and deterministic.
    """
    found: list[str] = []
    for match in _SENTENCE.finditer(text):
        sentence = match.group(0)
        lowered = sentence.casefold()
        if _PERCENT.search(sentence) or any(term in lowered for term in _METRIC_TERMS):
            for number in _NUMBER.finditer(sentence):
                if number.group(0) not in found:
                    found.append(number.group(0))
    return found


# ------------------------------------------------------------------------------- validation


def _field_of(path: str) -> str:
    """The schema field a JSON pointer ends in, when it is a known name."""
    name = path.rstrip("/").rsplit("/", 1)[-1]
    return name if name in KNOWN_FIELDS else "unknown"


def _validate_operation(raw: Any, op_id: str) -> tuple[dict[str, Any] | None, list[Rejection]]:
    if not isinstance(raw, Mapping):
        return None, [Rejection(INVALID_OPERATION, op_id=op_id)]
    if "opId" in raw:
        return None, [Rejection(INVALID_OPERATION, op_id=op_id, field="opId")]
    if raw.get("type") not in OPERATION_TYPES:
        return None, [Rejection(UNKNOWN_OPERATION_TYPE, op_id=op_id)]
    operation = {"opId": op_id, **raw}
    probe = {
        "type": "proposeScenarioEdit",
        "rationale": "x",
        "assumptions": ["x"],
        "operations": [operation],
    }
    parsed = parse_contract("HelperProposeScenarioEditAction", probe)
    if parsed.ok:
        return operation, []
    assert parsed.issues is not None
    fields = sorted({_field_of(e.path) for e in parsed.issues.field_errors})
    return None, [Rejection(INVALID_OPERATION, op_id=op_id, field=f) for f in fields[:5]]


def _target(operation: Mapping[str, Any]) -> tuple[str, ...]:
    kind = operation["type"]
    if kind in ("REVERSE_DIRECTION", "SET_EDGE_DIRECTION"):
        return ("edge", operation["edgeId"])
    if kind == "SET_SIGNAL_PHASE":
        return ("phase", operation["junctionId"], operation["phaseId"])
    if kind == "ADD_TRAFFIC_SIGNAL":
        return ("signal-add", operation["junctionId"])
    if kind == "REMOVE_TRAFFIC_SIGNAL":
        return ("signal-remove", operation["junctionId"])
    return ("route", operation["routeId"])


def reference_index(roads: Roads) -> dict[str, Any]:
    """A ``NetworkIdIndex``-shaped mapping from the roads document (the checker accepts it)."""
    return {
        "networkRevisionId": roads.network_revision_id,
        "edgeIds": [e.id for e in roads.edges],
        "junctionIds": [j.id for j in roads.junctions],
        "signalizedJunctionIds": [
            {"junctionId": j.id, "phaseIds": [p.phase_id for p in j.properties.signal_phases or []]}
            for j in roads.junctions
            if j.properties.signalized and j.properties.signal_phases
        ],
        "transitStopIds": [s.id for s in roads.stops],
        "transitRouteIds": [r.route_id for r in roads.transit_routes],
    }


def unresolved_references(operations: Sequence[Mapping[str, Any]], roads: Roads) -> list[Rejection]:
    """One ``UNKNOWN_REFERENCE`` per unresolved target, with its ``opId`` (17.7). Nothing is
    substituted or repaired."""
    # ADD/REMOVE_TRAFFIC_SIGNAL are resolved by ``signal_target_rejections``: the shared checker
    # reads the signalized set from phase lists, so a signalized junction without phases would be
    # wrongly unresolved for REMOVE.
    checked = [op for op in operations if op["type"] not in SIGNAL_TOPOLOGY_TYPES]
    errors = check_patch_set_references(
        {
            "baseNetworkRevisionId": roads.network_revision_id,
            "operations": checked,
        },
        reference_index(roads),
    )
    return [
        Rejection(UNKNOWN_REFERENCE, op_id=e.op_id, ids=(e.unresolved_id,))
        for e in errors
        if e.unresolved_id is not None and e.op_id is not None
    ]


def signal_conflict_rejections(operations: Sequence[Mapping[str, Any]]) -> list[Rejection]:
    """``CONFLICTING_OPERATIONS`` for signal operations that cannot share one draft (DC-56).
    Pure, no network data. One rejection per later operation, naming the junction:
    ``ADD`` and ``REMOVE`` of the same junction; ``SET_SIGNAL_PHASE`` at a junction the draft
    adds (its program is generated by the simulator, so its phases are unknown) or removes (it
    has no program left).
    """
    changed: dict[str, str] = {}  # junction -> "ADD" | "REMOVE", first operation wins
    for op in operations:
        if op["type"] in SIGNAL_TOPOLOGY_TYPES:
            changed.setdefault(op["junctionId"], op["type"])
    found: list[Rejection] = []
    for op in operations:
        junction_id = op.get("junctionId")
        if junction_id not in changed:
            continue
        if op["type"] == "SET_SIGNAL_PHASE" or (
            op["type"] in SIGNAL_TOPOLOGY_TYPES and op["type"] != changed[junction_id]
        ):
            found.append(Rejection(CONFLICTING_OPERATIONS, op_id=op["opId"], ids=(junction_id,)))
    return found


def signal_target_rejections(
    operations: Sequence[Mapping[str, Any]], roads: Roads
) -> list[Rejection]:
    """Target rules of ``ADD_TRAFFIC_SIGNAL`` / ``REMOVE_TRAFFIC_SIGNAL`` in the base network.
    An unknown junction is ``UNKNOWN_REFERENCE``. ``ADD`` needs an unsignalized junction and
    ``REMOVE`` a signalized one, otherwise ``INVALID_OPERATION_TARGET`` (as in scenario-engine).
    Joined signals (one program shared by several junctions) cannot be detected: ``roads.geojson``
    carries no program or cluster id, so the runner is the only gate for them (SL-14).
    """
    junctions = {j.id: j for j in roads.junctions}
    found: list[Rejection] = []
    for op in operations:
        if op["type"] not in SIGNAL_TOPOLOGY_TYPES:
            continue
        junction = junctions.get(op["junctionId"])
        if junction is None:
            found.append(Rejection(UNKNOWN_REFERENCE, op_id=op["opId"], ids=(op["junctionId"],)))
        elif junction.properties.signalized != (op["type"] == "REMOVE_TRAFFIC_SIGNAL"):
            found.append(
                Rejection(INVALID_OPERATION_TARGET, op_id=op["opId"], ids=(op["junctionId"],))
            )
    return found


def reference_rejections(operations: Sequence[Mapping[str, Any]], roads: Roads) -> list[Rejection]:
    """Every unresolved or invalid target of the draft, in operation order."""
    order = {op["opId"]: i for i, op in enumerate(operations)}
    found = [
        *unresolved_references(operations, roads),
        *signal_target_rejections(operations, roads),
    ]
    return sorted(found, key=lambda r: order.get(r.op_id or "", len(order)))


# ------------------------------------------------------------------------------- signal cycle


def cycle_within_rule(base: Decimal, cycle: Decimal) -> bool:
    """The product rule for one edited junction (option B, 2026-11-29), shared with the validator.

    OK inside ``[MIN_SIGNAL_CYCLE_SECONDS, MAX_SIGNAL_CYCLE_SECONDS]``. Outside it, only a warning
    (so allowed) when the network revision's own cycle ``base`` was already outside on the same
    side and the draft does not move it further out: ``cycle > max and cycle <= base`` or
    ``cycle < min and cycle >= base``. Anything else is an error.
    """
    low, high = Decimal(MIN_SIGNAL_CYCLE_SECONDS), Decimal(MAX_SIGNAL_CYCLE_SECONDS)
    if low <= cycle <= high:
        return True
    if cycle > high:
        return base > high and cycle <= base
    return base < low and cycle >= base


def _uniform_bounds(base: Decimal, cycle: Decimal, rest: Decimal, count: int) -> dict[str, int]:
    """The uniform value for the edited phases that keeps the cycle allowed, when one exists.

    ``rest`` is the cycle without the edited phases. Too long: the largest whole-second value with
    ``rest + n * v`` at most the max (or at most ``base`` when the base is already above the max).
    Too short: the smallest with ``rest + n * v`` at least the min (or ``base`` when the base is
    already below the min). A value outside the phase bounds is not offered.
    """
    n = Decimal(count)
    if cycle > MAX_SIGNAL_CYCLE_SECONDS:
        cap = max(Decimal(MAX_SIGNAL_CYCLE_SECONDS), base)
        top = min(
            ((cap - rest) / n).to_integral_value(rounding=ROUND_FLOOR), MAX_SIGNAL_PHASE_SECONDS
        )
        return {"maxUniformPhaseSeconds": int(top)} if top >= MIN_SIGNAL_PHASE_SECONDS else {}
    floor = min(Decimal(MIN_SIGNAL_CYCLE_SECONDS), base)
    bottom = max(
        ((floor - rest) / n).to_integral_value(rounding=ROUND_CEILING), MIN_SIGNAL_PHASE_SECONDS
    )
    return {"minUniformPhaseSeconds": int(bottom)} if bottom <= MAX_SIGNAL_PHASE_SECONDS else {}


def signal_cycle_rejections(
    operations: Sequence[Mapping[str, Any]], roads: Roads
) -> list[Rejection]:
    """One ``CYCLE_OUT_OF_RANGE`` per edited junction whose resulting cycle breaks the rule.

    Operations must already resolve in ``roads``. Pure; ``Decimal`` arithmetic. The numbers go
    to the model as a grounded tool result, so it can offer a feasible value instead of guessing.
    """
    junctions = {j.id: j for j in roads.junctions}
    # A junction the draft removes has no cycle left, and one it adds has a generated program of
    # unknown phases (as scenario-engine ``signalIssues``): neither is checked.
    topology = {op["junctionId"] for op in operations if op["type"] in SIGNAL_TOPOLOGY_TYPES}
    edits: dict[str, dict[str, Decimal]] = {}
    for op in operations:
        if op["type"] == "SET_SIGNAL_PHASE" and op["junctionId"] not in topology:
            edits.setdefault(op["junctionId"], {})[op["phaseId"]] = Decimal(op["durationSeconds"])
    found: list[Rejection] = []
    for junction_id, edited in edits.items():
        program = {
            p.phase_id: Decimal(p.duration_seconds)
            for p in junctions[junction_id].properties.signal_phases or []
        }
        base = sum(program.values(), Decimal(0))
        cycle = base + sum((v - program[k] for k, v in edited.items()), Decimal(0))
        if cycle_within_rule(base, cycle):
            continue
        # ``rest``: the cycle without the phases this draft edits.
        rest = base - sum((program[k] for k in edited), Decimal(0))
        values: dict[str, int] = {
            "baseCycleSeconds": int(base),
            "cycleSeconds": int(cycle),
            "minCycleSeconds": MIN_SIGNAL_CYCLE_SECONDS,
            "maxCycleSeconds": MAX_SIGNAL_CYCLE_SECONDS,
            "editedPhaseCount": len(edited),
            **_uniform_bounds(base, cycle, rest, len(edited)),
        }
        found.append(
            Rejection(CYCLE_OUT_OF_RANGE, ids=(junction_id,), numbers=tuple(values.items()))
        )
    return found


# ------------------------------------------------------------------------------- Computed_Change


def compute_changes(
    operations: Sequence[Mapping[str, Any]], roads: Roads
) -> tuple[ComputedChange, ...]:
    """The numbers of the draft, computed from the network data and the operations (21).

    Per ``SET_SIGNAL_PHASE``: ``phaseDurationSeconds`` (before is the phase's current duration).
    Per ``UPSERT_TRANSIT_ROUTE``: ``headwayMinutes`` (before is ``None`` for a new route). Then
    one ``cycleSeconds`` per touched signal, on its last operation, with every phase of that
    signal applied, while the contract's bound on entries leaves room. All arithmetic is
    ``Decimal``. Direction, removal and traffic-signal add/remove operations have no numeric
    change: ``HELPER_COMPUTED_CHANGE_FIELDS`` does not cover them and a generated program has no
    known phases.
    """
    junctions = {j.id: j for j in roads.junctions}
    routes = {r.route_id: r for r in roads.transit_routes}
    changes: list[ComputedChange] = []
    last_op: dict[str, str] = {}
    final_phases: dict[str, dict[str, Decimal]] = {}
    topology = {op["junctionId"] for op in operations if op["type"] in SIGNAL_TOPOLOGY_TYPES}
    for op in operations:
        if op["type"] == "SET_SIGNAL_PHASE" and op["junctionId"] not in topology:
            junction_id = op["junctionId"]
            phases = final_phases.setdefault(
                junction_id,
                {
                    p.phase_id: Decimal(p.duration_seconds)
                    for p in junctions[junction_id].properties.signal_phases or []
                },
            )
            before = phases[op["phaseId"]]
            after = Decimal(op["durationSeconds"])
            phases[op["phaseId"]] = after
            last_op[junction_id] = op["opId"]
            changes.append(
                ComputedChange(
                    op["opId"], junction_id, op["type"], "phaseDurationSeconds", before, after,
                    after - before,
                )
            )  # fmt: skip
        elif op["type"] == "UPSERT_TRANSIT_ROUTE":
            existing = routes.get(op["routeId"])
            before_h = Decimal(existing.headway_minutes) if existing is not None else None
            after_h = Decimal(op["headwayMinutes"])
            changes.append(
                ComputedChange(
                    op["opId"], op["routeId"], op["type"], "headwayMinutes", before_h, after_h,
                    after_h - before_h if before_h is not None else None,
                )
            )  # fmt: skip
    for junction_id, phases in final_phases.items():
        if len(changes) >= MAX_COMPUTED_CHANGES:
            break
        program = junctions[junction_id].properties.signal_phases or []
        base = sum((Decimal(p.duration_seconds) for p in program), Decimal(0))
        total = sum(phases.values(), Decimal(0))
        changes.append(
            ComputedChange(
                last_op[junction_id], junction_id, "SET_SIGNAL_PHASE", "cycleSeconds", base, total,
                total - base,
            )
        )  # fmt: skip
    return tuple(changes[:MAX_COMPUTED_CHANGES])


# ------------------------------------------------------------------------------- the tool


def _text_rejections(
    texts: Mapping[str, Sequence[str]],
    ctx: ProposalContext,
    permitted: frozenset[Decimal],
) -> list[Rejection]:
    wording = ctx.wording()
    out: list[Rejection] = []
    for name, items in texts.items():
        for text in items:
            if find_causal_phrases(text, wording):
                out.append(Rejection(CAUSAL_WORDING, field=name))
            if note_echo(text, ctx.message):
                out.append(Rejection(NOTE_ECHO, field=name))
            tokens = disallowed_number_tokens(text, permitted)
            if tokens:
                out.append(Rejection(UNGROUNDED_NUMBER, field=name, tokens=tuple(tokens)))
            predicted = predicted_quantity_tokens(text)
            if predicted:
                out.append(Rejection(PREDICTED_QUANTITY, field=name, tokens=tuple(predicted[:10])))
    return out


def _strings(raw: Any, name: str, *, required: bool) -> list[str] | Rejection:
    if raw is None:
        return Rejection(INVALID_INPUT, field=name) if required else []
    if required:
        ok = isinstance(raw, str) and raw.strip()
        return [raw] if ok else Rejection(INVALID_INPUT, field=name)
    if not isinstance(raw, list) or not all(isinstance(i, str) and i.strip() for i in raw):
        return Rejection(INVALID_INPUT, field=name)
    return list(raw)


def propose_scenario_edit(
    args: Mapping[str, Any],
    *,
    roads: Roads,
    ctx: ProposalContext,
    tool_numbers: frozenset[Decimal],
    demand_revision_id: Callable[[], str],
) -> tuple[dict[str, Any], ProposalDraft]:
    """Validate, compute and return ``(tool result, draft)``; raises ``ProposalRejected``.

    ``tool_numbers`` is the Tool_Ledger's allowed set at call time. ``demand_revision_id`` is
    read last, so a failed read cannot hide a model fault.
    """
    unknown = [k for k in args if k not in TOP_LEVEL_KEYS]
    if unknown:
        raise ProposalRejected([Rejection(INVALID_INPUT, field="unknown")])
    raw_ops = args.get("operations")
    if not isinstance(raw_ops, list):
        raise ProposalRejected([Rejection(INVALID_INPUT, field="operations")])
    if not raw_ops:
        raise ProposalRejected([Rejection(NO_OPERATIONS, field="operations")])
    if len(raw_ops) > MAX_HELPER_PROPOSAL_OPERATIONS:
        raise ProposalRejected([Rejection(TOO_MANY_OPERATIONS, field="operations")])
    rationale = _strings(args.get("rationale"), "rationale", required=True)
    assumptions = _strings(args.get("assumptions"), "assumptions", required=False)
    risks = _strings(args.get("risks"), "risks", required=False)
    shape = [x for x in (rationale, assumptions, risks) if isinstance(x, Rejection)]
    if shape:
        raise ProposalRejected(shape)
    assert not isinstance(rationale, Rejection)
    assert not isinstance(assumptions, Rejection) and not isinstance(risks, Rejection)

    operations: list[dict[str, Any]] = []
    rejected: list[Rejection] = []
    for raw in raw_ops:
        operation, problems = _validate_operation(raw, ctx.mint_op_id())
        rejected += problems
        if operation is not None:
            operations.append(operation)
    if rejected:
        raise ProposalRejected(rejected)

    seen: set[tuple[str, ...]] = set()
    for op in operations:
        target = _target(op)
        if target in seen:
            rejected.append(Rejection(DUPLICATE_TARGET, op_id=op["opId"], ids=target[1:]))
        seen.add(target)
    if rejected:
        raise ProposalRejected(rejected)

    rejected = signal_conflict_rejections(operations)
    if rejected:
        raise ProposalRejected(rejected)
    rejected = reference_rejections(operations, roads)
    if rejected:
        raise ProposalRejected(rejected)

    rejected = signal_cycle_rejections(operations, roads)
    if rejected:
        raise ProposalRejected(rejected)

    changes = compute_changes(operations, roads)
    draft_numbers = operation_numbers(operations).union(*(c.numbers() for c in changes))
    permitted = frozenset(tool_numbers | ctx.user_numbers | draft_numbers)
    rejected = _text_rejections(
        {"rationale": rationale, "assumptions": assumptions, "risks": risks}, ctx, permitted
    )
    if rejected:
        raise ProposalRejected(rejected)

    synthetic = synthetic_assumption(ctx.locale, demand_revision_id())
    all_assumptions = [*assumptions, synthetic] if synthetic not in assumptions else assumptions
    action: dict[str, Any] = {
        "type": "proposeScenarioEdit",
        "operations": operations,
        "rationale": rationale[0],
        "assumptions": all_assumptions,
    }
    if risks:
        action["risks"] = risks
    if changes:
        action["computedChange"] = [c.to_wire() for c in changes]
    parsed = parse_contract("HelperProposeScenarioEditAction", action)
    if not parsed.ok:
        assert parsed.issues is not None
        fields = sorted({_field_of(e.path) for e in parsed.issues.field_errors})
        raise ProposalRejected([Rejection(INVALID_INPUT, field=f) for f in fields[:5]])
    draft = ProposalDraft(
        operations=tuple(operations),
        rationale=rationale[0],
        assumptions=tuple(all_assumptions),
        risks=tuple(risks),
        computed_change=changes,
    )
    result = {
        "ok": True,
        "computedChange": [c.to_tool_view() for c in changes],
        "status": "DRAFT_STORED_NOT_APPLIED_NOT_SIMULATED",
    }
    return result, draft


__all__ = [
    "PROPOSE_TOOL_NAME",
    "REJECTION_CODES",
    "ComputedChange",
    "ProposalContext",
    "ProposalDraft",
    "ProposalHolder",
    "ProposalRejected",
    "Rejection",
    "compute_changes",
    "cycle_within_rule",
    "operation_numbers",
    "predicted_quantity_tokens",
    "propose_scenario_edit",
    "reference_index",
    "reference_rejections",
    "signal_conflict_rejections",
    "signal_cycle_rejections",
    "signal_target_rejections",
    "unresolved_references",
]
