"""3d-sumo-scene Property 13: the class split is exact and within one vehicle of the share.

Pure function, default budget of 100 examples. Volumes are synthetic assumptions.
"""

from __future__ import annotations

from fractions import Fraction

from hypothesis import given
from hypothesis import strategies as st

from simtj_demand.allocation import split_by_class
from simtj_demand.default_assumptions import ASSUMPTIONS_1_1_0

SPLIT = ASSUMPTIONS_1_1_0.split_permille()
MAX_PAIR_VOLUME = 100_000


@given(volume=st.integers(0, MAX_PAIR_VOLUME))
def test_property_13_class_split_is_exact_and_within_one_of_the_share(volume: int) -> None:
    """Feature: 3d-sumo-scene, Property 13: The class split is exact and within one vehicle of
    the share.
    Validates: Requirements 14.4, 14.10
    """
    assert SPLIT == (870, 50, 80)
    counts = split_by_class(volume, SPLIT)
    assert len(counts) == 3
    assert all(isinstance(c, int) and c >= 0 for c in counts)
    assert sum(counts) == volume
    for count, permille in zip(counts, SPLIT, strict=True):
        assert abs(Fraction(count) - Fraction(volume * permille, 1000)) < 1
