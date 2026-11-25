"""Local_Runner_Mode (design "Local_Runner_Mode", requirement 16).

```
uv run python -m simtj_runner.cli build-inputs --fixture fixtures/zona-rio \\
    --patch-set <file|EMPTY> --seed 42 --duration 3600 [--telemetry] --out <dir>/inputs
uv run python -m simtj_runner.cli local --inputs <dir>/inputs --out <dir>/outputs \\
    [--engine sumo|fake]
```

``build-inputs`` writes the fixture artifacts (``network.net.xml.gz`` decompressed, because the
checksums cover the uncompressed bytes), the patch set and ``run-input.json`` under the fixed
fixture IDs, each at the relative path equal to its S3 key. ``local`` reads that directory,
writes the outputs under the same key layout, and calls the same ``execute_run`` as ``task.py``.
``--engine fake`` needs ``SIMTJ_ALLOW_FAKE_ENGINE=1`` (only unit tests set it) and its output is
labelled fake. The process exit code is the Runner_Exit_Code.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import sys
import uuid
from collections.abc import Sequence
from pathlib import Path
from typing import Any, Final

from simtj_contracts import (
    PatchSet,
    parse_contract,
    run_input_key,
    run_result_manifest_key,
    scenario_interventions_key,
)
from simtj_contracts import (
    demand_manifest_key as _demand_manifest_key,
)
from simtj_contracts import (
    demand_routes_key as _demand_routes_key,
)
from simtj_contracts import (
    demand_vtypes_key as _demand_vtypes_key,
)
from simtj_contracts import (
    network_manifest_key as _network_manifest_key,
)
from simtj_contracts import (
    network_net_xml_key as _network_net_key,
)
from simtj_contracts import (
    network_roads_key as _network_roads_key,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import to_wire

from simtj_runner.adapters.local import FileRunStatusStore, FsBlobStore, JsonlEventSink
from simtj_runner.checksums import sha256_checksum
from simtj_runner.clock import SystemClock
from simtj_runner.context import RunContext, overlap_upload_from_env
from simtj_runner.control import RunControl
from simtj_runner.engine import FakeEngine, SumoEngine
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.logging import JsonLogger
from simtj_runner.pipeline import execute_run
from simtj_runner.ports import Engine, RunnerPorts
from simtj_runner.tools import Tools

EMPTY: Final[str] = "EMPTY"
LOCAL_RUN_FILE: Final[str] = "local-run.json"
SCENARIO_ID: Final[str] = "scn-fixture-zona-rio"
SCENARIO_VERSION_ID: Final[str] = "v000001"
CREATED_AT: Final[str] = "2026-11-08T00:00:00.000Z"
DEFAULT_MAX_RUNTIME_SECONDS: Final[int] = 3600
DEFAULT_MAX_UNROUTABLE_FRACTION: Final[str] = "0.02"
_CORRELATION_NAMESPACE: Final[uuid.UUID] = uuid.UUID("0b5c6a44-5a38-4c3e-9c40-6d4a0f6a1e11")


def _json_bytes(document: Any) -> bytes:
    return (canonical_json(document) + "\n").encode("utf-8")


def _write(root: Path, key: str, body: bytes) -> None:
    path = root.joinpath(*key.split("/"))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)


def build_inputs(
    *,
    fixture: Path,
    patch_set: str,
    seed: int,
    duration_seconds: int,
    telemetry: bool,
    out: Path,
    max_runtime_seconds: int = DEFAULT_MAX_RUNTIME_SECONDS,
    max_unroutable_fraction: str = DEFAULT_MAX_UNROUTABLE_FRACTION,
    reference_dir: Path | None = None,
) -> dict[str, str]:
    """Write the run inputs under ``out``; return the IDs and keys of the run."""
    reference = reference_dir or fixture / "reference"
    demand = fixture / "demand"
    network_manifest_bytes = (reference / "manifest.json").read_bytes()
    network_manifest = json.loads(network_manifest_bytes)
    demand_manifest_bytes = (demand / "manifest.json").read_bytes()
    demand_manifest = json.loads(demand_manifest_bytes)
    project_id = network_manifest["projectId"]
    area_id = network_manifest["areaId"]
    network_revision_id = network_manifest["networkRevisionId"]
    demand_revision_id = demand_manifest["demandRevisionId"]
    with gzip.open(reference / "network.net.xml.gz", "rb") as source:
        network_bytes = source.read()
    network_checksum = next(
        a["checksum"] for a in network_manifest["artifacts"] if a["role"] == "network"
    )
    if sha256_checksum(network_bytes) != network_checksum:
        raise SystemExit("fixture network does not match its manifest checksum")

    if patch_set == EMPTY:
        patch_bytes = _json_bytes(
            {
                "schemaVersion": "1.0.0",
                "baseNetworkRevisionId": network_revision_id,
                "operations": [],
            }
        )
    else:
        patch_bytes = Path(patch_set).read_bytes()
        parsed = PatchSet.model_validate_json(patch_bytes)
        if parsed.base_network_revision_id != network_revision_id:
            raise SystemExit("patch set targets another network revision")
    patch_checksum = sha256_checksum(patch_bytes)
    run_id = f"run-local-{seed}-{patch_checksum.removeprefix('sha256:')[:8]}"
    correlation_id = str(uuid.uuid5(_CORRELATION_NAMESPACE, run_id))

    network_key = _network_net_key(
        project_id=project_id, area_id=area_id, network_revision_id=network_revision_id
    )
    network_manifest_key = _network_manifest_key(
        project_id=project_id, area_id=area_id, network_revision_id=network_revision_id
    )
    roads_key = _network_roads_key(
        project_id=project_id, area_id=area_id, network_revision_id=network_revision_id
    )
    patch_key = scenario_interventions_key(
        project_id=project_id, scenario_id=SCENARIO_ID, scenario_version_id=SCENARIO_VERSION_ID
    )
    demand_manifest_key = _demand_manifest_key(
        project_id=project_id, demand_revision_id=demand_revision_id
    )
    vtypes_key = _demand_vtypes_key(project_id=project_id, demand_revision_id=demand_revision_id)
    routes_key = _demand_routes_key(project_id=project_id, demand_revision_id=demand_revision_id)
    roads_bytes = (reference / "roads.geojson").read_bytes()
    vtypes_bytes = (demand / "vtypes.add.xml").read_bytes()
    routes_bytes = (demand / "routes.rou.xml").read_bytes()
    files = {
        "network": (network_key, network_bytes),
        "networkManifest": (network_manifest_key, network_manifest_bytes),
        "roads": (roads_key, roads_bytes),
        "patchSet": (patch_key, patch_bytes),
        "demandManifest": (demand_manifest_key, demand_manifest_bytes),
        "vtypes": (vtypes_key, vtypes_bytes),
        "routes": (routes_key, routes_bytes),
    }
    for key, body in files.values():
        _write(out, key, body)
    output_prefix = run_result_manifest_key(project_id=project_id, run_id=run_id).removesuffix(
        "manifest.json"
    )
    document = {
        "schemaVersion": "1.0.0",
        "runId": run_id,
        "projectId": project_id,
        "scenarioId": SCENARIO_ID,
        "scenarioVersionId": SCENARIO_VERSION_ID,
        "networkRevisionId": network_revision_id,
        "demandRevisionId": demand_revision_id,
        "interventionsChecksum": patch_checksum,
        "seed": seed,
        "durationSeconds": duration_seconds,
        "maxRuntimeSeconds": max_runtime_seconds,
        "maxUnroutableFraction": max_unroutable_fraction,
        "telemetry": telemetry,
        "outputPrefix": output_prefix,
        "correlationId": correlation_id,
        "createdAt": CREATED_AT,
        "artifacts": [
            {"role": role, "s3Key": key, "checksum": sha256_checksum(body)}
            for role, (key, body) in files.items()
        ],
    }
    result = parse_contract("RunInputManifest", document)
    if not result.ok:
        raise SystemExit("the run input manifest does not satisfy its contract")
    manifest_key = run_input_key(project_id=project_id, run_id=run_id, name="run-input.json")
    _write(out, manifest_key, _json_bytes(to_wire(result.value)))
    summary = {
        "runId": run_id,
        "projectId": project_id,
        "correlationId": correlation_id,
        "runInputManifestKey": manifest_key,
        "outputPrefix": output_prefix,
        "maxRuntimeSeconds": str(max_runtime_seconds),
    }
    (out / LOCAL_RUN_FILE).write_bytes(_json_bytes(summary))
    return summary


def run_local(
    *,
    inputs: Path,
    out: Path,
    engine_name: str,
    work_dir: Path | None = None,
    clock: Any = None,
    max_runtime_seconds: int | None = None,
    log: JsonLogger | None = None,
    control: RunControl | None = None,
) -> RunnerExit:
    """Run the pipeline over ``inputs`` and write the outputs and ``events.jsonl`` to ``out``.
    An invalid ``SIMTJ_OVERLAP_UPLOAD`` exits ``INPUT_MISSING`` before any work (no run item)."""
    overlap_upload = overlap_upload_from_env(os.environ)
    if overlap_upload is None:
        return RunnerExit.INPUT_MISSING
    log = log or JsonLogger()
    clock = clock or SystemClock()
    info = json.loads((inputs / LOCAL_RUN_FILE).read_text(encoding="utf-8"))
    tools = Tools.from_path(log)
    pinned = os.environ.get("SIMTJ_PINNED_SUMO_VERSION") or tools.versions()["sumo"] or ""
    engine: Engine = FakeEngine(pinned) if engine_name == "fake" else SumoEngine(tools.sumo, pinned)
    events = JsonlEventSink(out / "events.jsonl")
    status = FileRunStatusStore(
        out / "run-item.json", events=events, log=log, now_iso=clock.now_iso
    )
    status.create(
        {
            "runId": info["runId"],
            "projectId": info["projectId"],
            "status": "QUEUED",
            "correlationId": info["correlationId"],
        }
    )
    ports = RunnerPorts(
        blobs=FsBlobStore(out, [inputs]), status=status, events=events, engine=engine, clock=clock
    )
    runtime = max_runtime_seconds or int(info["maxRuntimeSeconds"])
    ctx = RunContext(
        run_id=info["runId"],
        correlation_id=info["correlationId"],
        run_input_manifest_key=info["runInputManifestKey"],
        output_prefix=info["outputPrefix"],
        max_runtime_seconds=runtime,
        started_monotonic=clock.monotonic(),
        env_name="local",
        project_id=info["projectId"],
        work_dir=(work_dir or out / ".work") / info["runId"],
        pinned_sumo_version=pinned,
        overlap_upload=overlap_upload,
    )
    return execute_run(ctx, ports, tools=tools, log=log, control=control)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="simtj_runner.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser("build-inputs")
    build.add_argument("--fixture", type=Path, default=Path("fixtures/zona-rio"))
    build.add_argument("--patch-set", default=EMPTY)
    build.add_argument("--seed", type=int, default=42)
    build.add_argument("--duration", type=int, default=3600)
    build.add_argument("--telemetry", action="store_true")
    build.add_argument("--out", type=Path, required=True)
    local = commands.add_parser("local")
    local.add_argument("--inputs", type=Path, required=True)
    local.add_argument("--out", type=Path, required=True)
    local.add_argument("--engine", choices=("sumo", "fake"), default="sumo")
    args = parser.parse_args(argv)
    if args.command == "build-inputs":
        summary = build_inputs(
            fixture=args.fixture,
            patch_set=args.patch_set,
            seed=args.seed,
            duration_seconds=args.duration,
            telemetry=args.telemetry,
            out=args.out,
        )
        sys.stdout.write(json.dumps(summary, sort_keys=True) + "\n")
        return 0
    return int(run_local(inputs=args.inputs, out=args.out, engine_name=args.engine))


if __name__ == "__main__":
    sys.exit(main())
