"""Match hand-drawn transit routes to the OSM road graph and build the output documents.

All matching happens in ``METRIC_CRS``; GeoJSON output is WGS84 ``[lon, lat]``.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np
import shapely

from simtj_geoprep.errors import GeoValidationError
from simtj_geoprep.transit_match.hmm import (
    Chain,
    Orientation,
    chain_offsets,
    chain_polyline,
    match_line,
)
from simtj_geoprep.transit_match.params import (
    METRIC_CRS,
    MatchParams,
    QualityThresholds,
    quality_tier,
)
from simtj_geoprep.transit_match.road_graph import RoadGraph, metric_transformers

COORD_DECIMALS = 7  # about 1 cm


def read_routes(doc: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Validated LineString features of a routes FeatureCollection (WGS84 [lon, lat])."""
    if doc.get("type") != "FeatureCollection" or not isinstance(doc.get("features"), list):
        raise GeoValidationError("routes must be a GeoJSON FeatureCollection", "/")
    out: list[dict[str, Any]] = []
    for i, f in enumerate(doc["features"]):
        geom = f.get("geometry") or {}
        coords = geom.get("coordinates")
        if geom.get("type") != "LineString" or not isinstance(coords, list) or len(coords) < 2:
            raise GeoValidationError(
                "route must be a LineString with 2+ positions", f"/features/{i}"
            )
        arr = np.array(coords, dtype=float)
        if arr.ndim != 2 or arr.shape[1] < 2 or not np.isfinite(arr[:, :2]).all():
            raise GeoValidationError(
                "route coordinates must be finite [lon, lat]", f"/features/{i}"
            )
        if (
            not (-180 <= arr[:, 0]).all()
            or not (arr[:, 0] <= 180).all()
            or abs(arr[:, 1]).max() > 90
        ):
            raise GeoValidationError(
                "coordinates are not [lon, lat] within WGS84", f"/features/{i}"
            )
        out.append(f)
    return out


def routes_to_metric(routes: Sequence[Mapping[str, Any]]) -> list[np.ndarray]:
    forward, _ = metric_transformers()
    lines: list[np.ndarray] = []
    for f in routes:
        c = np.array(f["geometry"]["coordinates"], dtype=float)[:, :2]
        x, y = forward.transform(c[:, 0], c[:, 1])
        lines.append(np.column_stack([x, y]))
    return lines


def corridor_polygon(lines: Sequence[np.ndarray], margin_m: float) -> Any:
    return shapely.unary_union([shapely.linestrings(line).buffer(margin_m) for line in lines])


def way_sequence(graph: RoadGraph, chain: Chain) -> list[dict[str, Any]]:
    """Ordered OSM way ids with traversal direction (relative to the way's node order)."""
    seq: list[dict[str, Any]] = []
    for t in chain.traversals:
        length = t.hi - t.lo
        if length <= 0 and seq:
            continue
        way = int(graph.way_id[t.arc])
        direction = "forward" if graph.forward[t.arc] else "backward"
        contra = bool(graph.contraflow[t.arc])
        last = seq[-1] if seq else None
        if last and last["wayId"] == way and last["direction"] == direction:
            last["lengthM"] = round(last["lengthM"] + length, 3)
            last["contraflowExempt"] = last["contraflowExempt"] or contra
        else:
            seq.append(
                {
                    "wayId": way,
                    "direction": direction,
                    "contraflowExempt": contra,
                    "lengthM": round(length, 3),
                }
            )
    return seq


def oneway_violations(graph: RoadGraph, chains: Sequence[Chain]) -> int:
    """Re-checks every traversed arc against its way's direction table. Expected to be 0."""
    bad = 0
    for c in chains:
        for t in c.traversals:
            access = graph.way_access_by_id[int(graph.way_id[t.arc])]
            if not (access.forward if graph.forward[t.arc] else access.backward):
                bad += 1
    return bad


def _to_lonlat(xy: np.ndarray) -> list[list[float]]:
    _, inverse = metric_transformers()
    lon, lat = inverse.transform(xy[:, 0], xy[:, 1])
    return [
        [round(float(a), COORD_DECIMALS), round(float(b), COORD_DECIMALS)]
        for a, b in zip(lon, lat, strict=True)
    ]


def _orientation_summary(o: Orientation) -> dict[str, Any]:
    causes = Counter(g.cause for g in o.gaps if g.kind == "interior")
    return {
        "breaks": o.breaks,
        "matchedRatio": round(o.matched_ratio, 4),
        "breakCauses": dict(causes),
    }


def match_route(
    graph: RoadGraph,
    feature: Mapping[str, Any],
    line_xy: np.ndarray,
    params: MatchParams,
    thresholds: QualityThresholds,
    osm_provenance: Mapping[str, Any],
) -> dict[str, Any]:
    """One output GeoJSON Feature for a drawn route, with metrics and provenance."""
    props = feature["properties"]
    chosen, result, both = match_line(graph, line_xy, params)
    offsets = chain_offsets(result, graph)
    chains = [chain_polyline(graph, c) for c in result.chains]
    chains = [c for c in chains if len(c) >= 2]
    matched_len = float(sum(shapely.length(shapely.linestrings(c)) for c in chains))
    mean_off = float(np.mean(offsets)) if len(offsets) else None
    p95_off = float(np.percentile(offsets, 95)) if len(offsets) else None
    contra_m = sum(
        t.hi - t.lo for c in result.chains for t in c.traversals if graph.contraflow[t.arc]
    )
    violations = oneway_violations(graph, result.chains)
    tier = quality_tier(result.matched_ratio, result.breaks, p95_off, thresholds)

    lonlat = [_to_lonlat(c) for c in chains]
    geometry: dict[str, Any]
    if len(lonlat) == 1:
        geometry = {"type": "LineString", "coordinates": lonlat[0]}
    else:
        geometry = {"type": "MultiLineString", "coordinates": lonlat}

    metrics = {
        "drawnLengthM": round(result.drawn_length_m, 1),
        "matchedDrawnLengthM": round(result.matched_drawn_m, 1),
        "matchedRatio": round(result.matched_ratio, 4),
        "matchedPathLengthM": round(matched_len, 1),
        "meanOffsetM": None if mean_off is None else round(mean_off, 1),
        "p95OffsetM": None if p95_off is None else round(p95_off, 1),
        "breaks": result.breaks,
        "onewayViolations": violations,
        "contraflowExemptM": round(float(contra_m), 1),
        "tier": tier,
    }
    return {
        "type": "Feature",
        "geometry": geometry,
        "properties": {
            "routeId": props["routeId"],
            "name": props.get("name"),
            "ref": props.get("ref"),
            "operator": props.get("operator"),
            "mode": props.get("mode"),
            "orientation": chosen,
            "returnTripMatched": False,
            "metrics": metrics,
            "orientations": {k: _orientation_summary(v) for k, v in both.items()},
            "gaps": [
                {
                    "kind": g.kind,
                    "cause": g.cause,
                    "fromDrawnM": round(g.start_m, 1),
                    "toDrawnM": round(g.end_m, 1),
                    "lengthM": round(g.length_m, 1),
                }
                for g in result.gaps
            ],
            "chains": [
                {
                    "fromDrawnM": round(float(result.along[c.first]), 1),
                    "toDrawnM": round(float(result.along[c.last]), 1),
                    "ways": way_sequence(graph, c),
                }
                for c in result.chains
            ],
            "provenance": {
                "drawnRoute": props.get("provenance"),
                "roadNetwork": dict(osm_provenance),
                "derivation": (
                    "HMM map matching of a hand-drawn line onto OSM roads; a derived database "
                    "under ODbL, keep out of git. Direction of travel is inferred, not published."
                ),
            },
        },
    }


def percentile_or_none(values: Sequence[float], q: float) -> float | None:
    return float(np.percentile(values, q)) if len(values) else None


def build_report(
    features: Sequence[Mapping[str, Any]],
    *,
    params: MatchParams,
    thresholds: QualityThresholds,
    graph_stats: Mapping[str, Any],
    osm_provenance: Mapping[str, Any],
    kml_provenance: Mapping[str, Any] | None,
    runtime_seconds: float | None,
) -> dict[str, Any]:
    rows = []
    for f in features:
        p = f["properties"]
        rows.append(
            {
                "routeId": p["routeId"],
                "name": p["name"],
                "operator": p["operator"],
                "mode": p["mode"],
                "orientation": p["orientation"],
                "orientations": p["orientations"],
                **p["metrics"],
            }
        )
    tiers = Counter(r["tier"] for r in rows)

    def summarize(sub: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
        drawn = sum(r["drawnLengthM"] for r in sub)
        matched = sum(r["matchedDrawnLengthM"] for r in sub)
        t = Counter(r["tier"] for r in sub)
        return {
            "routes": len(sub),
            "tiers": {k: t.get(k, 0) for k in ("good", "review", "failed")},
            "drawnKm": round(drawn / 1000, 3),
            "matchedKm": round(matched / 1000, 3),
            "matchedRatio": round(matched / drawn, 4) if drawn else None,
            "breaks": sum(r["breaks"] for r in sub),
            "onewayViolations": sum(r["onewayViolations"] for r in sub),
            "contraflowExemptKm": round(sum(r["contraflowExemptM"] for r in sub) / 1000, 3),
        }

    operators = sorted({r["operator"] or "(none)" for r in rows})
    by_operator = {
        op: summarize([r for r in rows if (r["operator"] or "(none)") == op]) for op in operators
    }
    ranked = sorted(
        (r for r in rows if r["p95OffsetM"] is not None),
        key=lambda r: r["p95OffsetM"],
        reverse=True,
    )
    return {
        "generatedFrom": "transit-match (HMM, Newson and Krumm style)",
        "metricCrs": METRIC_CRS,
        "params": params.to_json(),
        "qualityThresholds": thresholds.to_json(),
        "qualityRules": (
            "good: matchedRatio >= good_min_matched_ratio and breaks <= good_max_breaks and "
            "p95OffsetM <= good_max_p95_offset_m. failed: matchedRatio < failed_ratio_below or no "
            "matched stretch. review: otherwise. Thresholds are judgment defaults, not validated."
        ),
        "offsetDefinition": (
            "distance from each densified drawn sample to the matched path of its stretch; "
            "unmatched stretches are excluded and appear in matchedRatio and gaps"
        ),
        "graph": dict(graph_stats),
        "roadNetwork": dict(osm_provenance),
        "drawnRoutes": dict(kml_provenance) if kml_provenance else None,
        "runtimeSeconds": None if runtime_seconds is None else round(runtime_seconds, 1),
        "totals": {
            **summarize(rows),
            "tierCounts": {k: tiers.get(k, 0) for k in ("good", "review", "failed")},
        },
        "byOperator": by_operator,
        "worstByP95Offset": [
            {k: r[k] for k in ("routeId", "name", "operator", "p95OffsetM", "meanOffsetM", "tier")}
            for r in ranked[:10]
        ],
        "routes": rows,
    }


def render_markdown(report: Mapping[str, Any]) -> str:
    t = report["totals"]
    lines = [
        "# Transit route map matching report",
        "",
        "Hand-drawn routes (Ruta 664, no license stated, may be outdated) matched to OpenStreetMap "
        "roads (© OpenStreetMap contributors, ODbL). Derived data: keep out of git.",
        "",
        f"- Routes: {t['routes']}; tiers: good {t['tiers']['good']}, "
        f"review {t['tiers']['review']}, "
        f"failed {t['tiers']['failed']}",
        f"- Drawn {t['drawnKm']} km, matched {t['matchedKm']} km (ratio {t['matchedRatio']})",
        f"- Breaks: {t['breaks']}; oneway violations: {t['onewayViolations']}; "
        f"contraflow-exempt km: {t['contraflowExemptKm']}",
        f"- Parameters: `{report['params']}`",
        f"- Quality rules: {report['qualityRules']} Thresholds: `{report['qualityThresholds']}`",
        f"- Offset definition: {report['offsetDefinition']}",
        "",
        "## By operator",
        "",
        "| Operator | Routes | good | review | failed | drawn km | matched km | ratio | breaks |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for op, s in report["byOperator"].items():
        lines.append(
            f"| {op} | {s['routes']} | {s['tiers']['good']} | {s['tiers']['review']} | "
            f"{s['tiers']['failed']} | {s['drawnKm']} | {s['matchedKm']} | {s['matchedRatio']} | "
            f"{s['breaks']} |"
        )
    lines += [
        "",
        "## Worst 10 by p95 offset",
        "",
        "| Route | Operator | p95 m | mean m | tier |",
        "|---|---|---:|---:|---|",
    ]
    for r in report["worstByP95Offset"]:
        lines.append(
            f"| {r['name']} | {r['operator']} | {r['p95OffsetM']} | {r['meanOffsetM']} | "
            f"{r['tier']} |"
        )
    lines += [
        "",
        "## All routes",
        "",
        "| Route | Operator | tier | ratio | mean m | p95 m | breaks | orientation |",
        "|---|---|---|---:|---:|---:|---:|---|",
    ]
    for r in report["routes"]:
        lines.append(
            f"| {r['name']} | {r['operator']} | {r['tier']} | {r['matchedRatio']} | "
            f"{r['meanOffsetM']} | {r['p95OffsetM']} | {r['breaks']} | {r['orientation']} |"
        )
    return "\n".join(lines) + "\n"
