"""Read function of a demand revision (design "Read function", requirements 7.5 and 9.3).

``read_demand_revision`` is called by other specs. It returns only ``READY`` revisions, verifies the
manifest against the checksum the Demand_Pointer recorded, and always carries ``synthetic`` and
``dataLabel``: every demand revision is synthetic and the label is a constant, never input.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Final, Literal

from simtj_contracts import DemandPointer, DemandRevisionManifest, parse_contract
from simtj_contracts._generated.models import Artifact, Routability
from simtj_contracts.validation import load_json

from simtj_demand.aws_store import demand_pointer_sk, project_pk, strip_key_attributes
from simtj_demand.errors import BuilderError
from simtj_demand.manifest import sha256_checksum
from simtj_demand.ports import Blobs, Store

ArtifactEntry = Artifact

SYNTHETIC_LABEL: Final = "SYNTHETIC_DEMAND"


@dataclass(frozen=True)
class DemandRevisionView:
    demand_revision_id: str
    network_revision_id: str
    zone_set_revision_id: str
    synthetic: Literal[True]
    data_label: Literal["SYNTHETIC_DEMAND"]
    trip_count: int
    artifacts: tuple[ArtifactEntry, ...]
    routability: Routability
    manifest_checksum: str


def read_demand_revision(
    project_id: str, demand_revision_id: str, *, store: Store, blobs: Blobs
) -> DemandRevisionView:
    """The ``READY`` revision, or ``NOT_FOUND``; ``INTERNAL_ERROR`` when it is inconsistent."""
    item = store.get_item(project_pk(project_id), demand_pointer_sk(demand_revision_id))
    if item is None or item.get("status") != "READY":
        raise BuilderError("NOT_FOUND")
    try:
        parsed = parse_contract("DemandPointer", strip_key_attributes(item))
    except (TypeError, ValueError):
        raise BuilderError("INTERNAL_ERROR") from None
    pointer = parsed.value
    if (
        not parsed.ok
        or not isinstance(pointer, DemandPointer)
        or pointer.manifest_s3_key is None
        or pointer.manifest_checksum is None
    ):
        raise BuilderError("INTERNAL_ERROR")
    try:
        raw = blobs.get(pointer.manifest_s3_key)
    except KeyError:
        raise BuilderError("INTERNAL_ERROR") from None
    if sha256_checksum(raw) != pointer.manifest_checksum:
        raise BuilderError("INTERNAL_ERROR")
    try:
        result = parse_contract("DemandRevisionManifest", load_json(raw))
    except (TypeError, ValueError, json.JSONDecodeError):
        raise BuilderError("INTERNAL_ERROR") from None
    manifest = result.value
    if (
        not result.ok
        or not isinstance(manifest, DemandRevisionManifest)
        or manifest.demand_revision_id != demand_revision_id
    ):
        raise BuilderError("INTERNAL_ERROR")
    return DemandRevisionView(
        demand_revision_id=manifest.demand_revision_id,
        network_revision_id=manifest.network_revision_id,
        zone_set_revision_id=manifest.zone_set_revision_id,
        synthetic=True,
        data_label=SYNTHETIC_LABEL,
        trip_count=manifest.trip_count,
        artifacts=tuple(manifest.artifacts),
        routability=manifest.routability,
        manifest_checksum=pointer.manifest_checksum,
    )


__all__ = ["DemandRevisionView", "read_demand_revision"]
