"""Build the real ``default-demand-1.1.0`` artifacts of the Zona Río fixture (test support).

Runs the same steps as ``run_build`` up to the artifacts: ``build_default_request``, the default
Time_Profile, the zone index and ``build_artifacts`` with the real ``od2trips`` and ``duarouter``.
It stops before the manifest, because the Contract ``DefaultProfile`` still rejects a motorcycle
class split (see ``fixtures/zona-rio/demand-1.1.0/README.md``). Volumes are synthetic assumptions.
"""

from __future__ import annotations

import gzip
import hashlib
import time
from pathlib import Path

import sumolib
from simtj_contracts import DefaultDemandInputs, ZoneSet
from simtj_contracts.validation import load_json, parse_contract

from simtj_demand.default_request import build_default_request
from simtj_demand.pipeline import BuildOutputs, build_artifacts
from simtj_demand.request import apply_default_time_profile
from simtj_demand.sumo_tools import SubprocessToolRunner
from simtj_demand.zones import ZoneIndex, effective_zones

ROOT = Path(__file__).resolve().parents[5]
FIXTURE_ROOT = ROOT / "fixtures" / "zona-rio"
FIXTURE_DIR = FIXTURE_ROOT / "demand-1.1.0"
ARTIFACT_FILES = {
    "od-inputs.json": "od_inputs",
    "vtypes.add.xml": "vtypes",
    "trips.trips.xml": "trips",
    "routes.rou.xml": "routes",
}


def build_1_1_0_artifacts(workdir: Path) -> BuildOutputs:
    """The four artifacts of a ``default-demand-1.1.0`` build over the committed fixture."""
    inputs = DefaultDemandInputs.model_validate(
        load_json((FIXTURE_DIR / "default-demand-inputs.json").read_bytes())
    )
    net_path = workdir / "network.net.xml"
    net_path.write_bytes(
        gzip.decompress((FIXTURE_ROOT / "reference" / "network.net.xml.gz").read_bytes())
    )
    net = sumolib.net.readNet(str(net_path), withInternal=False, withPrograms=False)
    built = build_default_request(net, inputs, project_id="prj-fixture-zona-rio")
    request = apply_default_time_profile(built.request)
    zones_dir = FIXTURE_ROOT / "zones-default"
    zone_set = parse_contract("ZoneSet", load_json((zones_dir / "zones.geojson").read_bytes()))
    assert zone_set.ok and isinstance(zone_set.value, ZoneSet)
    index = ZoneIndex.from_artifacts(zone_set.value, (zones_dir / "zones.taz.xml").read_bytes())
    return build_artifacts(
        request,
        effective_zones(index, request.traffic_inputs),
        net_path,
        runner=SubprocessToolRunner(),
        workdir=workdir / "work",
        deadline=time.monotonic() + 600,
    )


def artifact_checksums(outputs: BuildOutputs) -> dict[str, str]:
    """``sha256:`` of each artifact, by file name."""
    return {
        name: "sha256:" + hashlib.sha256(getattr(outputs, attr)).hexdigest()
        for name, attr in ARTIFACT_FILES.items()
    }
