"""Hidden Markov map matching (Newson and Krumm style) over a directed road graph.

States are points on directed arcs. Emission is Gaussian on the distance to the drawn sample;
transition is exponential on ``|route distance - straight distance|`` with shortest paths over
the directed graph. When no candidate or no feasible transition exists, the match is split and
the gap is reported. Nothing is bridged with a straight line.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np
import shapely

from simtj_geoprep.transit_match.params import MatchParams
from simtj_geoprep.transit_match.road_graph import RoadGraph

NEG_INF = float("-inf")


@dataclass(frozen=True, slots=True)
class Cand:
    arc: int
    offset: float
    dist: float


@dataclass(frozen=True, slots=True)
class Traversal:
    """Part of one directed arc used by the matched path, ``lo..hi`` meters from its tail."""

    arc: int
    lo: float
    hi: float


@dataclass(slots=True)
class Chain:
    first: int  # first and last sample index (inclusive)
    last: int
    traversals: list[Traversal]
    states: list[Cand]


@dataclass(frozen=True, slots=True)
class Gap:
    start_m: float
    end_m: float
    kind: str  # leading | interior | trailing
    cause: str  # no_candidate | oneway | no_path | short_chain

    @property
    def length_m(self) -> float:
        return self.end_m - self.start_m


@dataclass(slots=True)
class Orientation:
    """Result of matching one travel direction of a drawn line."""

    samples: np.ndarray
    along: np.ndarray  # drawn distance of each sample from the start, meters
    chains: list[Chain]
    gaps: list[Gap]
    drawn_length_m: float
    matched_drawn_m: float
    break_causes: dict[int, str] = field(default_factory=dict)

    @property
    def breaks(self) -> int:
        return sum(1 for g in self.gaps if g.kind == "interior")

    @property
    def matched_ratio(self) -> float:
        return 1.0 if self.drawn_length_m == 0 else self.matched_drawn_m / self.drawn_length_m


def densify(xy: np.ndarray, spacing: float) -> tuple[np.ndarray, np.ndarray]:
    """Samples every ``spacing`` meters along a polyline, plus its end: ``(points, along)``."""
    line = shapely.linestrings(xy)
    total = float(shapely.length(line))
    if total == 0:
        return xy[:1].copy(), np.zeros(1)
    along = np.arange(0.0, total, spacing)
    if total - along[-1] > 1e-9:
        along = np.append(along, total)
    pts = shapely.get_coordinates(shapely.line_interpolate_point(line, along))
    return pts, along


def _route_distance(
    graph: RoadGraph, a: Cand, b: Cand, radius: float, params: MatchParams
) -> float | None:
    """Directed route distance from state ``a`` to state ``b``, or None when infeasible."""
    if a.arc == b.arc:
        if b.offset >= a.offset:
            return b.offset - a.offset
        if a.offset - b.offset <= params.backtrack_tolerance_m:
            return 0.0
    elif graph.twin[a.arc] == b.arc:
        # A U-turn onto the opposite carriageway is only allowed at a dead end.
        if len(graph.out_arcs[int(graph.head[a.arc])]) > 1:
            return None
    head = int(graph.head[a.arc])
    dist, _ = graph.dijkstra(head, radius)
    reach = dist.get(int(graph.tail[b.arc]))
    if reach is None:
        return None
    return (float(graph.length[a.arc]) - a.offset) + reach + b.offset


def _backtrack(
    layers_back: list[list[int]], last_scores: list[float], states_per: list[list[Cand]]
) -> list[Cand]:
    k = int(np.argmax(last_scores))
    chosen: list[Cand] = []
    for t in range(len(states_per) - 1, -1, -1):
        chosen.append(states_per[t][k])
        if t > 0:
            k = layers_back[t][k]
    chosen.reverse()
    return chosen


def _build_traversals(
    graph: RoadGraph, states: list[Cand], radius: float, tolerance: float
) -> list[Traversal]:
    seq: list[list[float | int]] = [[states[0].arc, states[0].offset, states[0].offset]]
    for prev, cur in zip(states, states[1:], strict=False):
        last = seq[-1]
        last_arc = int(last[0])
        if cur.arc == last_arc and cur.offset >= float(last[2]):
            last[2] = cur.offset
            continue
        if prev.arc == cur.arc == last_arc and prev.offset - cur.offset <= tolerance:
            continue  # drawing jitter: stay put
        last[2] = float(graph.length[last_arc])
        path = graph.path_arcs(int(graph.head[last_arc]), int(graph.tail[cur.arc]), radius)
        if path is None:  # unreachable: the Viterbi step already proved reachability
            raise RuntimeError("path vanished between matched states")
        for arc in path:
            seq.append([arc, 0.0, float(graph.length[arc])])
        seq.append([cur.arc, 0.0, cur.offset])
    return [Traversal(int(a), float(lo), float(hi)) for a, lo, hi in seq]


def match_samples(
    graph: RoadGraph,
    samples: np.ndarray,
    along: np.ndarray,
    cands: list[list[Cand]],
    params: MatchParams,
) -> Orientation:
    """Viterbi over the samples in the given order; splits at gaps."""
    radius = params.sample_spacing_m * 1.5 + params.max_detour_m
    n = len(samples)
    chains: list[Chain] = []
    break_causes: dict[int, str] = {}

    states_per: list[list[Cand]] = []
    back: list[list[int]] = []
    scores: list[float] = []
    start = -1

    def emission(c: Cand) -> float:
        return -0.5 * (c.dist / params.sigma_m) ** 2

    def close(end: int) -> None:
        nonlocal states_per, back, scores, start
        if start >= 0 and states_per:
            states = _backtrack(back, scores, states_per)
            chains.append(
                Chain(
                    start,
                    end,
                    _build_traversals(graph, states, radius, params.backtrack_tolerance_m),
                    states,
                )
            )
        states_per, back, scores, start = [], [], [], -1

    for i in range(n):
        cs = cands[i]
        if not cs:
            close(i - 1)
            continue
        if start < 0:
            start, states_per, back = i, [cs], [[-1] * len(cs)]
            scores = [emission(c) for c in cs]
            continue
        d_gc = float(math.hypot(*(samples[i] - samples[i - 1])))
        prev = states_per[-1]
        new_scores = [NEG_INF] * len(cs)
        new_back = [-1] * len(cs)
        for j, a in enumerate(prev):
            if scores[j] == NEG_INF:
                continue
            for k, b in enumerate(cs):
                d = _route_distance(graph, a, b, radius, params)
                if d is None or d > d_gc + params.max_detour_m:
                    continue
                s = scores[j] - abs(d - d_gc) / params.beta_m + emission(b)
                if s > new_scores[k]:
                    new_scores[k], new_back[k] = s, j
        if all(s == NEG_INF for s in new_scores):
            tails = [int(graph.tail[c.arc]) for c in cs]
            best_prev = max(range(len(prev)), key=lambda j: scores[j])
            near = graph.undirected_reachable(int(graph.head[prev[best_prev].arc]), tails, radius)
            break_causes[i] = "oneway" if near else "no_path"
            close(i - 1)
            start, states_per, back = i, [cs], [[-1] * len(cs)]
            scores = [emission(c) for c in cs]
            continue
        states_per.append(cs)
        back.append(new_back)
        scores = new_scores
    close(n - 1)

    return _summarize(graph, samples, along, cands, chains, break_causes, params)


def _summarize(
    graph: RoadGraph,
    samples: np.ndarray,
    along: np.ndarray,
    cands: list[list[Cand]],
    chains: list[Chain],
    break_causes: dict[int, str],
    params: MatchParams,
) -> Orientation:
    total = float(along[-1]) if len(along) else 0.0
    kept = [
        c
        for c in chains
        if c.last - c.first + 1 >= params.min_chain_samples
        and _path_length(graph, c) >= params.min_path_ratio * float(along[c.last] - along[c.first])
    ]
    gaps: list[Gap] = []

    def cause_in(lo: int, hi: int) -> str:
        """Dominant reason for the unmatched samples ``lo..hi``: a one-way block first."""
        found = {break_causes[i] for i in range(lo, hi + 1) if i in break_causes}
        for cause in ("oneway", "no_path"):
            if cause in found:
                return cause
        if any(not cands[i] for i in range(lo, hi + 1)):
            return "no_candidate"
        return "short_chain"

    prev_last = -1
    prev_end_m = 0.0
    last_sample = len(cands) - 1
    for c in kept:
        c_start = float(along[c.first])
        if c_start - prev_end_m > 1e-9:
            kind = "interior" if prev_last >= 0 else "leading"
            gaps.append(Gap(prev_end_m, c_start, kind, cause_in(prev_last + 1, c.first)))
        prev_last, prev_end_m = c.last, float(along[c.last])
    if kept:
        if total - prev_end_m > 1e-9:
            gaps.append(Gap(prev_end_m, total, "trailing", cause_in(prev_last + 1, last_sample)))
    elif total > 0:
        gaps.append(Gap(0.0, total, "leading", cause_in(0, last_sample)))
    matched = sum(float(along[c.last] - along[c.first]) for c in kept)
    return Orientation(samples, along, kept, gaps, total, matched, break_causes)


def _path_length(graph: RoadGraph, chain: Chain) -> float:
    return float(sum(t.hi - t.lo for t in chain.traversals))


def candidates_for(graph: RoadGraph, samples: np.ndarray, params: MatchParams) -> list[list[Cand]]:
    found = graph.nearest_arcs(samples, params.candidate_radius_m, params.max_candidates)
    return [[Cand(a, o, d) for a, o, d in row] for row in found]


def match_line(
    graph: RoadGraph, line_xy: np.ndarray, params: MatchParams
) -> tuple[str, Orientation, dict[str, Orientation]]:
    """Matches a drawn line as drawn and reversed. Returns ``(chosen, result, both)``.

    The choice prefers a higher matched ratio (more than 0.5 percentage points), then fewer
    breaks, then a lower mean offset, and otherwise keeps the line as drawn. The return trip is
    never synthesized: the result is one travel direction only.
    """
    samples, along = densify(line_xy, params.sample_spacing_m)
    cands = candidates_for(graph, samples, params)
    forward = match_samples(graph, samples, along, cands, params)
    rev_samples = samples[::-1].copy()
    rev_along = (along[-1] - along)[::-1].copy()
    reverse = match_samples(graph, rev_samples, rev_along, cands[::-1], params)
    both = {"as_drawn": forward, "reversed": reverse}

    def mean_offset(o: Orientation) -> float:
        vals = chain_offsets(o)
        return float(np.mean(vals)) if len(vals) else float("inf")

    chosen = "as_drawn"
    ratio_gap = reverse.matched_ratio - forward.matched_ratio
    if ratio_gap > 0.005:
        chosen = "reversed"
    elif abs(ratio_gap) <= 0.005:
        if reverse.breaks < forward.breaks:
            chosen = "reversed"
        elif reverse.breaks == forward.breaks and mean_offset(reverse) < mean_offset(forward) - 1.0:
            chosen = "reversed"
    return chosen, both[chosen], both


def chain_polyline(graph: RoadGraph, chain: Chain) -> np.ndarray:
    """Metric polyline of a chain; every vertex is on an arc segment or is a graph node."""
    pts: list[tuple[float, float]] = []
    for t in chain.traversals:
        for off in (t.lo, t.hi):
            p = graph.arc_point(t.arc, off)
            if not pts or math.hypot(p[0] - pts[-1][0], p[1] - pts[-1][1]) > 1e-6:
                pts.append(p)
    return np.array(pts, dtype=float)


def chain_offsets(o: Orientation, graph: RoadGraph | None = None) -> np.ndarray:
    """Distance from each matched drawn sample to its chain's matched polyline."""
    if graph is None:
        # Fall back to the matched state distance (cheap, used only for orientation choice).
        out: list[float] = []
        for c in o.chains:
            out.extend(s.dist for s in c.states)
        return np.array(out, dtype=float)
    out_arr: list[np.ndarray] = []
    for c in o.chains:
        poly = chain_polyline(graph, c)
        pts = shapely.points(o.samples[c.first : c.last + 1])
        target = shapely.linestrings(poly) if len(poly) >= 2 else shapely.points(poly[0])
        out_arr.append(shapely.distance(pts, target))
    return np.concatenate(out_arr) if out_arr else np.empty(0)
