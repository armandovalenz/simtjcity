from collections import defaultdict
from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import VEHICLE_CLASSES, DemandRequest

from simtj_demand.allocation import cell_trip_total, slice_allocation, slice_bounds
from simtj_demand.odformat import plan_od_files, write_o_matrix
from simtj_demand.testing.odparse import parse_o_matrix

# Local strategy until the shared one (task 3.1) is used; bounded by contract limits.
ZONES = [f"zone-{i}" for i in range(5)]
ALIASES = {z: f"t{i:04d}" for i, z in enumerate(ZONES)}
SLICE_CHOICES = (900, 1800, 3600)


@st.composite
def requests(draw: st.DrawFn) -> dict[str, Any]:
    hours = draw(st.integers(1, 3))
    start = draw(st.integers(0, 20)) * 3600 + draw(st.integers(0, 3)) * 900
    slice_seconds = draw(st.sampled_from(SLICE_CHOICES))
    n_slices = hours * 3600 // slice_seconds
    shares = draw(
        st.lists(st.integers(0, 10), min_size=n_slices, max_size=n_slices).filter(
            lambda xs: sum(xs) > 0
        )
    )
    total = sum(shares)
    keys = draw(
        st.lists(
            st.tuples(
                st.sampled_from(ZONES),
                st.sampled_from(ZONES),
                st.sampled_from(VEHICLE_CLASSES),
            ),
            max_size=12,
            unique=True,
        )
    )
    cells = [
        {
            "originZoneId": o,
            "destinationZoneId": d,
            "vehicleClass": c,
            "vehiclesPerHour": draw(st.integers(0, 400)),
        }
        for o, d, c in keys
    ]
    return {
        "schemaVersion": "1.0.0",
        "projectId": "prj-demo",
        "networkRevisionId": "net-demo",
        "zoneSetRevisionId": "zones-demo",
        "seed": draw(st.integers(0, 2**31 - 1)),
        "trafficInputs": [],
        "odMatrix": cells,
        "timeProfile": {
            "sliceSeconds": slice_seconds,
            "sliceShares": [s / total for s in shares],
            "timeWindow": {"startSeconds": start, "endSeconds": start + hours * 3600},
        },
    }


@given(raw=requests())
def test_property_13_od_plan_holds_exact_integer_slice_allocation_counts(
    raw: dict[str, Any],
) -> None:
    """Feature: synthetic-demand, Property 13: The O-format plan holds exactly the integer
    Slice_Allocation counts.

    Validates: Requirements 3.3, 15.1
    """
    req = DemandRequest.model_validate(raw)
    profile = req.time_profile
    bounds = slice_bounds(profile)
    files = plan_od_files(req, ALIASES)

    summed: dict[tuple[str, str, str, int], int] = defaultdict(int)
    class_totals: dict[str, int] = defaultdict(int)
    for f in files:
        parsed = parse_o_matrix(f.content)
        assert f.file_name == f"od-{f.vehicle_class}-{f.slice_index:03d}.txt"
        assert (parsed.begin_s, parsed.end_s) == bounds[f.slice_index]
        assert parsed.factor == "1.00"
        assert parsed.rows
        assert list(parsed.rows) == sorted(parsed.rows, key=lambda r: (r[0], r[1]))
        # Round trip through the writer.
        assert write_o_matrix(parsed.begin_s, parsed.end_s, parsed.rows) == f.content
        for origin, destination, amount in parsed.rows:
            assert amount >= 1
            summed[(origin, destination, f.vehicle_class, f.slice_index)] += amount
            class_totals[f.vehicle_class] += amount

    expected: dict[tuple[str, str, str, int], int] = defaultdict(int)
    expected_totals: dict[str, int] = defaultdict(int)
    for cell in req.od_matrix:
        total = cell_trip_total(cell.vehicles_per_hour, profile.time_window)
        expected_totals[cell.vehicle_class] += total
        counts = slice_allocation(total, list(profile.slice_shares))
        for k, count in enumerate(counts):
            if count:
                key = (
                    ALIASES[cell.origin_zone_id],
                    ALIASES[cell.destination_zone_id],
                    cell.vehicle_class,
                    k,
                )
                expected[key] += count

    assert dict(summed) == dict(expected)
    assert {c: n for c, n in class_totals.items() if n} == {
        c: n for c, n in expected_totals.items() if n
    }
    order = [VEHICLE_CLASSES.index(f.vehicle_class) for f in files]
    assert order == sorted(order)
