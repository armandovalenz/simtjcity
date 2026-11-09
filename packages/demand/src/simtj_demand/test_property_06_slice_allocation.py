from fractions import Fraction

from hypothesis import given
from hypothesis import strategies as st

from simtj_demand.allocation import slice_allocation

MAX_DEMAND_TRIPS = 20_000
MAX_TIME_SLICES = 96


@st.composite
def shares_lists(draw: st.DrawFn) -> list[float]:
    shares = draw(
        st.lists(
            st.floats(min_value=0.0, max_value=1.0, allow_nan=False),
            min_size=1,
            max_size=MAX_TIME_SLICES,
        )
    )
    if sum(Fraction(s) for s in shares) == 0:
        shares[draw(st.integers(0, len(shares) - 1))] = 1.0
    return shares


@given(total=st.integers(0, MAX_DEMAND_TRIPS), shares=shares_lists())
def test_property_6_slice_allocation_sums_exactly_within_one_of_quota(
    total: int, shares: list[float]
) -> None:
    """Feature: synthetic-demand, Property 6: Slice_Allocation sums exactly and stays within 1
    of each quota.

    Validates: Requirements 15.3
    """
    counts = slice_allocation(total, shares)
    assert len(counts) == len(shares)
    assert all(isinstance(c, int) and c >= 0 for c in counts)
    assert sum(counts) == total

    denominator = sum(Fraction(s) for s in shares)
    quotas = [total * Fraction(s) / denominator for s in shares]
    for count, quota in zip(counts, quotas, strict=True):
        assert abs(count - quota) < 1
    for count, share in zip(counts, shares, strict=True):
        if share == 0:
            assert count == 0

    # Equal fractional parts: only the lower index may receive the single remainder unit.
    floors = [q.numerator // q.denominator for q in quotas]
    for i in range(len(shares)):
        for j in range(i + 1, len(shares)):
            same_fraction = quotas[i] - floors[i] == quotas[j] - floors[j]
            if same_fraction and counts[i] == floors[i] and counts[j] == floors[j] + 1:
                raise AssertionError("tie not broken towards the lower index")

    assert slice_allocation(total, shares) == counts
