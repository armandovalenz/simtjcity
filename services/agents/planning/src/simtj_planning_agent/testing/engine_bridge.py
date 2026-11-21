"""Test support: call the real TypeScript scenario engine from pytest (not exported).

The engine (``packages/scenario-engine``) owns ``buildNetworkContext`` (the ED-1 twin rule) and
``validatePatchSet`` (the mechanical gate at approval). Tests here run them through ``node``
against the built ``dist`` so the Python twin rule and the candidates this package produces are
checked by the real implementation, never by a copy of it. Needs ``pnpm build`` and Node 24.
"""

import json
import shutil
import subprocess
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[6]
ENGINE_DIST = REPO_ROOT / "packages/scenario-engine/dist/index.js"
BRIDGE = Path(__file__).with_name("engine_bridge.mjs")
TWIN_FIXTURE = REPO_ROOT / "packages/contracts/fixtures/network/ed1-twin-pairs.json"


class EngineUnavailable(RuntimeError):
    """``node`` or the built engine is missing (run ``pnpm build`` with Node 24)."""


def run_engine(
    index: dict[str, Any], roads: dict[str, Any], patch_sets: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    node = shutil.which("node")
    if node is None or not ENGINE_DIST.is_file():
        raise EngineUnavailable("node or packages/scenario-engine/dist is missing")
    request = {
        "engineUrl": ENGINE_DIST.as_uri(),
        "index": index,
        "roads": roads,
        "patchSets": patch_sets or [],
    }
    done = subprocess.run(
        [node, str(BRIDGE)],
        input=json.dumps(request),
        capture_output=True,
        text=True,
        check=False,
        timeout=60,
    )
    if done.returncode != 0:
        raise EngineUnavailable(f"engine bridge failed: {done.stderr[-500:]}")
    result: dict[str, Any] = json.loads(done.stdout)
    return result


def roads_from_twin_fixture(fixture: dict[str, Any]) -> dict[str, Any]:
    """A ``roads.geojson`` document whose edges are the fixture's edges (junctions unsignalized)."""
    features: list[dict[str, Any]] = []
    for edge in fixture["edges"]:
        coords = [[-117.0, 32.5], [-117.0001, 32.5001]]
        features.append(
            {
                "type": "Feature",
                "id": edge["edgeId"],
                "geometry": {"type": "LineString", "coordinates": coords},
                "properties": {
                    "kind": "edge",
                    "fromJunctionId": edge["fromJunctionId"],
                    "toJunctionId": edge["toJunctionId"],
                    "laneCount": 1,
                    "speedMps": 13.9,
                    "allowsVehicles": True,
                    "allowsBus": False,
                    "inStudyArea": True,
                },
            }
        )
    for junction in fixture["networkIdIndex"]["junctionIds"]:
        features.append(
            {
                "type": "Feature",
                "id": junction,
                "geometry": {"type": "Point", "coordinates": [-117.0, 32.5]},
                "properties": {"kind": "junction", "signalized": False},
            }
        )
    return {
        "type": "FeatureCollection",
        "schemaVersion": "1.0.0",
        "networkRevisionId": fixture["networkIdIndex"]["networkRevisionId"],
        "transitRoutes": [],
        "features": features,
    }
