"""A tiny real SUMO run for the tests: a three-node line network built with the real
``netconvert`` and simulated with the real ``sumo``. Nothing here fakes a SUMO result."""

from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path

from simtj_runner.checksums import sha256_checksum
from simtj_runner.patch.plain import write_plain
from simtj_runner.sumocfg import (
    NET_FILE,
    ROUTES_FILE,
    TRANSIT_ADD_FILE,
    TRANSIT_ROUTES_FILE,
    VTYPES_FILE,
    GeneratedFiles,
    build_sumocfg,
)
from simtj_runner.testing.plain_builders import edge, network, node

VTYPES = (
    b'<additional><vType id="passenger" vClass="passenger" length="5.0" maxSpeed="13.89"/>'
    b"</additional>"
)
TRANSIT_ADD = b'<additional><vType id="simtj_bus" vClass="bus" length="12.00"/></additional>'
TRANSIT_ROUTES = (
    b'<routes><route id="line" edges="ab bc"/>'
    b'<flow id="transit_line" type="simtj_bus" route="line" begin="0" end="60" period="30" '
    b'departLane="best" departSpeed="max"/></routes>'
)


@dataclass(frozen=True)
class TinyRun:
    directory: Path
    sumocfg: Path
    config_bytes: bytes
    files: GeneratedFiles

    def output(self, name: str) -> Path:
        return self.directory / name


def build_tiny_net(directory: Path, netconvert: str) -> Path:
    """``A -ab-> B -bc-> C`` (200 m each) with the real netconvert."""
    net = network(
        nodes=[node("A", 0, 0), node("B", 200, 0), node("C", 400, 0)],
        edges=[
            edge("ab", "A", "B", [(0, 0), (200, 0)]),
            edge("bc", "B", "C", [(200, 0), (400, 0)]),
        ],
    )
    files = write_plain(net)
    for suffix, data in (
        ("nod", files.nod),
        ("edg", files.edg),
        ("con", files.con),
        ("tll", files.tll),
        ("typ", files.typ or b"<types/>"),
    ):
        (directory / f"t.{suffix}.xml").write_bytes(data)
    out = directory / NET_FILE
    subprocess.run(
        [
            netconvert,
            "--node-files", str(directory / "t.nod.xml"),
            "--edge-files", str(directory / "t.edg.xml"),
            "--connection-files", str(directory / "t.con.xml"),
            "--tllogic-files", str(directory / "t.tll.xml"),
            "--type-files", str(directory / "t.typ.xml"),
            "--offset.disable-normalization", "true",
            "--no-turnarounds", "true",
            "--output-file", str(out),
        ],
        check=True,
        capture_output=True,
    )  # fmt: skip
    return out


def run_tiny_sumo(
    directory: Path,
    binaries: dict[str, str],
    *,
    vehicles: int = 5,
    duration: int = 120,
    seed: int = 42,
    sample: int = 1,
    with_bus: bool = False,
    runner_version: str = "0.0.0",
) -> TinyRun:
    """Write the inputs and the configuration, run ``sumo -c``, and return the paths."""
    net = build_tiny_net(directory, binaries["netconvert"])
    (directory / VTYPES_FILE).write_bytes(VTYPES)
    routes = "".join(
        f'<vehicle id="passenger_{i}" type="passenger" depart="{i * 3}.00" departLane="best" '
        f'departSpeed="max"><route edges="ab bc"/></vehicle>'
        for i in range(vehicles)
    )
    (directory / ROUTES_FILE).write_bytes(f"<routes>{routes}</routes>".encode())
    checksums = {
        NET_FILE: sha256_checksum(net.read_bytes()),
        VTYPES_FILE: sha256_checksum(VTYPES),
        ROUTES_FILE: sha256_checksum((directory / ROUTES_FILE).read_bytes()),
    }
    if with_bus:
        (directory / TRANSIT_ADD_FILE).write_bytes(TRANSIT_ADD)
        (directory / TRANSIT_ROUTES_FILE).write_bytes(TRANSIT_ROUTES)
        checksums[TRANSIT_ADD_FILE] = sha256_checksum(TRANSIT_ADD)
        checksums[TRANSIT_ROUTES_FILE] = sha256_checksum(TRANSIT_ROUTES)
    files = GeneratedFiles(checksums)
    config = build_sumocfg(
        seed=seed,
        duration_seconds=duration,
        sample_seconds=sample,
        files=files,
        runner_version=runner_version,
    )
    cfg = directory / "run.sumocfg"
    cfg.write_bytes(config)
    subprocess.run(
        [binaries["sumo"], "-c", str(cfg)], cwd=directory, check=True, capture_output=True
    )
    return TinyRun(directory, cfg, config, files)
