"""Writes a copy of ``fixtures/zona-rio`` whose roads document also has three transit stops and
one base transit route (``osm-route-1``), for the G3 local test (task 19.7).

The committed fixture carries neither, so a transit operation cannot be expressed against it.
The copy keeps the network revision and demand revision IDs, so a run over it is comparable to
the baseline except for its patch set. Usage: ``python make_transit_fixture.py <output-dir>``.
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

from simtj_runner.testing.zona_rio import (
    base_network_bytes,
    bus_path,
    fixture_with_roads,
    reference_facts,
    roads_with_transit,
)


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        sys.stderr.write("usage: make_transit_fixture.py <output-dir>\n")
        return 2
    with tempfile.TemporaryDirectory() as directory:
        net = Path(directory) / "base.net.xml"
        net.write_bytes(base_network_bytes())
        path = bus_path(net)
    fixture_with_roads(Path(argv[1]), roads_with_transit(reference_facts().roads, path))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
