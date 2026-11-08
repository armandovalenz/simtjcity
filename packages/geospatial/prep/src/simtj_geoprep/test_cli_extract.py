"""``extract-fixture-source`` tests on a tiny SYNTHETIC OSM file written by the test.

Not a Zona Rio extract and not real OSM data; the file only exercises clipping, metadata
stripping and deterministic bytes. No network access.
"""

from __future__ import annotations

import gzip
import json
from pathlib import Path

from simtj_geoprep import cli
from simtj_geoprep.boundary import BoxExtent, canonical_box_polygon

META = 'version="3" timestamp="2020-01-01T00:00:00Z" uid="5" user="bob" changeset="9"'
BOX = BoxExtent(west=-117.0, south=32.50, east=-116.99, north=32.51)

# SYNTHETIC: node 1-2 inside, node 3 just outside the box but inside +300 m, node 4 far away.
SYNTHETIC_OSM = (
    "<?xml version='1.0' encoding='UTF-8'?><osm version=\"0.6\">"
    f'<node id="1" {META} lat="32.505" lon="-116.995"/>'
    f'<node id="2" {META} lat="32.507" lon="-116.995"/>'
    f'<node id="3" {META} lat="32.511" lon="-116.995"/>'
    f'<node id="4" {META} lat="32.700" lon="-116.800"/>'
    f'<node id="5" {META} lat="32.701" lon="-116.800"/>'
    f'<way id="10" {META}><nd ref="1"/><nd ref="2"/><nd ref="3"/>'
    '<tag k="highway" v="residential"/></way>'
    f'<way id="11" {META}><nd ref="4"/><nd ref="5"/><tag k="highway" v="residential"/></way>'
    "</osm>"
)


def _setup(tmp: Path) -> tuple[Path, Path]:
    src = tmp / "synthetic.osm"
    src.write_text(SYNTHETIC_OSM, encoding="utf-8")
    out = tmp / "out"
    out.mkdir()
    (out / "boundary.geojson").write_text(json.dumps(canonical_box_polygon(BOX)), encoding="utf-8")
    return src, out


def test_extract_fixture_source_clips_strips_metadata_and_is_deterministic(
    tmp_path: Path,
) -> None:
    src, out = _setup(tmp_path)
    assert cli.main(["extract-fixture-source", str(src), str(out)]) == 0
    first = (out / "source.osm.xml.gz").read_bytes()
    text = gzip.decompress(first).decode("utf-8")
    assert 'id="10"' in text and 'id="3"' in text
    assert 'id="11"' not in text and 'id="4"' not in text
    for forbidden in ("user=", "uid=", "changeset=", "timestamp=", 'version="3"'):
        assert forbidden not in text

    out2 = tmp_path / "out2"
    out2.mkdir()
    (out2 / "boundary.geojson").write_text(json.dumps(canonical_box_polygon(BOX)), encoding="utf-8")
    assert cli.main(["extract-fixture-source", str(src), str(out2)]) == 0
    assert (out2 / "source.osm.xml.gz").read_bytes() == first


def test_extract_fixture_source_refuses_overwrite_and_missing_boundary(
    tmp_path: Path,
) -> None:
    src, out = _setup(tmp_path)
    assert cli.main(["extract-fixture-source", str(src), str(out)]) == 0
    assert cli.main(["extract-fixture-source", str(src), str(out)]) == cli.EXIT_USAGE
    empty = tmp_path / "empty"
    empty.mkdir()
    assert cli.main(["extract-fixture-source", str(src), str(empty)]) == cli.EXIT_USAGE
