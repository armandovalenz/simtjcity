"""SUMO tool invocation (design "SUMO invocation").

``od2trips`` and ``duarouter`` run as subprocesses from an argument array, never through a shell,
each in its own process group so a deadline can kill the tool and anything it started. Tool output
goes to files in the working directory and is never read into an error message or a log line
(requirement 5.5). Argument templates are checked against ``--help`` of the pinned SUMO version.
"""

from __future__ import annotations

import os
import re
import shutil
import signal
import subprocess  # noqa: S404 - argument arrays only, no shell
import sys
import time
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Final, Literal, Protocol

from simtj_demand.errors import BuilderError

Tool = Literal["od2trips", "duarouter"]

TOOLS: Final[tuple[Tool, ...]] = ("od2trips", "duarouter")
VERSION_PROBE_SECONDS: Final = 30.0
_VERSION_RE: Final = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+$")
_VERSION_LINE_RE: Final = re.compile(r"\b([0-9]+\.[0-9]+\.[0-9]+)\b")


class ToolRunner(Protocol):
    def run(
        self, tool: Tool, args: Sequence[str], *, cwd: Path, deadline: float
    ) -> None:  # raises BuilderError
        """Run ``tool`` in ``cwd``. ``deadline`` is an absolute ``time.monotonic()`` value."""
        ...


def resolve_tool(tool: str) -> str:
    """Path of a SUMO tool: next to the running interpreter (the uv venv), else on ``PATH``."""
    beside = Path(sys.executable).parent / tool
    if beside.is_file() and os.access(beside, os.X_OK):
        return str(beside)
    found = shutil.which(tool)
    if found is None:
        raise BuilderError("DEMAND_TOOL_FAILED", details={"tool": tool})
    return found


class SubprocessToolRunner:
    """``Popen`` with ``start_new_session=True``; stdout and stderr go to files in ``cwd``.

    ``commands`` replaces the executable of a tool (tests use it to run a stand-in script).
    ``clock`` is the monotonic clock the deadline is measured on.
    """

    def __init__(
        self,
        *,
        commands: Mapping[str, Sequence[str]] | None = None,
        clock: Callable[[], float] = time.monotonic,
        env: Mapping[str, str] | None = None,
    ) -> None:
        self._commands = {k: list(v) for k, v in (commands or {}).items()}
        self._clock = clock
        self._env = dict(env) if env is not None else None

    def run(self, tool: Tool, args: Sequence[str], *, cwd: Path, deadline: float) -> None:
        timeout = deadline - self._clock()
        if timeout <= 0:
            raise BuilderError("DEMAND_BUILD_TIMEOUT")
        prefix = self._commands.get(tool) or [resolve_tool(tool)]
        argv = [*prefix, *args]
        env = self._env if self._env is not None else dict(os.environ)
        try:
            with (
                (cwd / f"{tool}.stdout").open("wb") as out,
                (cwd / f"{tool}.stderr").open("wb") as err,
            ):
                proc = subprocess.Popen(  # noqa: S603 - fixed tool name, argument array
                    argv,
                    cwd=cwd,
                    stdin=subprocess.DEVNULL,
                    stdout=out,
                    stderr=err,
                    env=env,
                    start_new_session=True,
                )
                try:
                    code = proc.wait(timeout=timeout)
                except subprocess.TimeoutExpired:
                    _kill_group(proc)
                    raise BuilderError("DEMAND_BUILD_TIMEOUT") from None
                except BaseException:
                    _kill_group(proc)  # e.g. SIGTERM turned into an exception: leave nothing
                    raise
        except OSError as exc:
            raise BuilderError("DEMAND_TOOL_FAILED", details={"tool": tool}) from exc
        if code != 0:
            raise BuilderError("DEMAND_TOOL_FAILED", details={"tool": tool})


def _kill_group(proc: subprocess.Popen[bytes]) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    proc.wait()


def sumo_version(
    runner_env: Mapping[str, str],
    *,
    commands: Mapping[str, Sequence[str]] | None = None,
) -> str:
    """``X.Y.Z`` reported by ``od2trips --version`` and ``duarouter --version``; both must agree."""
    versions: list[str] = []
    for tool in TOOLS:
        prefix = list((commands or {}).get(tool) or [resolve_tool(tool)])
        try:
            done = subprocess.run(  # noqa: S603 - fixed tool name, argument array
                [*prefix, "--version"],
                capture_output=True,
                stdin=subprocess.DEVNULL,
                env=dict(runner_env),
                timeout=VERSION_PROBE_SECONDS,
                check=False,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise BuilderError("DEMAND_TOOL_FAILED", details={"tool": tool}) from exc
        if done.returncode != 0:
            raise BuilderError("DEMAND_TOOL_FAILED", details={"tool": tool})
        first_line = done.stdout.decode("utf-8", errors="replace").splitlines()[:1]
        match = _VERSION_LINE_RE.search(first_line[0]) if first_line else None
        if match is None or not _VERSION_RE.fullmatch(match.group(1)):
            raise BuilderError("DEMAND_TOOL_FAILED", details={"tool": tool})
        versions.append(match.group(1))
    if versions[0] != versions[1]:
        raise BuilderError("DEMAND_TOOL_FAILED", details={"tool": "duarouter"})
    return versions[0]


def od2trips_args(vehicle_class: str, od_files: Sequence[str], seed: int) -> list[str]:
    """Options of one ``od2trips`` call (one call per Vehicle_Class present)."""
    return [
        "--taz-files",
        "districts.taz.xml",
        "--od-matrix-files",
        ",".join(od_files),
        "--output-file",
        f"raw-trips-{vehicle_class}.xml",
        "--vtype",
        vehicle_class,
        "--prefix",
        f"{vehicle_class}_",
        "--seed",
        str(seed),
        "--scale",
        "1",
        "--spread.uniform",
        "true",
        "--departlane",
        "best",
        "--departspeed",
        "max",
        "--precision",
        "2",
        "--write-license",
        "false",
        "--write-metadata",
        "false",
        "--human-readable-time",
        "false",
        "--no-step-log",
        "true",
        "--xml-validation",
        "never",
        "--error-log",
        f"od2trips-{vehicle_class}.log",
    ]


def duarouter_args(seed: int) -> list[str]:
    """Options of the single ``duarouter`` call."""
    return [
        "--net-file",
        "network.net.xml",
        "--route-files",
        "trips.trips.xml",
        "--additional-files",
        "vtypes.add.xml",
        "--output-file",
        "raw-routes.xml",
        "--vtype-output",
        "discard-vtypes.xml",
        "--alternatives-output",
        "discard-alt.xml",
        "--seed",
        str(seed),
        "--ignore-errors",
        "true",
        "--routing-algorithm",
        "dijkstra",
        "--routing-threads",
        "0",
        "--weights.random-factor",
        "1",
        "--precision",
        "2",
        "--write-license",
        "false",
        "--write-metadata",
        "false",
        "--no-step-log",
        "true",
        "--xml-validation",
        "never",
        "--error-log",
        "duarouter.log",
    ]


# The option templates with placeholder values. A test compares it with the committed snapshot of
# the current ``__version__`` (SD-11): a changed template needs a Generator_Version bump.
TOOL_OPTIONS_SNAPSHOT: Final[Mapping[str, tuple[str, ...]]] = {
    "od2trips": tuple(od2trips_args("<class>", ["<od-file>"], 0)),
    "duarouter": tuple(duarouter_args(0)),
}
