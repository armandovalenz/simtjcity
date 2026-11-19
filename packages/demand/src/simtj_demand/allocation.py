"""Slice_Allocation: exact integer split of an OD_Cell total over Time_Slices (15.1, 15.3)."""

from collections.abc import Sequence
from fractions import Fraction
from typing import Protocol

from simtj_contracts import TimeProfile


class _Window(Protocol):
    @property
    def start_seconds(self) -> int: ...

    @property
    def end_seconds(self) -> int: ...


def cell_trip_total(vehicles_per_hour: int, window: _Window) -> int:
    """vph x (end - start) / 3600. Exact, because the window is a multiple of 3600 (11.8)."""
    span = window.end_seconds - window.start_seconds
    total, remainder = divmod(vehicles_per_hour * span, 3600)
    if remainder:
        raise ValueError("window is not a multiple of 3600 seconds")
    return total


def slice_allocation(total: int, shares: Sequence[float]) -> tuple[int, ...]:
    """Largest-remainder method over exact rationals; ties go to the lower index."""
    if total < 0:
        raise ValueError("total must be >= 0")
    if not shares:
        raise ValueError("shares must not be empty")
    fractions = [Fraction(s) for s in shares]
    if any(f < 0 for f in fractions):
        raise ValueError("shares must be >= 0")
    denominator = sum(fractions, Fraction(0))
    if denominator <= 0:
        raise ValueError("shares must have a positive sum")
    quotas = [total * f / denominator for f in fractions]
    counts = [q.numerator // q.denominator for q in quotas]
    remaining = total - sum(counts)
    order = sorted(range(len(quotas)), key=lambda k: (-(quotas[k] - counts[k]), k))
    for k in order[:remaining]:
        counts[k] += 1
    return tuple(counts)


def slice_bounds(profile: TimeProfile) -> tuple[tuple[int, int], ...]:
    """Half-open [start + k*slice, start + (k+1)*slice) for each Time_Slice k."""
    start = profile.time_window.start_seconds
    width = profile.slice_seconds
    return tuple(
        (start + k * width, start + (k + 1) * width) for k in range(len(profile.slice_shares))
    )


def split_by_class(volume: int, split_permille: Sequence[int]) -> tuple[int, ...]:
    """Split a pair volume among Vehicle_Classes by the largest-remainder method.

    ``split_permille`` holds one whole per-mille share per class, in the tie-break order (for
    ``default-demand-1.1.0``: ``passenger``, ``motorcycle``, ``truck``) and sums to 1000. The
    result has one non-negative integer per class, sums to ``volume``, and each entry differs from
    ``volume * share`` by less than 1. Ties go to the earlier class. Exact integer arithmetic.
    """
    if volume < 0:
        raise ValueError("volume must be >= 0")
    if not split_permille or any(p < 0 for p in split_permille) or sum(split_permille) != 1000:
        raise ValueError("split_permille must be non-negative and sum to 1000")
    counts = [volume * p // 1000 for p in split_permille]
    remainders = [volume * p % 1000 for p in split_permille]
    remaining = volume - sum(counts)
    order = sorted(range(len(counts)), key=lambda k: (-remainders[k], k))
    for k in order[:remaining]:
        counts[k] += 1
    return tuple(counts)
