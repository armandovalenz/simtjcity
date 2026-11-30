"""SUMO engines (design "SUMO configuration", requirements 4.2, 4.8, 6.8, 6.10, 10.1, 16.4).

``SumoEngine`` starts the real ``sumo -c run.sumocfg`` in its own process group, connects with
TraCI on an OS-chosen port and steps in batches of ``BATCH_SECONDS`` simulated seconds. Between
batches it calls the ``EngineControl`` (deadline and SIGTERM checks, progress, telemetry). On
SIGTERM or the wall-clock limit it closes TraCI and kills the SUMO process group.

``FakeEngine`` implements the same protocol for unit tests. It writes generated ``tripinfo``,
``summary``, ``stats`` and ``fcd`` files that are NOT a SUMO execution, reports ``sumoVersion``
``<pin>-fake`` and refuses to construct unless ``SIMTJ_ALLOW_FAKE_ENGINE=1``.
"""

from __future__ import annotations

import hashlib
import os
import signal
import socket
import subprocess
import xml.etree.ElementTree as ET  # noqa: S405 - reading files this runner wrote
from pathlib import Path
from typing import Any, Final

import traci

from simtj_runner.errors import sumo_failure
from simtj_runner.ports import EngineControl, RawVehicle
from simtj_runner.signals import signalized_links
from simtj_runner.sumocfg import TLS_STATES_ADD_FILE, TLS_STATES_OUTPUT_FILE

BATCH_SECONDS: Final[int] = 10
ALLOW_FAKE_ENV: Final[str] = "SIMTJ_ALLOW_FAKE_ENGINE"
FAKE_SUFFIX: Final[str] = "-fake"
CONNECT_RETRIES: Final[int] = 120
# SUMO's stderr goes to this file beside ``run.sumocfg`` so the pipeline can log its tail and
# classify a load error; it lives in the work directory and is removed with it.
SUMO_STDERR_FILE: Final[str] = "sumo.stderr.log"
_KILL_WAIT_SECONDS: Final[float] = 10.0


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _kill_group(process: subprocess.Popen[bytes]) -> None:
    """Kill the SUMO process group (it was started in its own session) and reap it."""
    if process.poll() is None:
        try:
            os.killpg(os.getpgid(process.pid), signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            process.kill()
    try:
        process.wait(timeout=_KILL_WAIT_SECONDS)
    except subprocess.TimeoutExpired:  # pragma: no cover - SIGKILL cannot be ignored
        pass


class SumoEngine:
    """TraCI-driven real SUMO."""

    def __init__(self, sumo_binary: str, sumo_version: str) -> None:
        self._binary = sumo_binary
        self._version = sumo_version

    @property
    def sumo_version(self) -> str:
        return self._version

    @staticmethod
    def _positions(conn: Any) -> list[RawVehicle]:
        """``(vehicleId, x, y, speed, angle, vTypeId)`` in SUMO coordinates for EVERY vehicle
        (ADR-013); the pipeline projects and maps them."""
        return [
            (
                vehicle_id,
                *conn.vehicle.getPosition(vehicle_id),
                conn.vehicle.getSpeed(vehicle_id),
                conn.vehicle.getAngle(vehicle_id),
                conn.vehicle.getTypeID(vehicle_id),
            )
            for vehicle_id in sorted(conn.vehicle.getIDList())
        ]

    def run(
        self, sumocfg_path: Path, *, seed: int, duration_seconds: int, control: EngineControl
    ) -> None:
        # ``seed`` and ``duration_seconds`` are fixed by the configuration file (10.1); they are
        # part of the protocol so the fake can validate against them.
        del seed
        port = _free_port()
        label = f"simtj-{os.getpid()}-{port}"
        with (sumocfg_path.parent / SUMO_STDERR_FILE).open("wb") as stderr_file:
            process = subprocess.Popen(  # noqa: S603
                [self._binary, "-c", str(sumocfg_path), "--remote-port", str(port)],
                cwd=sumocfg_path.parent,
                stdout=subprocess.DEVNULL,
                stderr=stderr_file,
                start_new_session=True,
            )
        conn: Any = None
        try:
            try:
                traci.init(port, CONNECT_RETRIES, "localhost", label, process, False)
                conn = traci.getConnection(label)
            except (traci.TraCIException, traci.FatalTraCIError):
                raise sumo_failure("SUMO_FAILED") from None
            sim_time = 0.0
            while sim_time < duration_seconds:
                control.check()
                target = min(duration_seconds, int(sim_time) + BATCH_SECONDS)
                try:
                    conn.simulationStep(float(target))
                    sim_time = float(conn.simulation.getTime())
                    control.on_batch(sim_time, lambda: self._positions(conn))
                    if conn.simulation.getMinExpectedNumber() <= 0:
                        break  # nothing running and nothing left to depart: SUMO would end too
                except (traci.TraCIException, traci.FatalTraCIError):
                    raise sumo_failure("SUMO_FAILED") from None
            control.on_finished()
            try:
                conn.close()
            except (traci.TraCIException, traci.FatalTraCIError):
                raise sumo_failure("SUMO_FAILED") from None
            conn = None
            try:
                process.wait(timeout=120)
            except subprocess.TimeoutExpired:
                raise sumo_failure("SUMO_FAILED") from None
            if process.returncode != 0:
                raise sumo_failure("SUMO_FAILED")
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:  # noqa: BLE001, S110 - best effort while unwinding
                    pass
            _kill_group(process)


class FakeEngineRefused(RuntimeError):
    """The fake engine was constructed without ``SIMTJ_ALLOW_FAKE_ENGINE=1``."""


class FakeEngine:
    """LABELLED FAKE. Generates output files with the shapes SUMO writes; no simulation runs.

    Each vehicle of ``candidate-routes.rou.xml`` takes ``60 + h`` seconds (``h`` from a hash of
    the seed and the vehicle ID) and is placed on a line inside the network's ``convBoundary``.
    """

    def __init__(self, pinned_sumo_version: str) -> None:
        if os.environ.get(ALLOW_FAKE_ENV) != "1":
            raise FakeEngineRefused(f"set {ALLOW_FAKE_ENV}=1 to use the fake engine")
        self._version = pinned_sumo_version + FAKE_SUFFIX

    @property
    def sumo_version(self) -> str:
        return self._version

    @staticmethod
    def _option(cfg: ET.Element, name: str) -> str:
        for element in cfg.iter(name):
            return element.attrib["value"]
        raise ValueError(f"missing option {name}")

    def run(
        self, sumocfg_path: Path, *, seed: int, duration_seconds: int, control: EngineControl
    ) -> None:
        directory = sumocfg_path.parent
        cfg = ET.parse(sumocfg_path).getroot()  # noqa: S314
        period = int(self._option(cfg, "device.fcd.period"))
        x0, y0, x1, y1 = self._conv_boundary(directory / self._option(cfg, "net-file"))
        vehicles = self._vehicles(directory, cfg)
        trips: list[tuple[str, str, float, float]] = []  # id, type, depart, arrival
        for vehicle_id, vtype, depart in vehicles:
            digest = hashlib.sha256(f"{seed}:{vehicle_id}".encode()).digest()
            duration = 60 + digest[0] % 60
            if depart + duration <= duration_seconds:
                trips.append((vehicle_id, vtype, depart, depart + duration))
        inserted = sum(1 for _i, _t, depart in vehicles if depart <= duration_seconds)
        for batch_start in range(0, duration_seconds, BATCH_SECONDS):
            control.check()
            control.on_batch(float(min(duration_seconds, batch_start + BATCH_SECONDS)), lambda: [])
        control.on_finished()
        self._write_tripinfo(directory, trips)
        self._write_summary(directory, duration_seconds, inserted, len(trips))
        (directory / "stats.xml").write_text(
            '<?xml version="1.0" encoding="UTF-8"?>\n<!-- FAKE ENGINE OUTPUT -->\n'
            "<statistics><!-- generated by FakeEngine, not SUMO -->"
            '<teleports total="0" jam="0" yield="0" wrongLane="0"/>'
            '<performance clockBegin="0" clockDuration="0" duration="0"/></statistics>\n',
            encoding="utf-8",
        )
        self._write_fcd(directory, trips, period, (x0, y0, x1, y1), seed)
        self._write_edgedata(directory, directory / self._option(cfg, "net-file"), seed)
        if TLS_STATES_ADD_FILE in self._option(cfg, "additional-files").split(","):
            self._write_tls_states(
                directory, directory / self._option(cfg, "net-file"), duration_seconds, seed
            )

    @staticmethod
    def _conv_boundary(net: Path) -> tuple[float, float, float, float]:
        for _event, element in ET.iterparse(net, events=("start",)):  # noqa: S314
            if element.tag == "location":
                x0, y0, x1, y1 = (float(v) for v in element.attrib["convBoundary"].split(","))
                return x0, y0, x1, y1
        raise ValueError("network has no location")

    @staticmethod
    def _vehicles(directory: Path, cfg: ET.Element) -> list[tuple[str, str, float]]:
        names = FakeEngine._option(cfg, "route-files").split(",")
        found: list[tuple[str, str, float]] = []
        for name in names:
            for element in ET.parse(directory / name).getroot():  # noqa: S314
                if element.tag == "vehicle":
                    found.append(
                        (
                            element.attrib["id"],
                            element.attrib.get("type", "passenger"),
                            float(element.attrib["depart"]),
                        )
                    )
        return sorted(found, key=lambda v: (v[2], v[0]))

    @staticmethod
    def _write_tripinfo(directory: Path, trips: list[tuple[str, str, float, float]]) -> None:
        lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            "<!-- FAKE ENGINE OUTPUT -->",
            "<tripinfos><!-- generated by FakeEngine, not SUMO -->",
        ]
        for vehicle_id, vtype, depart, arrival in trips:
            duration = arrival - depart
            lines.append(
                f'    <tripinfo id="{vehicle_id}" depart="{depart:.2f}" arrival="{arrival:.2f}" '
                f'duration="{duration:.2f}" waitingTime="2.00" waitingCount="1" '
                f'timeLoss="{duration / 4:.2f}" vType="{vtype}"/>'
            )
        lines.append("</tripinfos>")
        (directory / "tripinfo.xml").write_text("\n".join(lines) + "\n", encoding="utf-8")

    @staticmethod
    def _write_summary(directory: Path, duration: int, inserted: int, arrived: int) -> None:
        text = (
            '<?xml version="1.0" encoding="UTF-8"?>\n<!-- FAKE ENGINE OUTPUT -->\n'
            "<summary><!-- generated by FakeEngine, not SUMO -->\n"
            f'    <step time="{duration:.2f}" loaded="{inserted}" inserted="{inserted}" '
            f'running="{inserted - arrived}" waiting="0" ended="{arrived}" arrived="{arrived}" '
            'collisions="0" teleports="0" halting="0" stopped="0" meanWaitingTime="2.00" '
            'meanTravelTime="90.00" meanSpeed="5.00" meanSpeedRelative="0.50" duration="0"/>\n'
            "</summary>\n"
        )
        (directory / "summary.xml").write_text(text, encoding="utf-8")

    @staticmethod
    def _write_edgedata(directory: Path, net: Path, seed: int) -> None:
        """LABELLED FAKE: up to 20 non-internal edges (sorted) get hash-derived figures."""
        edge_ids = sorted(
            element.attrib["id"]
            for _event, element in ET.iterparse(net, events=("start",))  # noqa: S314
            if element.tag == "edge" and element.attrib.get("function") != "internal"
        )[:20]
        lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            "<!-- FAKE ENGINE OUTPUT -->",
            "<meandata><!-- generated by FakeEngine, not SUMO -->",
            '    <interval begin="0.00" end="0.00" id="edge-metrics">',
        ]
        for edge_id in edge_ids:
            digest = hashlib.sha256(f"{seed}:{edge_id}:edge".encode()).digest()
            lines.append(
                f'        <edge id="{edge_id}" sampledSeconds="100.00" '
                f'waitingTime="{digest[0] % 20:.2f}" occupancy="{digest[1] % 50:.2f}" '
                f'speed="{3 + digest[2] % 12:.2f}" departed="0" arrived="0" '
                f'entered="{2 + digest[3] % 4}" left="1"/>'
            )
        lines += ["    </interval>", "</meandata>"]
        (directory / "edgedata.xml").write_text("\n".join(lines) + "\n", encoding="utf-8")

    @staticmethod
    def _write_tls_states(directory: Path, net: Path, duration: int, seed: int) -> None:
        """LABELLED FAKE: every traffic light alternates all-green and all-red in 30 s phases,
        offset by a hash of the seed and its id; one row per second like SUMO's output."""
        links = signalized_links(net)
        lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            "<!-- FAKE ENGINE OUTPUT -->",
            "<tlsStates><!-- generated by FakeEngine, not SUMO -->",
        ]
        offsets = {
            tls_id: hashlib.sha256(f"{seed}:{tls_id}:tls".encode()).digest()[0] % 60
            for tls_id in links
        }
        for time in range(duration):
            for tls_id in sorted(links):
                green = ((time + offsets[tls_id]) // 30) % 2 == 0
                state = ("G" if green else "r") * links[tls_id]
                lines.append(
                    f'    <tlsState time="{time:.2f}" id="{tls_id}" programID="0" phase="0" '
                    f'state="{state}"/>'
                )
        lines.append("</tlsStates>")
        (directory / TLS_STATES_OUTPUT_FILE).write_text("\n".join(lines) + "\n", encoding="utf-8")

    @staticmethod
    def _write_fcd(
        directory: Path,
        trips: list[tuple[str, str, float, float]],
        period: int,
        box: tuple[float, float, float, float],
        seed: int,
    ) -> None:
        x0, y0, x1, y1 = box
        frames: dict[int, list[str]] = {}
        for vehicle_id, vtype, depart, arrival in trips:
            digest = hashlib.sha256(f"{seed}:{vehicle_id}:fcd".encode()).digest()
            row = y0 + (y1 - y0) * (0.1 + 0.8 * digest[1] / 255)
            time = int(depart)
            while time < arrival:
                fraction = (time - depart) / (arrival - depart)
                x = x0 + (x1 - x0) * (0.1 + 0.8 * fraction)
                frames.setdefault(time, []).append(
                    f'<vehicle id="{vehicle_id}" x="{x:.2f}" y="{row:.2f}" angle="90.00" '
                    f'type="{vtype}" speed="8.00"/>'
                )
                time += period
        lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            "<!-- FAKE ENGINE OUTPUT -->",
            "<fcd-export><!-- generated by FakeEngine, not SUMO -->",
        ]
        for time in sorted(frames):
            lines.append(f'    <timestep time="{time:.2f}">')
            lines.extend(f"        {line}" for line in sorted(frames[time]))
            lines.append("    </timestep>")
        lines.append("</fcd-export>")
        (directory / "fcd.xml").write_text("\n".join(lines) + "\n", encoding="utf-8")
