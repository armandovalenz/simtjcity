"""Edge geometry facts for the AI Helper: derived in code from the stored line, never guessed."""

import math

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.helper.geometry import BEND_THRESHOLD_DEGREES, edge_geometry_facts

LON, LAT = -117.0, 32.5
M_PER_DEG_LAT = 111_195.0


def _north(meters: float) -> float:
    return LAT + meters / M_PER_DEG_LAT


def test_a_straight_line_has_its_length_point_count_and_no_bends() -> None:
    facts = edge_geometry_facts([[LON, _north(0)], [LON, _north(50)], [LON, _north(100)]])
    assert facts["shapePointCount"] == 3
    assert facts["bendCount"] == 0 and facts["isStraight"] is True
    assert math.isclose(float(facts["lengthM"]), 100.0, abs_tol=0.5)


def test_a_right_angle_is_one_bend_over_the_threshold() -> None:
    dlon = 50 / (M_PER_DEG_LAT * math.cos(math.radians(LAT)))
    facts = edge_geometry_facts([[LON, _north(0)], [LON, _north(50)], [LON + dlon, _north(50)]])
    assert facts["bendCount"] == 1 and facts["isStraight"] is False
    assert math.isclose(float(facts["sharpestBendDegrees"]), 90.0, abs_tol=0.5)
    assert facts["bendThresholdDegrees"] == BEND_THRESHOLD_DEGREES


def test_a_degenerate_line_yields_no_facts() -> None:
    assert edge_geometry_facts([]) == {}
    assert edge_geometry_facts([[LON, LAT]]) == {}
    assert edge_geometry_facts([[LON, LAT], [float("nan"), LAT]]) == {}


@given(
    st.lists(st.tuples(st.floats(-117.2, -116.8), st.floats(32.4, 32.6)), min_size=2, max_size=30)
)
def test_facts_are_finite_and_consistent(points: list[tuple[float, float]]) -> None:
    facts = edge_geometry_facts([[lon, lat] for lon, lat in points])
    assert facts["shapePointCount"] == len(points)
    assert float(facts["lengthM"]) >= 0 and math.isfinite(float(facts["lengthM"]))
    assert 0 <= float(facts["sharpestBendDegrees"]) <= 180
    assert facts["isStraight"] == (facts["bendCount"] == 0)
    assert int(facts["bendCount"]) <= max(0, len(points) - 2)
