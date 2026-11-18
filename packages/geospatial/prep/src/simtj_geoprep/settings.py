"""Conversion settings recorded verbatim in ``conversion-settings.json`` (Requirement 10.1)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from simtj_contracts.validation import parse_contract

from .errors import PrepFailure

EPSG_32611_PROJ = "+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs"

# Fixed netconvert option list (design, "netconvert options"). File arguments use the fixed
# artifact names of the job's working directory. ``--proj`` mirrors the default projection.
DEFAULT_NETCONVERT_OPTIONS: tuple[tuple[str, str], ...] = (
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
    settings_version: str = "1.2.0"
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

    def to_document(
        self,
        *,
        schema_version: str = "1.0.0",
        netconvert_version: str,
        transit_route_headway_sources: tuple[tuple[str, str], ...] = (),
        excluded_transit_routes: tuple[tuple[int, str], ...] = (),
    ) -> dict[str, Any]:
        """Return the ``ConversionSettings`` document shape (camelCase wire names).

        ``netconvert_version`` comes from ``netconvert --version`` and is never assumed.
        Headway sources and exclusions are sorted for deterministic bytes.
        """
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
        if not parse_contract("ConversionSettings", document).ok:
            raise PrepFailure("MANIFEST_INVALID", "ConversionSettings failed validation")
        return document
