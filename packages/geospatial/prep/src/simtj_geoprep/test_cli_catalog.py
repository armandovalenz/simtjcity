"""``simtj-geoprep build-fixture`` with a local transit catalog (DC-48): the real netconvert build
of the Zona Río fixture with SYNTHETIC catalog routes drawn along its own streets. Not Ruta 664
data, not a cloud run."""

from __future__ import annotations

import gzip
import json
from pathlib import Path

import pytest

from simtj_geoprep import cli
from simtj_geoprep.netconvert import resolve_netconvert
from simtj_geoprep.test_catalog_injection import (
    CATALOG,
    REFERENCE,
    _feature,
    _original,
    _path_coordinates,
    _path_edges,
)
from simtj_geoprep.transit_catalog.stop_catalog import build_stop_catalog, write_stop_catalog

FIXTURE = REFERENCE.parent

pytestmark = pytest.mark.skipif(resolve_netconvert() is None, reason="netconvert binary not found")


def _catalog_dirs(tmp_path: Path) -> tuple[Path, Path]:
    original = _original(_feature("synth-main", _path_coordinates(_path_edges())))
    catalog = tmp_path / CATALOG
    (catalog / "original").mkdir(parents=True)
    (catalog / "original" / "routes.geojson").write_bytes(original)
    stops, _created = write_stop_catalog(build_stop_catalog(original, 150), tmp_path / "stops")
    return catalog, stops


def test_build_fixture_with_a_catalog_injects_base_routes(tmp_path: Path) -> None:
    catalog, stops = _catalog_dirs(tmp_path)
    out = tmp_path / "out"
    assert cli.build_fixture(out, FIXTURE, catalog, stops) == 0
    roads = json.loads((out / "roads.geojson").read_text())
    settings = json.loads((out / "conversion-settings.json").read_text())
    mapping = json.loads((out / "id-mapping.json").read_text())
    assert (
        roads["schemaVersion"] == settings["schemaVersion"] == mapping["schemaVersion"] == "1.1.0"
    )
    ids = [r["routeId"] for r in roads["transitRoutes"]]
    assert ids and all(i.startswith("catalog-route-synth-main") for i in ids)
    assert settings["transitCatalog"]["catalogVersion"] == CATALOG
    assert settings["transitCatalog"]["stopCatalogVersion"] == stops.name
    # Only the study-area artifacts are written: the catalog inputs stay out of the output.
    assert not any(p.name.startswith("transit") for p in out.iterdir())
    # The street network is the committed reference, byte for byte.
    reference = gzip.decompress((REFERENCE / "network.net.xml.gz").read_bytes())
    assert gzip.decompress((out / "network.net.xml.gz").read_bytes()) == reference


def test_build_fixture_without_a_catalog_is_the_committed_reference(tmp_path: Path) -> None:
    out = tmp_path / "out"
    assert cli.build_fixture(out, FIXTURE) == 0
    for name in ("roads.geojson", "id-mapping.json", "conversion-settings.json"):
        assert (out / name).read_bytes() == (REFERENCE / name).read_bytes(), name


def test_build_fixture_needs_both_catalog_directories(tmp_path: Path) -> None:
    catalog, stops = _catalog_dirs(tmp_path)
    assert cli.build_fixture(tmp_path / "a", FIXTURE, catalog, None) == cli.EXIT_USAGE
    assert cli.build_fixture(tmp_path / "b", FIXTURE, None, stops) == cli.EXIT_USAGE
    assert not (tmp_path / "a").exists() and not (tmp_path / "b").exists()


def test_build_fixture_reports_a_missing_catalog_file(tmp_path: Path) -> None:
    catalog, stops = _catalog_dirs(tmp_path)
    (catalog / "original" / "routes.geojson").unlink()
    assert cli.build_fixture(tmp_path / "out", FIXTURE, catalog, stops) == cli.EXIT_USAGE
