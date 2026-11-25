"""Tunable parameters and quality thresholds for transit map matching.

The source lines are hand-drawn in Google My Maps, not GPS traces, so the defaults are wider
than the Newson and Krumm GPS values. They are starting points chosen by judgment and not yet
validated against any ground truth; every one is exposed on the command line.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

from simtj_geoprep.errors import GeoValidationError

# Metric CRS for all distance math: UTM zone 11N covers longitudes -120 to -114 (Tijuana is -117).
METRIC_CRS = "EPSG:32611"
WGS84_CRS = "EPSG:4326"


@dataclass(frozen=True, slots=True)
class MatchParams:
    """HMM map-matching parameters. All distances are meters in ``METRIC_CRS``."""

    sample_spacing_m: float = 30.0
    """Densification step along the drawn line (spec: about 25 to 40 m)."""
    candidate_radius_m: float = 70.0
    """A road arc is a candidate for a sample only within this distance (spec: 60 to 80 m)."""
    max_candidates: int = 12
    """Nearest directed arcs kept per sample; a two-way road has one arc per direction."""
    sigma_m: float = 25.0
    """Emission standard deviation. Larger than GPS because the drawing is hand-placed."""
    beta_m: float = 30.0
    """Transition scale: P ~ exp(-|route distance - straight distance| / beta)."""
    max_detour_m: float = 200.0
    """A transition is infeasible if route distance exceeds straight distance by more than this."""
    min_chain_samples: int = 3
    """A matched stretch shorter than this many samples is reported as a gap, not a match."""
    min_path_ratio: float = 0.5
    """A matched stretch whose path is shorter than this share of its drawn span is a stall
    (all states piled on one junction), not a match, and is reported as a gap."""
    backtrack_tolerance_m: float = 5.0
    """Same-arc offset regression up to this value is treated as zero movement (drawing jitter)."""

    def validate(self) -> MatchParams:
        positives = {
            "sample_spacing_m": self.sample_spacing_m,
            "candidate_radius_m": self.candidate_radius_m,
            "sigma_m": self.sigma_m,
            "beta_m": self.beta_m,
        }
        for name, value in positives.items():
            if not value > 0:
                raise GeoValidationError(f"{name} must be a positive number", name)
        if self.max_detour_m < 0 or self.backtrack_tolerance_m < 0:
            raise GeoValidationError(
                "max_detour_m and backtrack_tolerance_m must be >= 0", "params"
            )
        if self.max_candidates < 1 or self.min_chain_samples < 1:
            raise GeoValidationError("max_candidates and min_chain_samples must be >= 1", "params")
        return self

    def to_json(self) -> dict[str, float | int]:
        return asdict(self)


@dataclass(frozen=True, slots=True)
class QualityThresholds:
    """Quality tier rules. ``good``: all three hold. ``failed``: ratio below ``failed_ratio_below``.
    ``review``: everything else. Offsets are measured on matched stretches only."""

    good_min_matched_ratio: float = 0.95
    good_max_breaks: int = 2
    good_max_p95_offset_m: float = 50.0
    failed_ratio_below: float = 0.50

    def to_json(self) -> dict[str, float | int]:
        return asdict(self)


def quality_tier(
    matched_ratio: float, breaks: int, p95_offset_m: float | None, t: QualityThresholds
) -> str:
    if matched_ratio < t.failed_ratio_below or p95_offset_m is None:
        return "failed"
    if (
        matched_ratio >= t.good_min_matched_ratio
        and breaks <= t.good_max_breaks
        and p95_offset_m <= t.good_max_p95_offset_m
    ):
        return "good"
    return "review"
