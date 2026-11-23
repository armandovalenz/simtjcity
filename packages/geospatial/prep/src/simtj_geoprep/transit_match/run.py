"""CLI: ``python -m simtj_geoprep.transit_match.run --routes <routes.geojson> --out-dir <dir>``.

Reads the cached Overpass roads in ``<dir>`` (downloads once if absent, unless ``--offline``),
matches every route and writes ``routes.matched.geojson``, ``match-report.json`` and
``match-report.md`` next to them. Keep ``<dir>`` out of git.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import asdict, fields
from pathlib import Path

from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.transit_match.overpass_cache import (
    BBox,
    fetch_roads,
    load_cache,
    read_cached_ways,
)
from simtj_geoprep.transit_match.params import METRIC_CRS, MatchParams, QualityThresholds
from simtj_geoprep.transit_match.pipeline import (
    build_report,
    corridor_polygon,
    match_route,
    read_routes,
    render_markdown,
    routes_to_metric,
)
from simtj_geoprep.transit_match.road_graph import build_road_graph

DEFAULT_BBOX: BBox = (-117.2, 32.2, -116.0, 32.65)


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="transit-match")
    p.add_argument("--routes", required=True, type=Path)
    p.add_argument("--out-dir", required=True, type=Path)
    p.add_argument("--bbox", default=",".join(str(v) for v in DEFAULT_BBOX))
    p.add_argument("--offline", action="store_true", help="never touch the network")
    p.add_argument(
        "--corridor-m", type=float, default=500.0, help="keep roads within this of a route"
    )
    defaults = MatchParams()
    for f in fields(MatchParams):
        p.add_argument(f"--{f.name.replace('_', '-')}", type=type(getattr(defaults, f.name)))
    return p


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    started = time.monotonic()
    overrides = {
        f.name: getattr(args, f.name)
        for f in fields(MatchParams)
        if getattr(args, f.name) is not None
    }
    params = MatchParams(**overrides).validate()
    thresholds = QualityThresholds()
    bbox = tuple(float(v) for v in args.bbox.split(","))
    if len(bbox) != 4:
        print("--bbox needs west,south,east,north", file=sys.stderr)
        return 2

    out: Path = args.out_dir
    out.mkdir(parents=True, exist_ok=True)
    if args.offline and load_cache(out) is None:
        print("no valid Overpass cache and --offline set", file=sys.stderr)
        return 3
    try:
        meta = fetch_roads(bbox, out)  # type: ignore[arg-type]
    except PrepFailure as error:
        print(f"{error.code}: {error}", file=sys.stderr)
        return 4

    routes_doc = json.loads(args.routes.read_text(encoding="utf-8"))
    routes = read_routes(routes_doc)
    lines = routes_to_metric(routes)
    corridor = corridor_polygon(lines, args.corridor_m) if args.corridor_m > 0 else None
    graph, stats = build_road_graph(read_cached_ways(out, meta), corridor=corridor)

    osm = {
        "source": "osm",
        "license": meta["license"],
        "attribution": meta["attribution"],
        "retrievedAt": meta["retrievedAt"],
        "sha256": [f["sha256"] for f in meta["files"]],
        "bbox": meta["bbox"],
        "metricCrs": METRIC_CRS,
    }
    features = [
        match_route(graph, f, line, params, thresholds, osm)
        for f, line in zip(routes, lines, strict=True)
    ]
    kml_prov = routes[0]["properties"].get("provenance") if routes else None
    report = build_report(
        features,
        params=params,
        thresholds=thresholds,
        graph_stats=asdict(stats) | {"corridorM": args.corridor_m},
        osm_provenance=osm,
        kml_provenance=kml_prov,
        runtime_seconds=time.monotonic() - started,
    )
    (out / "routes.matched.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": features}), encoding="utf-8"
    )
    (out / "match-report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    (out / "match-report.md").write_text(render_markdown(report), encoding="utf-8")
    t = report["totals"]
    print(
        f"routes={t['routes']} tiers={t['tierCounts']} matchedKm={t['matchedKm']}/{t['drawnKm']} "
        f"runtime={report['runtimeSeconds']}s"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
