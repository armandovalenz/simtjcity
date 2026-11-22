"""The ``.sumocfg`` (design "SUMO configuration", Requirement 10, task 15.4).

``build_sumocfg`` is pure and canonical. Its header comment is ``simtj-sumo-runner
<runner_version>`` followed by one ``<file> sha256:<hex>`` line per input file, so the checksum
of the configuration covers the content of every simulated input and the runner's own
constants (10.3). SUMO ignores comments.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final
from xml.etree.ElementTree import Element

from simtj_demand.canonical_xml import canonical_xml

NET_FILE: Final[str] = "candidate.net.xml"
VTYPES_FILE: Final[str] = "demand-vtypes.add.xml"
TRANSIT_ADD_FILE: Final[str] = "transit.add.xml"
TLS_ADD_FILE: Final[str] = "tls.add.xml"
# The signal-state export (3d-sumo-scene A-01): one constant additional file with the SUMO
# ``SaveTLSStates`` timed event, present only when the network has a signalized junction.
TLS_STATES_ADD_FILE: Final[str] = "tls-states.add.xml"
TLS_STATES_OUTPUT_FILE: Final[str] = "tls-states.xml"
ROUTES_FILE: Final[str] = "candidate-routes.rou.xml"
# The edgeData definition (X-02): a constant additional file, listed (with its checksum) in the
# header like every other input so the configuration checksum covers it.
EDGEDATA_ADD_FILE: Final[str] = "edgedata.add.xml"
EDGEDATA_OUTPUT_FILE: Final[str] = "edgedata.xml"
EDGEDATA_ID: Final[str] = "edge-metrics"
TRANSIT_ROUTES_FILE: Final[str] = "transit.rou.xml"

# Header order; also the order of ``additional-files`` (vTypes first) and ``route-files``.
INPUT_FILE_ORDER: Final[tuple[str, ...]] = (
    NET_FILE,
    VTYPES_FILE,
    EDGEDATA_ADD_FILE,
    TRANSIT_ADD_FILE,
    TLS_ADD_FILE,
    TLS_STATES_ADD_FILE,
    ROUTES_FILE,
    TRANSIT_ROUTES_FILE,
)
REQUIRED_FILES: Final[frozenset[str]] = frozenset({NET_FILE, VTYPES_FILE, ROUTES_FILE})

OUTPUT_FILES: Final[dict[str, str]] = {
    "tripinfo-output": "tripinfo.xml",
    "summary-output": "summary.xml",
    "statistic-output": "stats.xml",
    "fcd-output": "fcd.xml",
    "log": "sumo.log",
}
FCD_ATTRIBUTES: Final[str] = "x,y,angle,speed,type"
STEP_LENGTH_SECONDS: Final[int] = 1


@dataclass(frozen=True)
class GeneratedFiles:
    """``{file name: sha256 checksum}`` of the input files the configuration lists. The
    transit and signal files are present only when the run has them."""

    checksums: Mapping[str, str]

    def __post_init__(self) -> None:
        unknown = set(self.checksums) - set(INPUT_FILE_ORDER)
        missing = REQUIRED_FILES - set(self.checksums)
        if unknown or missing:
            raise ValueError("input files do not match the configuration's file set")

    def present(self) -> list[str]:
        return [name for name in INPUT_FILE_ORDER if name in self.checksums]


def edgedata_additional() -> bytes:
    """``edgedata.add.xml``: one whole-run ``edgeData`` definition. ``excludeEmpty`` leaves out
    every edge no vehicle sampled; there is no ``period``, so SUMO writes one interval from
    ``begin`` to the end of the run. Internal (junction) edges are not written by default."""
    root = Element("additional")
    definition = Element("edgeData")
    definition.set("id", EDGEDATA_ID)
    definition.set("file", EDGEDATA_OUTPUT_FILE)
    definition.set("excludeEmpty", "true")
    root.append(definition)
    return canonical_xml(root)


def tls_states_additional(tls_ids: Sequence[str] | None = None) -> bytes:
    """``tls-states.add.xml``: the ``SaveTLSStates`` timed event, writing every step.
    With ``tls_ids`` ``None`` it is one event without ``source``, which SUMO 1.28.0 writes for
    every traffic light (checked against the Zona Río network, see README "Signal states").
    With a list it is one event per sorted id, ``source`` set and ``dest`` ``tls-states-<n>.xml``
    (n from 0 by sorted id); kept as the fallback of A-01 and not used by the pipeline."""
    root = Element("additional")
    if tls_ids is None:
        event = Element("timedEvent")
        event.set("type", "SaveTLSStates")
        event.set("dest", TLS_STATES_OUTPUT_FILE)
        root.append(event)
    else:
        for n, tls_id in enumerate(sorted(tls_ids)):
            event = Element("timedEvent")
            event.set("type", "SaveTLSStates")
            event.set("source", tls_id)
            event.set("dest", f"tls-states-{n}.xml")
            root.append(event)
    return canonical_xml(root)


def _option(section: Element, name: str, value: object) -> None:
    option = Element(name)
    option.set("value", str(value))
    section.append(option)


def build_sumocfg(
    *,
    seed: int,
    duration_seconds: int,
    sample_seconds: int,
    files: GeneratedFiles,
    runner_version: str,
) -> bytes:
    """The configuration bytes. No ``random`` option, ``threads`` 1, ``begin`` 0 (10.1)."""
    if sample_seconds < 1:
        raise ValueError("sample_seconds must be at least 1")
    present = files.present()
    header = "\n".join(
        [f"simtj-sumo-runner {runner_version}", *(f"{n} {files.checksums[n]}" for n in present)]
    )
    root = Element("configuration")

    inputs = Element("input")
    _option(inputs, "net-file", NET_FILE)
    additional = [
        n
        for n in (
            VTYPES_FILE,
            EDGEDATA_ADD_FILE,
            TRANSIT_ADD_FILE,
            TLS_ADD_FILE,
            TLS_STATES_ADD_FILE,
        )
        if n in present
    ]
    _option(inputs, "additional-files", ",".join(additional))
    _option(
        inputs,
        "route-files",
        ",".join(n for n in (ROUTES_FILE, TRANSIT_ROUTES_FILE) if n in present),
    )
    root.append(inputs)

    time = Element("time")
    _option(time, "begin", 0)
    _option(time, "end", duration_seconds)
    _option(time, "step-length", STEP_LENGTH_SECONDS)
    root.append(time)

    processing = Element("processing")
    _option(processing, "threads", 1)
    root.append(processing)

    random_number = Element("random_number")
    _option(random_number, "seed", seed)
    root.append(random_number)

    output = Element("output")
    for name in ("tripinfo-output", "summary-output", "statistic-output", "fcd-output"):
        _option(output, name, OUTPUT_FILES[name])
    _option(output, "tripinfo-output.write-unfinished", "false")
    _option(output, "device.fcd.period", sample_seconds)
    _option(output, "fcd-output.attributes", FCD_ATTRIBUTES)
    root.append(output)

    report = Element("report")
    _option(report, "no-step-log", "true")
    _option(report, "duration-log.statistics", "false")
    _option(report, "log", OUTPUT_FILES["log"])
    root.append(report)

    return canonical_xml(root, leading_comment=header)
