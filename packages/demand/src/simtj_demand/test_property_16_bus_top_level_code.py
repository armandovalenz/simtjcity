"""Property 16 with in-memory FAKES. Volumes are synthetic assumptions; no tool runs."""

import copy
import tempfile
from pathlib import Path

from hypothesis import assume, given
from hypothesis import strategies as st
from simtj_contracts import ERROR_CODE_TABLE, FIELD_ERROR_CODES, MAX_FIELD_ERRORS

from simtj_demand.errors import make_issue, top_level_code
from simtj_demand.orchestrator import run_build
from simtj_demand.testing.fakes import RecordingToolRunner
from simtj_demand.testing.strategies import valid_demand_cases
from simtj_demand.testing.world import case_world, reseed_request

EXTRA_KINDS = ("negative", "fractional", "seed", "undeclared", "duplicate")
BUS = "OD_BUS_NOT_ALLOWED"


def test_property_16_the_top_level_code_for_bus_cells_follows_the_field_errors() -> None:
    """Feature: synthetic-demand, Property 16: The top-level code for `bus` OD_Cells follows the
    field errors.

    Validates: Requirements 11.3, 11.15, 11.16
    """

    @given(
        valid_demand_cases(),
        st.sets(st.sampled_from(EXTRA_KINDS)),
        st.data(),
    )
    def check_run_build(case, extras: set[str], data: st.DataObject) -> None:
        request, index = case
        with tempfile.TemporaryDirectory(prefix="simtj-demand-p16-") as tmp:
            world, wire = case_world(Path(tmp), request, index, runner=RecordingToolRunner())
            cells = wire["odMatrix"]
            count = len(cells)
            per_cell = [k for k in extras if k in ("negative", "fractional", "undeclared")]
            sources = 1 if "duplicate" in extras else 0
            assume(count >= 1 + len(per_cell) + sources)
            order = data.draw(st.permutations(range(count)), label="cell roles")
            bus_n = data.draw(st.integers(1, count - len(per_cell) - sources), label="bus cells")
            bus = sorted(order[:bus_n])
            rest = order[bus_n:]
            expected: set[tuple[str, str]] = {(f"/odMatrix/{i}/vehicleClass", BUS) for i in bus}
            pristine = copy.deepcopy(cells)
            for i in bus:
                cells[i]["vehicleClass"] = "bus"
            for kind, i in zip(per_cell, rest, strict=False):
                if kind == "negative":
                    cells[i]["vehiclesPerHour"] = -1
                    expected.add((f"/odMatrix/{i}/vehiclesPerHour", "OUT_OF_RANGE"))
                elif kind == "fractional":
                    cells[i]["vehiclesPerHour"] = 1.5
                    expected.add((f"/odMatrix/{i}/vehiclesPerHour", "INVALID_TYPE"))
                else:
                    cells[i]["extra"] = 1
                    expected.add((f"/odMatrix/{i}/extra", "UNDECLARED_PROPERTY"))
            if "duplicate" in extras:
                source = rest[len(per_cell)]
                cells.append(copy.deepcopy(pristine[source]))
                expected.add((f"/odMatrix/{count}", "DUPLICATE"))
            if "seed" in extras:
                wire["seed"] = 2**31
                expected.add(("/seed", "OUT_OF_RANGE"))
            assume(len(expected) <= MAX_FIELD_ERRORS)
            reseed_request(world, wire)

            result = run_build(world.job, world.deps)

            error = result.error
            assert result.status == "FAILED" and error is not None
            additional = len(expected) - len(bus)
            assert error.code == (BUS if additional == 0 else "VALIDATION_ERROR")
            actual = [(issue.path, issue.code) for issue in error.issues]
            if additional == 0:
                assert sorted(actual) == sorted(expected)
            else:
                assert expected <= set(actual)
            assert error.retryable == ERROR_CODE_TABLE[error.code]["retryable"]
            build = world.build_item()
            assert build["status"] == "FAILED" and build["failure"]["code"] == error.code
            assert build["failure"]["retryable"] == ERROR_CODE_TABLE[error.code]["retryable"]
            assert world.demand_objects() == []

    @given(
        st.lists(
            st.sampled_from(sorted(set(FIELD_ERROR_CODES) | {"OD_UNKNOWN_ZONE"})),
            min_size=1,
            max_size=8,
        ),
        st.sampled_from(("VALIDATION_ERROR", "OD_UNKNOWN_ZONE", "UNSUPPORTED_SCHEMA_VERSION")),
    )
    def check_top_level_code(codes: list[str], layer_code: str) -> None:
        issues = [make_issue(code, f"/odMatrix/{n}") for n, code in enumerate(codes)]
        got = top_level_code(issues, layer_code=layer_code)
        bus = [c for c in codes if c == BUS]
        if not bus:
            assert got == layer_code
        elif len(bus) == len(codes):
            assert got == BUS
        else:
            assert got == "VALIDATION_ERROR"

    check_run_build()
    check_top_level_code()
