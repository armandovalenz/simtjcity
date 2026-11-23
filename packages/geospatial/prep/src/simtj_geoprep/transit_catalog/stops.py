"""Stops for the catalog application: terminal BASE stops plus seeded SYNTHETIC_ON_DEMAND stops.

User requirement: buses and route taxis stop on demand, but always use as a base the stations that
are on the map, plus random stops. So, per kept piece:

* BASE stops: the route's associated terminals (catalog level) snapped onto the nearest permitted
  lane of the piece. Every vehicle of the piece stops at every one of them.
* CANDIDATE stops: synthetic locations along the piece, drawn from a seeded stream. Each vehicle
  stops at a seeded random subset. Every candidate is labeled ``SYNTHETIC_ON_DEMAND``.

Everything random is a pure function of text keys hashed with SHA-256 (``unit``), so output does
not depend on Python's ``random`` implementation, the platform, or call order. The key always
contains ``(catalogVersion, networkRevisionId, routeId, ..., runSeed)``. The same inputs and seed
give byte-identical output; a different ``runSeed`` moves candidate stops, visit choices and dwell
times, and never the BASE stop set.

All dwell times, spacings and probabilities are assumptions (SYNTHETIC), not observed service.
"""

from __future__ import annotations

import hashlib
import math
import re
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Final

from simtj_geoprep.transit_catalog.graph import WayIndex
from simtj_geoprep.transit_catalog.mapping import Piece
from simtj_geoprep.transit_catalog.terminals import short_terminal_id

LABEL_BASE: Final = "BASE_TERMINAL"
LABEL_CANDIDATE: Final = "SYNTHETIC_ON_DEMAND"
LABELS: Final = (LABEL_BASE, LABEL_CANDIDATE)
STOP_ID_PREFIX: Final = "transit_"
BASE_ID_PREFIX: Final = "transit_base_"
CANDIDATE_ID_PREFIX: Final = "transit_cand_"
SEED_DERIVATION: Final = (
    "u = sha256('catalogVersion|networkRevisionId|routeId|purpose|piece|index|key|runSeed')[:8]"
    " / 2**64; purposes: candidates, visit, dwell, jitter"
)
# A bus is 12 m long (runner's simtj_bus). A stop whose end is closer than this to the start of the
# first edge cannot be reached by a vehicle departing at position 0.
FIRST_EDGE_MIN_END_M: Final = 15.0
MIN_STOP_M: Final = 5.0
_SAFE = re.compile(r"[^A-Za-z0-9_.:#-]")


@dataclass(frozen=True)
class StopParams:
    run_seed: int = 42
    base_dwell_s: tuple[int, int] = (60, 120)
    candidate_dwell_s: tuple[int, int] = (10, 30)
    mean_spacing_m: Mapping[str, float] = field(
        default_factory=lambda: {"bus": 350.0, "share_taxi": 250.0}
    )
    visit_probability: Mapping[str, float] = field(
        default_factory=lambda: {"bus": 0.3, "share_taxi": 0.5}
    )
    min_spacing_m: float = 100.0  # between candidate stops, along the route
    junction_margin_m: float = 20.0  # from either end of an edge to the stop's nearest end
    base_exclusion_m: float = 60.0  # candidate centre to base stop centre, along the route
    base_stop_length_m: float = 30.0
    candidate_stop_length_m: float = 15.0
    max_snap_m: float = 150.0  # terminal centroid to its lane
    depart_jitter_s: int = 0
    parking: bool = False  # SUMO stop parking attribute; the runner's own stops do not park

    def validate(self) -> StopParams:
        if isinstance(self.run_seed, bool) or not isinstance(self.run_seed, int):
            raise ValueError("run_seed must be an integer")
        for name, (lo, hi) in (
            ("base_dwell_s", self.base_dwell_s),
            ("candidate_dwell_s", self.candidate_dwell_s),
        ):
            if not (isinstance(lo, int) and isinstance(hi, int) and 1 <= lo <= hi):
                raise ValueError(f"{name} must be integers with 1 <= min <= max")
        for mode in ("bus", "share_taxi"):
            if not self.mean_spacing_m.get(mode, 0) > self.min_spacing_m:
                raise ValueError(f"mean_spacing_m[{mode}] must exceed min_spacing_m")
            p = self.visit_probability.get(mode, -1)
            if not 0 <= p <= 1:
                raise ValueError(f"visit_probability[{mode}] must be in [0, 1]")
        if not (
            self.min_spacing_m > 0
            and self.junction_margin_m >= 0
            and self.base_exclusion_m >= 0
            and self.base_stop_length_m >= MIN_STOP_M
            and self.candidate_stop_length_m >= MIN_STOP_M
            and self.max_snap_m > 0
            and self.depart_jitter_s >= 0
            and self.base_exclusion_m
            >= (self.base_stop_length_m + self.candidate_stop_length_m) / 2
        ):
            raise ValueError(
                "stop distances must be positive, lengths at least 5 m, and base_exclusion_m "
                "at least the mean stop length"
            )
        return self

    def as_manifest(self) -> dict[str, Any]:
        return {
            "baseDwellSeconds": list(self.base_dwell_s),
            "baseExclusionM": self.base_exclusion_m,
            "baseStopLengthM": self.base_stop_length_m,
            "candidateDwellSeconds": list(self.candidate_dwell_s),
            "candidateStopLengthM": self.candidate_stop_length_m,
            "departJitterSeconds": self.depart_jitter_s,
            "junctionMarginM": self.junction_margin_m,
            "maxSnapM": self.max_snap_m,
            "meanSpacingM": {m: self.mean_spacing_m[m] for m in ("bus", "share_taxi")},
            "minSpacingM": self.min_spacing_m,
            "parking": self.parking,
            "visitProbability": {m: self.visit_probability[m] for m in ("bus", "share_taxi")},
        }


def unit(*parts: object) -> float:
    """Deterministic uniform value in [0, 1) from the text of ``parts``."""
    text = "|".join(str(p) for p in parts)
    return int(hashlib.sha256(text.encode()).hexdigest()[:16], 16) / float(1 << 64)


def draw_int(u: float, lo: int, hi: int) -> int:
    return lo + min(hi - lo, int(u * (hi - lo + 1)))


def safe_id(text: str) -> str:
    return _SAFE.sub("_", text)


@dataclass(frozen=True)
class PlacedStop:
    stop_id: str
    label: str
    edge_id: str
    edge_index: int
    lane_id: str
    start_pos: float
    end_pos: float
    chainage_m: float  # centre, along the piece's edges
    terminal_id: str | None = None
    terminal_name: str | None = None
    snap_distance_m: float | None = None
    cross_operator: bool = False
    snap_method: str | None = None  # ASSOCIATED_WAY | NEAREST_PIECE_LANE (base stops only)

    @property
    def sort_key(self) -> tuple[int, float]:
        return (self.edge_index, self.start_pos)


@dataclass(frozen=True)
class SkippedTerminal:
    terminal_id: str
    reason: str
    detail: str | None = None


@dataclass(frozen=True)
class PieceStops:
    base: tuple[PlacedStop, ...]
    candidates: tuple[PlacedStop, ...]
    skipped: tuple[SkippedTerminal, ...]

    @property
    def ordered(self) -> tuple[PlacedStop, ...]:
        return tuple(sorted((*self.base, *self.candidates), key=lambda s: s.sort_key))


# --- lanes ----------------------------------------------------------------------------------


def _allowed_lanes(edge: Any, vclass: str) -> list[Any]:
    return sorted(
        (lane for lane in edge.getLanes() if lane.allows(vclass)), key=lambda x: x.getIndex()
    )


def _leads_to(lane: Any, next_edge_id: str | None) -> bool:
    if next_edge_id is None:
        return True
    return any(c.getTo().getID() == next_edge_id for c in lane.getOutgoing())


def choose_lane(edge: Any, vclass: str, next_edge_id: str | None) -> Any | None:
    """Lowest-index lane that allows ``vclass`` and connects to the next edge of the piece."""
    lanes = _allowed_lanes(edge, vclass)
    for lane in lanes:
        if _leads_to(lane, next_edge_id):
            return lane
    return None


def _window(
    length: float, centre: float, size: float, min_end: float = 0.0
) -> tuple[float, float] | None:
    """A stop of ``size`` m around ``centre`` inside ``[0, length]``, end at least ``min_end``."""
    if length < MIN_STOP_M:
        return None
    size = min(size, length)
    start = min(max(0.0, centre - size / 2), length - size)
    end = start + size
    if end < min_end:
        if length < min_end:
            return None
        end = min_end
        start = max(0.0, end - size)
    return round(start, 2), round(end, 2)


class PieceGeometry:
    """Edge list of one kept piece with cumulative chainage and repeat detection."""

    def __init__(self, piece: Piece, net: Any) -> None:
        self.edges = piece.edges
        self.source_index = piece.source_index
        self.lengths = [float(net.getEdge(e).getLength()) for e in piece.edges]
        self.cum = [0.0]
        for length in self.lengths:
            self.cum.append(self.cum[-1] + length)
        counts = Counter(piece.edges)
        self.repeated = {e for e, n in counts.items() if n > 1}
        self.index = {e: i for i, e in reversed(list(enumerate(piece.edges)))}  # first occurrence

    def next_edge(self, i: int) -> str | None:
        return self.edges[i + 1] if i + 1 < len(self.edges) else None


# --- base stops -----------------------------------------------------------------------------


def place_base_stops(
    piece: Piece,
    net: Any,
    vclass: str,
    associations: Sequence[Mapping[str, Any]],
    terminals: Mapping[str, Mapping[str, Any]],
    ways: WayIndex,
    to_xy: Callable[[float, float], tuple[float, float]],
    params: StopParams,
) -> tuple[tuple[PlacedStop, ...], tuple[SkippedTerminal, ...]]:
    geo = PieceGeometry(piece, net)
    placed: list[PlacedStop] = []
    skipped: list[SkippedTerminal] = []
    for assoc in associations:
        tid = assoc["terminalId"]
        terminal = terminals[tid]
        way_edges = [
            e
            for hit in (assoc.get("hits") or [assoc])
            for e in ways.edges_for(int(hit["wayId"]), str(hit["direction"]))
            if e in geo.index
        ]
        xy = to_xy(float(terminal["centroid"][0]), float(terminal["centroid"][1]))
        # 1. the edges of the associated OSM ways on this piece; 2. otherwise the nearest
        # permitted lane of any edge of the piece. Both are capped by ``max_snap_m``.
        method = "ASSOCIATED_WAY" if way_edges else "NEAREST_PIECE_LANE"
        search = list(dict.fromkeys(way_edges)) if way_edges else list(dict.fromkeys(geo.edges))
        best: tuple[float, int, Any, float] | None = None  # distance, edge index, lane, pos
        any_repeated = False
        for edge_id in search:
            if edge_id in geo.repeated:
                any_repeated = True
                continue
            i = geo.index[edge_id]
            lane = choose_lane(net.getEdge(edge_id), vclass, geo.next_edge(i))
            if lane is None:
                continue
            pos, dist = lane.getClosestLanePosAndDist(xy)
            if best is None or (dist, i) < (best[0], best[1]):
                best = (float(dist), i, lane, float(pos))
        if best is None:
            if not way_edges:
                reason = "TERMINAL_NOT_ON_PIECE"
            else:
                reason = "EDGE_REPEATED_IN_PIECE" if any_repeated else "NO_PERMITTED_LANE"
            skipped.append(SkippedTerminal(tid, reason))
            continue
        if not way_edges and best[0] > params.max_snap_m:
            skipped.append(SkippedTerminal(tid, "TERMINAL_NOT_ON_PIECE", f"{best[0]:.1f} m"))
            continue
        dist, i, lane, pos = best
        if dist > params.max_snap_m:
            skipped.append(SkippedTerminal(tid, "SNAP_TOO_FAR", f"{dist:.1f} m"))
            continue
        win = _window(
            geo.lengths[i],
            pos,
            params.base_stop_length_m,
            FIRST_EDGE_MIN_END_M if i == 0 else 0.0,
        )
        if win is None:
            skipped.append(SkippedTerminal(tid, "EDGE_TOO_SHORT"))
            continue
        stop = PlacedStop(
            stop_id=(
                f"{BASE_ID_PREFIX}{safe_id(short_terminal_id(tid))}__{safe_id(lane.getID())}"
                + ("_first" if i == 0 else "")  # first edge: window shifted, so a different stop
            ),
            label=LABEL_BASE,
            edge_id=geo.edges[i],
            edge_index=i,
            lane_id=lane.getID(),
            start_pos=win[0],
            end_pos=win[1],
            chainage_m=round(geo.cum[i] + (win[0] + win[1]) / 2, 3),
            terminal_id=tid,
            terminal_name=str(terminal["name"]),
            snap_distance_m=round(dist, 3),
            cross_operator=bool(assoc.get("crossOperator")),
            snap_method=method,
        )
        clash = next(
            (
                o
                for o in placed
                if o.edge_index == i and win[0] < o.end_pos and o.start_pos < win[1]
            ),
            None,
        )
        if clash is not None:
            skipped.append(SkippedTerminal(tid, "OVERLAPS_BASE_STOP", clash.terminal_id))
            continue
        placed.append(stop)
    placed.sort(key=lambda s: s.sort_key)
    skipped.sort(key=lambda s: (s.terminal_id, s.reason))
    return tuple(placed), tuple(skipped)


# --- candidate stops ------------------------------------------------------------------------


def place_candidates(
    piece: Piece,
    net: Any,
    vclass: str,
    mode: str,
    base: Sequence[PlacedStop],
    params: StopParams,
    *,
    catalog_version: str,
    network_revision_id: str,
    route_id: str,
    piece_number: int,
) -> tuple[PlacedStop, ...]:
    """Seeded candidate locations, spaced by an exponential draw with the mode's mean.

    Constraints (all in the property tests): ``min_spacing_m`` between candidates along the
    route, ``base_exclusion_m`` from every base stop, ``junction_margin_m`` from each end of the
    stop's edge, only on edges of the piece's own (non bridge) source that allow ``vclass``.
    """
    geo = PieceGeometry(piece, net)
    total = geo.cum[-1]
    mean = params.mean_spacing_m[mode]
    seed = (catalog_version, network_revision_id, route_id, "candidates", piece_number)
    out: list[PlacedStop] = []
    s = unit(*seed, "first", params.run_seed) * mean
    n = 0
    last_accepted = -math.inf
    while s < total:
        n += 1
        position = s
        s += params.min_spacing_m - (mean - params.min_spacing_m) * math.log(
            1.0 - unit(*seed, n, params.run_seed)
        )
        i = max(0, min(len(geo.edges) - 1, _edge_at(geo.cum, position)))
        edge_id = geo.edges[i]
        if geo.source_index[i] is None or edge_id in geo.repeated:
            continue
        local = position - geo.cum[i]
        size = params.candidate_stop_length_m
        lo = params.junction_margin_m + size / 2
        hi = geo.lengths[i] - params.junction_margin_m - size / 2
        if hi < lo:
            continue
        local = min(max(local, lo), hi)
        chainage = geo.cum[i] + local
        if chainage - last_accepted < params.min_spacing_m:
            continue
        if any(abs(chainage - b.chainage_m) < params.base_exclusion_m for b in base):
            continue
        lane = choose_lane(net.getEdge(edge_id), vclass, geo.next_edge(i))
        if lane is None:
            continue
        start, end = round(local - size / 2, 2), round(local + size / 2, 2)
        out.append(
            PlacedStop(
                stop_id=f"{CANDIDATE_ID_PREFIX}{safe_id(route_id)}_p{piece_number}_{len(out) + 1}",
                label=LABEL_CANDIDATE,
                edge_id=edge_id,
                edge_index=i,
                lane_id=lane.getID(),
                start_pos=start,
                end_pos=end,
                chainage_m=round(chainage, 3),
            )
        )
        last_accepted = chainage
    return tuple(out)


def _edge_at(cum: Sequence[float], position: float) -> int:
    lo, hi = 0, len(cum) - 2
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if cum[mid] <= position:
            lo = mid
        else:
            hi = mid - 1
    return lo


# --- vehicles -------------------------------------------------------------------------------


@dataclass(frozen=True)
class VehicleStop:
    stop: PlacedStop
    dwell_s: int


def vehicle_stops(
    stops: PieceStops,
    mode: str,
    params: StopParams,
    *,
    catalog_version: str,
    network_revision_id: str,
    route_id: str,
    piece_number: int,
    vehicle_index: int,
) -> tuple[VehicleStop, ...]:
    """Every base stop, plus each candidate with probability ``visit_probability[mode]``."""
    p = params.visit_probability[mode]
    key = (catalog_version, network_revision_id, route_id, piece_number, vehicle_index)
    out: list[VehicleStop] = []
    for stop in stops.ordered:
        if stop.label == LABEL_BASE:
            lo, hi = params.base_dwell_s
        else:
            if not unit(*key[:3], "visit", *key[3:], stop.stop_id, params.run_seed) < p:
                continue
            lo, hi = params.candidate_dwell_s
        dwell = draw_int(unit(*key[:3], "dwell", *key[3:], stop.stop_id, params.run_seed), lo, hi)
        out.append(VehicleStop(stop, dwell))
    return tuple(out)


def departure_jitter(
    params: StopParams,
    *,
    catalog_version: str,
    network_revision_id: str,
    route_id: str,
    piece_number: int,
    vehicle_index: int,
) -> int:
    if params.depart_jitter_s == 0:
        return 0
    u = unit(
        catalog_version,
        network_revision_id,
        route_id,
        "jitter",
        piece_number,
        vehicle_index,
        params.run_seed,
    )
    return draw_int(u, 0, params.depart_jitter_s)


# --- validation -----------------------------------------------------------------------------


class StopValidationError(ValueError):
    """A stop sequence that SUMO could not follow; names the stop and the route piece."""


def validate_stop_sequence(
    piece: Piece, net: Any, vclass: str, sequence: Sequence[PlacedStop], where: str
) -> None:
    """Order, edge membership and lane permission, checked against the live network."""
    previous: PlacedStop | None = None
    for stop in sequence:
        if stop.edge_index >= len(piece.edges) or piece.edges[stop.edge_index] != stop.edge_id:
            raise StopValidationError(f"{where}: stop {stop.stop_id} is not on its piece edge")
        edge = net.getEdge(stop.edge_id)
        lane = next((x for x in edge.getLanes() if x.getID() == stop.lane_id), None)
        if lane is None or not lane.allows(vclass):
            raise StopValidationError(
                f"{where}: lane {stop.lane_id} of stop {stop.stop_id} does not allow {vclass}"
            )
        if not 0 <= stop.start_pos < stop.end_pos <= lane.getLength() + 1e-6:
            raise StopValidationError(f"{where}: stop {stop.stop_id} is outside its lane")
        if previous is not None:
            same_edge = previous.edge_index == stop.edge_index
            if (stop.edge_index, stop.start_pos) <= (previous.edge_index, previous.start_pos) or (
                same_edge and stop.start_pos < previous.end_pos
            ):
                raise StopValidationError(
                    f"{where}: stop {stop.stop_id} is out of route order after {previous.stop_id}"
                )
        previous = stop
