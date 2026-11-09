from fractions import Fraction
from types import SimpleNamespace

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import VEHICLE_CLASSES
from simtj_contracts._generated.constants import MAX_UNROUTABLE_TRIP_IDS

from simtj_demand.outcome import decide_outcome
from simtj_demand.routability import ClassCounts, RoutabilityReport


def _report(counts: dict[str, tuple[int, int]]) -> RoutabilityReport:
    by_class = {
        c: ClassCounts(routed + unroutable, routed, unroutable)
        for c, (routed, unroutable) in counts.items()
    }
    routed = sum(v.routed_trips for v in by_class.values())
    unroutable = sum(v.unroutable_trips for v in by_class.values())
    return RoutabilityReport(routed + unroutable, routed, unroutable, by_class, ())


PAIRS = st.tuples(st.integers(0, 300), st.integers(0, 300))
HEAVY = st.tuples(st.integers(0, 300), st.integers(0, 1500))


@st.composite
def reports_with_limit(draw: st.DrawFn) -> tuple[RoutabilityReport, float]:
    counts = {c: draw(PAIRS) for c in VEHICLE_CLASSES}
    if draw(st.booleans()):
        counts[draw(st.sampled_from(VEHICLE_CLASSES))] = draw(HEAVY)
    report = _report(counts)
    kind = draw(st.sampled_from(["any", "percent", "boundary"]))
    if kind == "boundary" and report.requested_trips:
        # A limit exactly equal to the observed fraction, when it is a finite decimal.
        k, m = draw(st.integers(0, 100)), draw(st.integers(1, 20))
        counts = {c: (0, 0) for c in VEHICLE_CLASSES}
        counts[draw(st.sampled_from(VEHICLE_CLASSES))] = (100 * m - k * m, k * m)
        return _report(counts), k / 100
    if kind == "percent":
        return report, draw(st.integers(0, 100)) / 100
    return report, draw(st.floats(min_value=0, max_value=1, allow_nan=False))


@given(case=reports_with_limit())
def test_property_10_outcome_gate_applies_the_limits_exactly(
    case: tuple[RoutabilityReport, float],
) -> None:
    """Feature: synthetic-demand, Property 10: The outcome gate applies the limits exactly.
    Validates: Requirements 4.3, 4.4, 4.6
    """
    report, limit = case
    result = decide_outcome(report, SimpleNamespace(max_unroutable_fraction=limit))

    if report.routed_trips == 0:
        assert result is not None
        assert result.code == "DEMAND_EMPTY"
        return
    exceeds = (
        Fraction(report.unroutable_trips, report.requested_trips) > Fraction(str(limit))
        or report.unroutable_trips > MAX_UNROUTABLE_TRIP_IDS
    )
    if exceeds:
        assert result is not None
        assert result.code == "DEMAND_UNROUTABLE_THRESHOLD"
        assert result.details is not None
        assert result.details["totalTrips"] == report.requested_trips
        assert result.details["byVehicleClass"] == {
            c: report.by_vehicle_class[c].unroutable_trips for c in VEHICLE_CLASSES
        }
    else:
        assert result is None
