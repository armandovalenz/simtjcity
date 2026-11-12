"""Required limitations on every report (task 4.3, Requirement 14).

Built by the worker from the stored ``ComparisonResult``; the model may only add after them. The
sentences stay en-US in every Report_Locale until approved es-MX text exists (EA-21, A-14).
Integers are written with ``str(int)`` so no new number appears.
"""

from collections.abc import Iterable

from simtj_evaluation_agent.contracts import SYNTHETIC_DEMAND_LIMITATION, ComparisonResult


def _distinct(values: Iterable[object]) -> str:
    seen: dict[str, None] = {}
    for value in values:
        seen.setdefault(str(value), None)
    return ", ".join(seen)


def synthetic_limitation(c: ComparisonResult) -> str:
    ids = _distinct(entry.demand_revision_id for entry in c.provenance)
    return f"{SYNTHETIC_DEMAND_LIMITATION} ({ids})"


def seed_limitation(c: ComparisonResult) -> str:
    seeds = _distinct(entry.seed for entry in c.provenance)
    return f"Each run uses one seed ({seeds}); differences may reflect random variation."


def network_limitation(c: ComparisonResult) -> str:
    networks = _distinct(entry.network_revision_id for entry in c.provenance)
    return f"Results apply only to network revision {networks} of this study area."


def unroutable_limitation(disclosure: object) -> str:
    d = disclosure.root if hasattr(disclosure, "root") else disclosure
    return (
        f"Trips that could not be routed: baseline {d.baseline.unroutable_trips}, "
        f"candidate {d.candidate.unroutable_trips} for run {d.run_id}. "
        "Metrics cover routed trips only."
    )


def render_comparison_limitation(limitation: object, c: ComparisonResult) -> str:
    """A structured ``ComparisonResult.limitations`` entry as text (``SINGLE_SEED`` is 14.3)."""
    code = getattr(limitation, "code", None)
    if code == "SINGLE_SEED":
        return seed_limitation(c)
    raise ValueError("unknown comparison limitation code")


def _is_unroutable(disclosure: object) -> bool:
    d = disclosure.root if hasattr(disclosure, "root") else disclosure
    return getattr(d, "code", None) == "UNROUTABLE_TRIPS_DIFFER"


def required_limitations(c: ComparisonResult) -> tuple[str, ...]:
    """Synthetic, seed, network, one per unroutable disclosure, then remaining rendered entries."""
    required = [synthetic_limitation(c), seed_limitation(c), network_limitation(c)]
    required.extend(unroutable_limitation(d) for d in c.disclosures if _is_unroutable(d))
    for limitation in c.limitations:
        text = render_comparison_limitation(limitation, c)
        if text not in required:
            required.append(text)
    return tuple(required)
