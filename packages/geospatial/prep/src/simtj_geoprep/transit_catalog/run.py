"""CLI.

    python -m simtj_geoprep.transit_catalog.run build [--input-dir D] [--out-root D]
    python -m simtj_geoprep.transit_catalog.run apply --catalog D [--network-dir D] [--out-root D]

Offline: no network access. Outputs are derived from unlicensed and ODbL data; keep them out of git.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.transit_catalog.catalog import (
    build_catalog_docs,
    load_catalog,
    sha256_of,
    write_catalog,
)
from simtj_geoprep.transit_catalog.emit import (
    DEFAULT_END_SECONDS,
    DEFAULT_HEADWAY_MINUTES,
    GENERATOR_VERSION,
    ApplyParams,
    apply_catalog,
    write_application,
)
from simtj_geoprep.transit_catalog.mapping import MappingParams
from simtj_geoprep.transit_catalog.stops import StopParams
from simtj_geoprep.transit_catalog.terminals import (
    DEFAULT_CROSS_OPERATOR_RADIUS_M,
    DEFAULT_RADIUS_M,
    AssociationParams,
    associate_from_files,
)

DEFAULT_IMPORT_DIR = Path("packages/geospatial/.local/transit-import")
DEFAULT_ROOT = Path("packages/geospatial/.local/transit-catalog")
DEFAULT_RUN_SEED = 42  # the Zona Río fixture seed
DEFAULT_NETWORK_DIR = Path("fixtures/zona-rio/reference")


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="transit-catalog")
    sub = p.add_subparsers(dest="command", required=True)
    b = sub.add_parser("build", help="build an immutable catalog version")
    b.add_argument("--input-dir", type=Path, default=DEFAULT_IMPORT_DIR)
    b.add_argument("--out-root", type=Path, default=DEFAULT_ROOT)
    t = sub.add_parser(
        "associate", help="add terminals to a catalog: writes a NEW catalog version (1.1.0)"
    )
    t.add_argument("--catalog", type=Path, required=True, help="parent catalog; never modified")
    t.add_argument("--input-dir", type=Path, default=DEFAULT_IMPORT_DIR)
    t.add_argument("--out-root", type=Path, default=DEFAULT_ROOT)
    t.add_argument("--radius-m", type=float, default=DEFAULT_RADIUS_M)
    t.add_argument("--cross-operator-radius-m", type=float, default=DEFAULT_CROSS_OPERATOR_RADIUS_M)
    o = sub.add_parser(
        "original",
        help="write original/routes.geojson (hand-drawn coordinates) under an existing catalog",
    )
    o.add_argument("--catalog", type=Path, required=True)
    o.add_argument("--input-dir", type=Path, default=DEFAULT_IMPORT_DIR)
    a = sub.add_parser("apply", help="apply a catalog version to a network revision")
    a.add_argument("--catalog", type=Path, required=True)
    a.add_argument("--network-dir", type=Path, default=DEFAULT_NETWORK_DIR)
    a.add_argument("--out-root", type=Path, default=DEFAULT_ROOT / "applied")
    a.add_argument("--min-piece-m", type=float, default=300.0)
    a.add_argument("--max-bridge-m", type=float, default=150.0)
    a.add_argument("--bus-headway-min", type=int, default=DEFAULT_HEADWAY_MINUTES["bus"])
    a.add_argument(
        "--share-taxi-headway-min", type=int, default=DEFAULT_HEADWAY_MINUTES["share_taxi"]
    )
    a.add_argument("--end-seconds", type=int, default=DEFAULT_END_SECONDS)
    a.add_argument("--no-stops", action="store_true", help="legacy stop-less flows")
    a.add_argument("--run-seed", type=int, default=DEFAULT_RUN_SEED)
    a.add_argument("--base-dwell-s", type=int, nargs=2, default=[60, 120], metavar=("MIN", "MAX"))
    a.add_argument(
        "--candidate-dwell-s", type=int, nargs=2, default=[10, 30], metavar=("MIN", "MAX")
    )
    a.add_argument("--bus-mean-spacing-m", type=float, default=350.0)
    a.add_argument("--share-taxi-mean-spacing-m", type=float, default=250.0)
    a.add_argument("--bus-visit-probability", type=float, default=0.3)
    a.add_argument("--share-taxi-visit-probability", type=float, default=0.5)
    a.add_argument("--min-spacing-m", type=float, default=100.0)
    a.add_argument("--junction-margin-m", type=float, default=20.0)
    a.add_argument("--base-exclusion-m", type=float, default=60.0)
    a.add_argument("--depart-jitter-s", type=int, default=0)
    a.add_argument("--max-snap-m", type=float, default=150.0, help="terminal to lane cap")
    return p


def _build(args: argparse.Namespace) -> int:
    d: Path = args.input_dir
    matched_raw = (d / "routes.matched.geojson").read_bytes()
    drawn_path = d / "routes.geojson"
    drawn_raw = drawn_path.read_bytes() if drawn_path.is_file() else None
    report_path = d / "match-report.json"
    docs = build_catalog_docs(
        json.loads(matched_raw),
        json.loads(drawn_raw) if drawn_raw else None,
        json.loads((d / "osm-roads.meta.json").read_bytes()),
        json.loads(report_path.read_bytes()) if report_path.is_file() else None,
        matched_sha256=sha256_of(matched_raw),
        drawn_sha256=sha256_of(drawn_raw) if drawn_raw else None,
        generator_version=GENERATOR_VERSION,
    )
    path, created = write_catalog(docs, args.out_root)
    size = sum(f.stat().st_size for f in path.iterdir())
    print(f"{'created' if created else 'exists (identical)'} {path} bytes={size}")
    return 0


def _associate(args: argparse.Namespace) -> int:
    parent = load_catalog(args.catalog)
    params = AssociationParams(args.radius_m, args.cross_operator_radius_m)
    docs = associate_from_files(parent, args.input_dir, params, GENERATOR_VERSION)
    path, created = write_catalog(docs, args.out_root)
    counts = json.loads(docs.manifest_bytes)["terminalCounts"]
    print(f"{'created' if created else 'exists (identical)'} {path} {json.dumps(counts)}")
    return 0


def _original(args: argparse.Namespace) -> int:
    from simtj_geoprep.transit_catalog.original import write_original
    from simtj_geoprep.transit_display import DisplayError

    try:
        info = write_original(args.catalog, args.input_dir)
    except DisplayError as error:
        print(f"invalid input: {error}", file=sys.stderr)
        return 2
    state = "created" if info["created"] else "exists (identical)"
    print(
        f"{state} {args.catalog}/original/routes.geojson routes={info['routes']} "
        f"bytes={info['bytes']} {info['checksum']}"
    )
    return 0


def _apply(args: argparse.Namespace) -> int:
    catalog = load_catalog(args.catalog)
    n: Path = args.network_dir
    manifest = json.loads((n / "manifest.json").read_bytes())
    params = ApplyParams(
        mapping=MappingParams(args.min_piece_m, args.max_bridge_m),
        headway_minutes={"bus": args.bus_headway_min, "share_taxi": args.share_taxi_headway_min},
        end_seconds=args.end_seconds,
        stops=None
        if args.no_stops
        else StopParams(
            run_seed=args.run_seed,
            base_dwell_s=tuple(args.base_dwell_s),
            candidate_dwell_s=tuple(args.candidate_dwell_s),
            mean_spacing_m={
                "bus": args.bus_mean_spacing_m,
                "share_taxi": args.share_taxi_mean_spacing_m,
            },
            visit_probability={
                "bus": args.bus_visit_probability,
                "share_taxi": args.share_taxi_visit_probability,
            },
            min_spacing_m=args.min_spacing_m,
            junction_margin_m=args.junction_margin_m,
            base_exclusion_m=args.base_exclusion_m,
            depart_jitter_s=args.depart_jitter_s,
            max_snap_m=args.max_snap_m,
        ),
    )
    out = apply_catalog(catalog, n / "network.net.xml.gz", n / "id-mapping.json", manifest, params)
    path = write_application(out, args.out_root, manifest["networkRevisionId"], catalog.version)
    totals = json.loads(out.manifest_bytes)["totals"]
    print(f"wrote {path} {json.dumps(totals, sort_keys=True)}")
    return 0


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        if args.command == "build":
            return _build(args)
        if args.command == "original":
            return _original(args)
        return _associate(args) if args.command == "associate" else _apply(args)
    except PrepFailure as error:
        print(f"{error.code}: {error}", file=sys.stderr)
        return 4
    except ValueError as error:
        print(f"invalid parameters: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
