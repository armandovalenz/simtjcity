"""Optional transit overlay for a demand build (D-14: buses come only from transit lines).

The runner rejects buses in demand files (``DEMAND_BUS_VTYPE``) and reads transit from its own
``transit.add.xml`` / ``transit.rou.xml`` slot. So transit lines are never merged into
``vtypes.add.xml`` or ``routes.rou.xml``; they travel beside the demand as an overlay produced by
``simtj_geoprep.transit_catalog`` for one network revision. The overlay is not part of the demand
fingerprint or manifest (the Demand_Revision contract has no transit role); it is verified here and
copied next to the demand files in local mode. With no overlay nothing changes.

Headways in the overlay are SYNTHETIC; the overlay manifest says so and this loader requires it.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from simtj_contracts import VEHICLE_CLASSES

from simtj_demand.canonical_xml import parse_xml

ADD_FILE: Final = "transit.add.xml"
ROU_FILE: Final = "transit.rou.xml"
MANIFEST_FILE: Final = "transit-manifest.json"
OVERLAY_FILES: Final = (ADD_FILE, ROU_FILE, MANIFEST_FILE)
_KIND: Final = "TRANSIT_APPLICATION"


class TransitOverlayError(ValueError):
    """The overlay is missing, altered, for another network revision or not labeled synthetic."""


@dataclass(frozen=True)
class TransitOverlay:
    add_xml: bytes
    rou_xml: bytes
    manifest_bytes: bytes
    network_revision_id: str
    catalog_version: str

    def files(self) -> dict[str, bytes]:
        return {ADD_FILE: self.add_xml, ROU_FILE: self.rou_xml, MANIFEST_FILE: self.manifest_bytes}


def _sha(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def load_transit_overlay(directory: Path) -> TransitOverlay:
    try:
        raw = {name: (directory / name).read_bytes() for name in OVERLAY_FILES}
        manifest = json.loads(raw[MANIFEST_FILE])
    except (OSError, ValueError) as exc:
        raise TransitOverlayError("transit overlay files are missing or unreadable") from exc
    if manifest.get("kind") != _KIND:
        raise TransitOverlayError("not a transit application manifest")
    if manifest.get("headway", {}).get("label") != "SYNTHETIC":
        raise TransitOverlayError("transit headways must be labeled SYNTHETIC")
    recorded = {f["name"]: f["checksum"] for f in manifest.get("files", [])}
    for name in (ADD_FILE, ROU_FILE):
        if recorded.get(name) != _sha(raw[name]):
            raise TransitOverlayError(f"{name} does not match its recorded checksum")
    try:
        vtypes = {v.attrib.get("id") for v in parse_xml(raw[ADD_FILE]).iter("vType")}
        routes = parse_xml(raw[ROU_FILE])
    except ValueError as exc:
        raise TransitOverlayError("transit XML is not well formed") from exc
    if vtypes & set(VEHICLE_CLASSES):
        raise TransitOverlayError("transit vTypes must not reuse a demand vehicle class ID")
    for tag in (
        "route",
        "flow",
        "vehicle",
    ):  # routes and vehicles have separate ID namespaces in SUMO
        ids = [e.attrib.get("id") for e in routes if e.tag == tag]
        if len(set(ids)) != len(ids) or any(not (i or "").startswith("transit_") for i in ids):
            raise TransitOverlayError(f"transit {tag} IDs must be unique and start with transit_")
    vehicle_tags = ("flow", "vehicle")
    if any(e.attrib.get("type") not in vtypes for e in routes if e.tag in vehicle_tags):
        raise TransitOverlayError("a transit vehicle uses an undeclared vType")
    _check_stops(manifest, parse_xml(raw[ADD_FILE]), routes)
    return TransitOverlay(
        raw[ADD_FILE],
        raw[ROU_FILE],
        raw[MANIFEST_FILE],
        str(manifest["networkRevisionId"]),
        str(manifest["catalogVersion"]),
    )


_STOP_LABELS: Final = frozenset({"BASE_TERMINAL", "SYNTHETIC_ON_DEMAND"})


def _check_stops(manifest: dict, additional, routes) -> None:  # noqa: ANN001 - ElementTree
    """busStop IDs unique and labeled; every ``<stop>`` names a declared busStop; the manifest
    labels synthetic dwell. A stop-less overlay (``stops.emitted`` false) has no stop elements."""
    bus_stops = [e for e in additional.iter("busStop")]
    stop_refs = [s for e in routes for s in e.iter("stop")]
    emitted = bool((manifest.get("stops") or {}).get("emitted"))
    if not emitted:
        if bus_stops or stop_refs:
            raise TransitOverlayError("stops are present but the manifest says none are emitted")
        return
    if (manifest.get("stops") or {}).get("dwellLabel") != "SYNTHETIC":
        raise TransitOverlayError("transit stop dwell times must be labeled SYNTHETIC")
    ids = [b.attrib.get("id") for b in bus_stops]
    if len(set(ids)) != len(ids) or any(not (i or "").startswith("transit_") for i in ids):
        raise TransitOverlayError("transit busStop IDs must be unique and start with transit_")
    for b in bus_stops:
        labels = {p.attrib.get("value") for p in b.iter("param") if p.attrib.get("key") == "label"}
        if len(labels) != 1 or not labels <= _STOP_LABELS:
            raise TransitOverlayError(f"busStop {b.attrib.get('id')} has no valid label")
    known = set(ids)
    for stop in stop_refs:
        ref = stop.attrib.get("busStop")
        if ref not in known:
            raise TransitOverlayError("a transit stop references an undeclared busStop")
        if not (stop.attrib.get("duration") or "").isdigit():
            raise TransitOverlayError("a transit stop has no integer duration")


def check_overlay_matches(overlay: TransitOverlay, network_revision_id: str) -> None:
    if overlay.network_revision_id != network_revision_id:
        raise TransitOverlayError("the transit overlay was built for another network revision")
