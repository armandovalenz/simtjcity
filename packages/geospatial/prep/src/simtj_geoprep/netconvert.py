"""Run SUMO's netconvert for the Network_Preparer (Requirements 2.4, 20.1, 20.2).

The option list is the fixed list of ``ConversionSettings.netconvert_options``. File arguments
are rewritten to the job's working-directory paths; ``--proj`` always comes from
``settings.projection`` so the recorded projection is the one netconvert used.
"""

from __future__ import annotations

import re
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TextIO

from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.logging import log
from simtj_geoprep.settings import ConversionSettings

NETCONVERT_FAILED = "NETCONVERT_FAILED"
MANIFEST_INVALID = "MANIFEST_INVALID"
STDERR_TAIL_LINES = 20
EXPECTED_NET_OFFSET = "0.00,0.00"
PRUNED_EDGES_FILE = "pruned-edges.txt"  # fixed work-directory name of the 9.3a removal list

_PT_OUTPUTS = frozenset({"--ptstop-output", "--ptline-output"})
_VERSION_RE = re.compile(r"netconvert\s+(\d+\.\d+\.\d+\S*)")


@dataclass(frozen=True)
class NetconvertPaths:
    """Working-directory locations of the netconvert input and outputs."""

    osm_file: Path
    net_file: Path
    stops_file: Path
    lines_file: Path


Runner = Callable[..., "subprocess.CompletedProcess[str]"]


def resolve_netconvert() -> str | None:
    """Return the netconvert binary: ``PATH`` first, then the running interpreter's bin dir."""
    found = shutil.which("netconvert")
    if found:
        return found
    sibling = Path(sys.executable).parent / "netconvert"
    return str(sibling) if sibling.is_file() else None


def build_command(
    settings: ConversionSettings, paths: NetconvertPaths, binary: str = "netconvert"
) -> list[str]:
    """Build the argv from the fixed option list; pt outputs only when ``include_transit``."""
    file_args = {
        "--osm-files": paths.osm_file,
        "--ptstop-output": paths.stops_file,
        "--ptline-output": paths.lines_file,
        "--output-file": paths.net_file,
        # Prune passes (9.3a): the removal list sits next to the extract in the work directory.
        "--remove-edges.input-file": paths.osm_file.parent / PRUNED_EDGES_FILE,
    }
    command = [binary]
    for name, value in settings.netconvert_options:
        if name in _PT_OUTPUTS and not settings.include_transit:
            continue
        if name == "--proj":
            value = settings.projection
        elif name in file_args:
            value = str(file_args[name])
        command.extend([name, value])
    return command


def netconvert_version(binary: str = "netconvert", runner: Runner = subprocess.run) -> str:
    """Read the version from ``netconvert --version``; never assumed."""
    try:
        result = runner([binary, "--version"], capture_output=True, text=True, check=False)
    except OSError as error:
        raise PrepFailure(NETCONVERT_FAILED, "netconvert is not available") from error
    match = _VERSION_RE.search(result.stdout or "")
    if result.returncode != 0 or match is None:
        raise PrepFailure(NETCONVERT_FAILED, "netconvert version could not be read")
    return match.group(1)


def run_netconvert(
    command: Sequence[str],
    *,
    correlation_id: str,
    runner: Runner = subprocess.run,
    stream: TextIO | None = None,
    timeout_seconds: float | None = None,
) -> None:
    """Run netconvert. A non-zero exit gives ``NETCONVERT_FAILED``; the last 20 stderr lines go
    to the log only, never into the exception."""
    try:
        result = runner(
            list(command),
            capture_output=True,
            text=True,
            check=False,
            timeout=timeout_seconds,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        log(
            stream,
            level="error",
            message="netconvert could not run to completion",
            correlationId=correlation_id,
            step="netconvert",
            errorCode=NETCONVERT_FAILED,
        )
        raise PrepFailure(NETCONVERT_FAILED, "netconvert failed") from error
    if result.returncode != 0:
        tail = "\n".join((result.stderr or "").splitlines()[-STDERR_TAIL_LINES:])
        log(
            stream,
            level="error",
            message=f"netconvert exited with {result.returncode}: {tail}",
            correlationId=correlation_id,
            step="netconvert",
            errorCode=NETCONVERT_FAILED,
        )
        raise PrepFailure(NETCONVERT_FAILED, "netconvert failed")


_GENERATED_HEADER_RE = re.compile(
    rb"<!-- generated on [^\n]*?by Eclipse SUMO netconvert (?P<version>\S+)\s.*?-->", re.DOTALL
)


def normalize_net_xml(net_file: Path) -> None:
    """Make netconvert output reproducible: replace the leading ``generated on <timestamp>``
    comment (which also embeds the temporary work paths of the run) with a fixed one that keeps
    only the netconvert version. The network content is untouched; the options used are recorded
    in ``conversion-settings.json``. Files without that header are left as they are."""
    data = net_file.read_bytes()
    match = _GENERATED_HEADER_RE.search(data, 0, 4096)
    if match is None:
        return
    fixed = b"<!-- generated by Eclipse SUMO netconvert " + match.group("version") + b" -->"
    net_file.write_bytes(data[: match.start()] + fixed + data[match.end() :])


def assert_net_offset(net_file: Path) -> None:
    """The network must keep projected coordinates: ``netOffset="0.00,0.00"`` (20.1)."""
    try:
        for _, element in ET.iterparse(net_file, events=("start",)):
            if element.tag == "location":
                if element.get("netOffset") == EXPECTED_NET_OFFSET:
                    return
                break
    except (ET.ParseError, OSError):
        pass
    raise PrepFailure(MANIFEST_INVALID, "network offset is not zero")
