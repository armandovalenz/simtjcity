import pytest
from simtj_contracts import TimeProfile

from simtj_demand.allocation import cell_trip_total, slice_allocation, slice_bounds, split_by_class


class _W:
    def __init__(self, start: int, end: int) -> None:
        self.start_seconds = start
        self.end_seconds = end


def test_cell_trip_total_happy_path() -> None:
    assert cell_trip_total(120, _W(25200, 28800)) == 120
    assert cell_trip_total(120, _W(25200, 32400)) == 240
    assert cell_trip_total(0, _W(0, 3600)) == 0


def test_cell_trip_total_rejects_non_hour_window() -> None:
    with pytest.raises(ValueError, match="3600"):
        cell_trip_total(1, _W(0, 1800))


def test_slice_allocation_example_and_ties() -> None:
    assert slice_allocation(10, [0.5, 0.25, 0.25]) == (5, 3, 2)
    assert slice_allocation(1, [0.5, 0.5]) == (1, 0)
    assert slice_allocation(5, [0.0, 1.0]) == (0, 5)
    assert slice_allocation(0, [1.0]) == (0,)


@pytest.mark.parametrize(
    ("total", "shares"), [(-1, [1.0]), (1, []), (1, [-0.5, 1.0]), (1, [0.0, 0.0])]
)
def test_slice_allocation_rejects_invalid(total: int, shares: list[float]) -> None:
    with pytest.raises(ValueError):
        slice_allocation(total, shares)


def test_slice_bounds_are_half_open_slices() -> None:
    profile = TimeProfile.model_validate(
        {
            "sliceSeconds": 1800,
            "sliceShares": [0.5, 0.3, 0.2, 0.0],
            "timeWindow": {"startSeconds": 25200, "endSeconds": 32400},
        }
    )
    assert slice_bounds(profile) == (
        (25200, 27000),
        (27000, 28800),
        (28800, 30600),
        (30600, 32400),
    )


SPLIT_1_1_0 = (870, 50, 80)  # passenger, motorcycle, truck per mille (default-demand-1.1.0)


def test_split_by_class_examples() -> None:
    assert split_by_class(100, SPLIT_1_1_0) == (87, 5, 8)
    assert split_by_class(1, SPLIT_1_1_0) == (1, 0, 0)
    assert split_by_class(0, SPLIT_1_1_0) == (0, 0, 0)
    assert split_by_class(240, SPLIT_1_1_0) == (209, 12, 19)


def test_split_by_class_ties_go_to_the_earlier_class() -> None:
    # 1 vehicle over 500/500: equal remainders, the earlier class gets it.
    assert split_by_class(1, (500, 500)) == (1, 0)
    assert split_by_class(1, (334, 333, 333)) == (1, 0, 0)
    # 2 over 333/333/334: floors 0,0,0; remainders 666, 666, 668 -> third, then the earlier tie.
    assert split_by_class(2, (333, 333, 334)) == (1, 0, 1)


@pytest.mark.parametrize("split", [(), (500, 400), (-1, 1001), (600, 600), (870, 50, 80, 1)])
def test_split_by_class_rejects_invalid_split(split: tuple[int, ...]) -> None:
    with pytest.raises(ValueError):
        split_by_class(10, split)


def test_split_by_class_rejects_negative_volume() -> None:
    with pytest.raises(ValueError):
        split_by_class(-1, SPLIT_1_1_0)
