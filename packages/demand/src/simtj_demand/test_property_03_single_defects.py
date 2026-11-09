"""Property 3 with in-memory FAKES and a recording runner that runs nothing.

Volumes are synthetic assumptions. No SUMO tool runs: the property is that no tool is reached.
"""

import tempfile
from pathlib import Path

from hypothesis import assume, given
from hypothesis import strategies as st

from simtj_demand.orchestrator import run_build
from simtj_demand.testing.fakes import RecordingToolRunner
from simtj_demand.testing.strategies import valid_demand_cases
from simtj_demand.testing.world import case_world, reseed_request
from simtj_demand.zones import effective_zones

DEFECTS = (
    "unknown_origin",
    "unknown_destination",
    "negative",
    "fractional",
    "bus",
    "self_pair",
    "shares",
)


def test_property_3_one_injected_defect_yields_its_own_code_and_no_tool_runs() -> None:
    """Feature: synthetic-demand, Property 3: One injected defect yields its own code, and no
    tool runs.

    Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.10, 11.12, 11.15
    """

    @given(valid_demand_cases(), st.sampled_from(DEFECTS), st.data())
    def check(case, defect: str, data: st.DataObject) -> None:
        request, index = case
        runner = RecordingToolRunner()
        with tempfile.TemporaryDirectory(prefix="simtj-demand-p3-") as tmp:
            world, wire = case_world(Path(tmp), request, index, runner=runner)
            cells = wire["odMatrix"]
            i = data.draw(st.integers(0, len(cells) - 1), label="cell")
            cell = cells[i]
            if defect == "unknown_origin":
                cell["originZoneId"] = "zone-unknown"
                code, path = "OD_UNKNOWN_ZONE", f"/odMatrix/{i}/originZoneId"
            elif defect == "unknown_destination":
                cell["destinationZoneId"] = "zone-unknown"
                code, path = "OD_UNKNOWN_ZONE", f"/odMatrix/{i}/destinationZoneId"
            elif defect == "negative":
                cell["vehiclesPerHour"] = -data.draw(st.integers(1, 500), label="negative")
                code, path = "VALIDATION_ERROR", f"/odMatrix/{i}/vehiclesPerHour"
            elif defect == "fractional":
                cell["vehiclesPerHour"] = data.draw(st.integers(0, 499)) + 0.5
                code, path = "VALIDATION_ERROR", f"/odMatrix/{i}/vehiclesPerHour"
            elif defect == "bus":
                cell["vehicleClass"] = "bus"
                code, path = "OD_BUS_NOT_ALLOWED", f"/odMatrix/{i}/vehicleClass"
            elif defect == "self_pair":
                effective = effective_zones(index, request.traffic_inputs)
                zones = sorted(
                    z
                    for z, record in index.zones.items()
                    if record.kind == "SURROUNDING" and effective[z].sources and effective[z].sinks
                )
                assume(zones)
                zone = data.draw(st.sampled_from(zones), label="zone")
                cell["originZoneId"] = cell["destinationZoneId"] = zone
                cell["vehicleClass"] = "passenger"
                code, path = "OD_SURROUNDING_SELF_PAIR", f"/odMatrix/{i}"
            else:
                factor = data.draw(st.sampled_from((0.0, 0.5, 0.9, 1.1)), label="factor")
                wire["timeProfile"]["sliceShares"] = [
                    s * factor for s in wire["timeProfile"]["sliceShares"]
                ]
                code, path = "VALIDATION_ERROR", "/timeProfile/sliceShares"
            reseed_request(world, wire)

            result = run_build(world.job, world.deps)

            assert result.status == "FAILED" and result.error is not None
            assert result.error.code == code
            assert path in [issue.path for issue in result.error.issues]
            build = world.build_item()
            assert build["status"] == "FAILED" and build["failure"]["code"] == code
            assert runner.calls == []
            assert world.demand_objects() == []

    check()
