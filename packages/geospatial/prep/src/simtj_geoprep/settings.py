"""Conversion settings recorded verbatim in ``conversion-settings.json`` (Requirement 10.1)."""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from typing import Any

from simtj_contracts import (
    TRANSIT_CATALOG_VERSION_PATTERN,
    TRANSIT_STOP_CATALOG_VERSION_PATTERN,
)
from simtj_contracts.validation import parse_contract

from .errors import PrepFailure

# ConversionSettings, IdMapping and roads.geojson schema version of a preparation with a transit
# catalog (DC-48). Without one every document stays at 1.0.0.
CATALOG_SCHEMA_VERSION = "1.1.0"

EPSG_32611_PROJ = "+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs"

# Fixed netconvert option list (design, "netconvert options"). File arguments use the fixed
# artifact names of the job's working directory. ``--proj`` mirrors the default projection.
# Options of settings 1.0.0 to 1.2.0 (kept for the pinned Zona Rio fixture and for reproducing
# existing revisions).
LEGACY_NETCONVERT_OPTIONS: tuple[tuple[str, str], ...] = (
    ("--osm-files", "source.osm.xml"),
    ("--proj", EPSG_32611_PROJ),
    ("--offset.disable-normalization", "true"),
    ("--output.original-names", "true"),
    ("--geometry.remove", "true"),
    ("--ramps.guess", "true"),
    ("--junctions.join", "true"),
    ("--tls.guess-signals", "true"),
    ("--tls.join", "true"),
    ("--ptstop-output", "stops.xml"),
    ("--ptline-output", "lines.xml"),
    ("--output-file", "network.net.xml"),
)
# Settings 1.3.0: keep only the drivable network (passenger and bus lanes) and write street
# names. Parking aisles, driveways and other service ways carry neither class in SUMO's OSM
# typemap, so they leave the network (product trade-off: parking-lot traffic is not simulated,
# and it already could not be). Both options change ``network.net.xml``, hence the new version.
DEFAULT_NETCONVERT_OPTIONS: tuple[tuple[str, str], ...] = (
    ("--osm-files", "source.osm.xml"),
    ("--proj", EPSG_32611_PROJ),
    ("--offset.disable-normalization", "true"),
    ("--output.original-names", "true"),
    ("--output.street-names", "true"),
    ("--geometry.remove", "true"),
    ("--ramps.guess", "true"),
    ("--keep-edges.by-vclass", "passenger,bus"),
    ("--junctions.join", "true"),
    ("--tls.guess-signals", "true"),
    ("--tls.join", "true"),
    ("--ptstop-output", "stops.xml"),
    ("--ptline-output", "lines.xml"),
    ("--output-file", "network.net.xml"),
)

DEFAULT_HIGHWAY_TYPES: tuple[str, ...] = (
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "motorway_link",
    "trunk_link",
    "primary_link",
    "secondary_link",
    "tertiary_link",
    "living_street",
    "service",
)


@dataclass(frozen=True)
class ConversionSettings:
    # 1.2.0: unreachable stubs are pruned before the gates (9.3a). 1.0.0 had no pruning; the
    # Zona Rio fixture stays on 1.1.0 (no pruning, R-01 tolerance) so its pinned bytes hold.
    #
    # 1.3.0 (network quality): drivable-only network, street names, service ways excluded in the
    # extract, kept ways clipped to the buffer, roads.geojson edges extended to their junctions
    # (``road_gap_bound_meters``) and the quality gates below. The gate parameters and the
    # extract rules are fixed by this version number; ``ConversionSettings`` in the contracts has
    # no field for them yet (contracts PR requested).
    #
    # 1.3.1: the same behaviour and the same ``network.net.xml`` as 1.3.0; only the recorded
    # documents grow (DC-42 ``qualityGates`` / ``extractRules`` in conversion-settings.json,
    # ``quality`` and the ``networkGeometry`` artifact in the manifest).
    settings_version: str = "1.3.1"
    projection: str = EPSG_32611_PROJ  # EPSG:32611 (20.2)
    buffer_meters: int = 300  # (2.2)
    highway_types: tuple[str, ...] = DEFAULT_HIGHWAY_TYPES
    include_transit: bool = True
    transit_route_types: tuple[str, ...] = ("bus",)
    default_headway_minutes: int = 15  # assumption, not observed (10.10)
    max_unreachable_edge_share: float = 0.0  # (9.3)
    netconvert_options: tuple[tuple[str, str], ...] = DEFAULT_NETCONVERT_OPTIONS
    # (9.3a) Re-run netconvert without the stubs `prune.edges_to_prune` finds. When a pass
    # removes edges, `--remove-edges.input-file pruned-edges.txt` is appended to
    # `netconvert_options`, so `conversion-settings.json` records it.
    prune_unreachable_stubs: bool = True
    # (9.3a, 1.3.0) Also remove vehicle-permitted islands that have no edge in the study area.
    prune_margin_islands: bool = True
    # --- 1.3.0 extract rules (extract.py); None/() = legacy behaviour ---
    # ``highway=service`` ways whose ``service=*`` is listed here are not extracted.
    excluded_service_kinds: tuple[str, ...] = ("parking_aisle", "driveway")
    # Keep, of each way, only the nodes inside the buffer plus one node on each side, so a long
    # way cannot inflate the network extent. The way ID is kept (the OSM -> SUMO mapping holds).
    clip_ways_to_buffer: bool = True
    # --- 1.3.0 roads.geojson: extend an edge polyline to its from/to junction when the gap
    # (SUMO cuts shapes back at the junction polygon) is at most this many metres. Measured max
    # gap on the dev network 40.25 m, p90 9.8 m. None = draw the SUMO shape as is.
    road_gap_bound_meters: float | None = 60.0
    # --- 1.3.0 quality gates, evaluated after pruning; None disables a gate. Thresholds are
    # chosen from the measured dev network (see README "Network quality gates").
    max_extent_ratio: float | None = 3.0
    max_vehicle_components: int | None = 1
    max_dead_end_share: float | None = 0.15
    min_name_coverage: float | None = 0.5
    max_service_edge_share: float | None = 0.1
    # --- DC-48 transit catalog. Both None (the default) = no catalog routes, and every output is
    # byte-identical to a preparation without these fields. Both set = inject the catalog's
    # routes as base transit routes; one without the other is rejected.
    transit_catalog_version: str | None = None
    transit_stop_catalog_version: str | None = None

    @property
    def uses_transit_catalog(self) -> bool:
        return self.transit_catalog_version is not None

    def __post_init__(self) -> None:
        if (self.transit_catalog_version is None) != (self.transit_stop_catalog_version is None):
            raise ValueError("transit catalog and stop catalog versions are set together")
        if self.transit_catalog_version is not None and not re.fullmatch(
            TRANSIT_CATALOG_VERSION_PATTERN, self.transit_catalog_version
        ):
            raise ValueError("transit_catalog_version is not a transit catalog version")
        if self.transit_stop_catalog_version is not None and not re.fullmatch(
            TRANSIT_STOP_CATALOG_VERSION_PATTERN, self.transit_stop_catalog_version
        ):
            raise ValueError("transit_stop_catalog_version is not a stop catalog version")
        for name in ("max_dead_end_share", "min_name_coverage", "max_service_edge_share"):
            value = getattr(self, name)
            if value is not None and not 0.0 <= value <= 1.0:
                raise ValueError(f"{name} must be a share in [0, 1]")
        if self.max_extent_ratio is not None and self.max_extent_ratio <= 0:
            raise ValueError("max_extent_ratio must be positive")
        if self.max_vehicle_components is not None and self.max_vehicle_components < 1:
            raise ValueError("max_vehicle_components must be at least 1")
        if self.road_gap_bound_meters is not None and self.road_gap_bound_meters < 0:
            raise ValueError("road_gap_bound_meters must not be negative")

    def without_quality_gates(self) -> ConversionSettings:
        """The same settings with every 1.3.0 quality gate off. For tiny synthetic networks (tests)
        that exercise other behaviour; real preparations never use it."""
        return replace(
            self,
            max_extent_ratio=None,
            max_vehicle_components=None,
            max_dead_end_share=None,
            min_name_coverage=None,
            max_service_edge_share=None,
        )

    def to_document(
        self,
        *,
        schema_version: str = "1.0.0",
        netconvert_version: str,
        transit_route_headway_sources: tuple[tuple[str, str], ...] = (),
        excluded_transit_routes: tuple[tuple[int, str], ...] = (),
        excluded_catalog_routes: tuple[tuple[str, str], ...] = (),
        stop_spacing_meters: int | None = None,
    ) -> dict[str, Any]:
        """Return the ``ConversionSettings`` document shape (camelCase wire names).

        ``netconvert_version`` comes from ``netconvert --version`` and is never assumed.
        Headway sources and exclusions are sorted for deterministic bytes.
        """
        if self.uses_transit_catalog:
            if stop_spacing_meters is None:
                raise ValueError("stop_spacing_meters is required with a transit catalog")
            schema_version = CATALOG_SCHEMA_VERSION  # 1.1.0 (DC-48)
        document: dict[str, Any] = {
            "schemaVersion": schema_version,
            "settingsVersion": self.settings_version,
            "projection": self.projection,
            "bufferMeters": self.buffer_meters,
            "highwayTypes": list(self.highway_types),
            "includeTransit": self.include_transit,
            "maxUnreachableEdgeShare": self.max_unreachable_edge_share,
            "vehiclePermittedClass": "passenger",
            "netconvertVersion": netconvert_version,
            "netconvertOptions": [{"name": n, "value": v} for n, v in self.netconvert_options],
            "transitRouteTypes": list(self.transit_route_types),
            "defaultHeadwayMinutes": self.default_headway_minutes,
            "transitRouteHeadwaySources": [
                {"routeId": r, "source": s} for r, s in sorted(transit_route_headway_sources)
            ],
            "excludedTransitRoutes": [
                {"osmRelationId": i, "reason": r} for i, r in sorted(excluded_transit_routes)
            ],
        }
        if self.uses_transit_catalog:
            document["excludedCatalogRoutes"] = [
                {"catalogRouteId": i, "reason": r} for i, r in sorted(excluded_catalog_routes)
            ]
            document["transitCatalog"] = {
                "catalogVersion": self.transit_catalog_version,
                "stopCatalogVersion": self.transit_stop_catalog_version,
                "spacingMeters": stop_spacing_meters,
            }
        gates = {
            key: value
            for key, value in (
                ("maxVehicleComponents", self.max_vehicle_components),
                ("maxDeadEndShare", self.max_dead_end_share),
                ("minNameCoverage", self.min_name_coverage),
                ("maxServiceEdgeShare", self.max_service_edge_share),
                ("maxExtentToBoxDiagonalRatio", self.max_extent_ratio),
            )
            if value is not None
        }
        if gates:
            document["qualityGates"] = gates
        if (
            self.clip_ways_to_buffer
            or self.excluded_service_kinds
            or self.road_gap_bound_meters is not None
        ):
            rules: dict[str, Any] = {
                "clipWaysToBufferPlusNodes": self.clip_ways_to_buffer,
                "excludedServiceValues": list(self.excluded_service_kinds),
            }
            if self.road_gap_bound_meters is not None:
                rules["roadGapBoundMeters"] = self.road_gap_bound_meters
            document["extractRules"] = rules
        if not parse_contract("ConversionSettings", document).ok:
            raise PrepFailure("MANIFEST_INVALID", "ConversionSettings failed validation")
        return document
