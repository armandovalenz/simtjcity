"""Network_Preparer with a transit catalog (DC-48), end to end over the in-memory fakes.

The network is built by the REAL netconvert from the hand-written synthetic crossing of
``test_task``; the catalog is a tiny SYNTHETIC one drawn along its west-east street. S3, DynamoDB
and SSM are fakes (``fakes.py``): nothing here is a cloud run, and no Ruta 664 data is involved.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from simtj_contracts import (
    transit_catalog_original_routes_key,
    transit_stop_catalog_manifest_key,
    transit_stop_catalog_stops_key,
)

from simtj_geoprep import task
from simtj_geoprep.artifacts import artifact_keys
from simtj_geoprep.netconvert import resolve_netconvert
from simtj_geoprep.settings import ConversionSettings
from simtj_geoprep.test_task import (
    AREA,
    INPUT_KEY,
    LIMITS,
    PROJECT,
    REVISION,
    Env,
    StepClock,
    assert_failed,
)
from simtj_geoprep.transit_catalog.stop_catalog import build_stop_catalog

pytestmark = pytest.mark.skipif(resolve_netconvert() is None, reason="netconvert binary not found")

CATALOG = "transit-catalog-0123456789ab"


def _original() -> bytes:
    # West to east along latitude 32.5300, the street of ways 10 and 11 (about 380 m).
    line = [[-117.0225, 32.5300], [-117.0187, 32.5300]]
    document = {
        "type": "FeatureCollection",
        "catalogVersion": CATALOG,
        "attribution": "SYNTHETIC test catalog, not Ruta 664 data",
        "license": {
            "drawnRoutes": "synthetic",
            "osmDerived": "ODbL-1.0",
            "redistribution": "NOT_CLEARED",
        },
        "retrievedAt": "2026-01-01T00:00:00.000Z",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "catalogRouteId": "synth-a",
                    "name": "Synthetic A",
                    "operator": "Synthetic operator",
                    "mode": "bus",
                    "fareText": None,
                    "scheduleText": None,
                    "orientation": "as_drawn",
                },
                "geometry": {"type": "LineString", "coordinates": line},
            }
        ],
    }
    return json.dumps(document, sort_keys=True, separators=(",", ":")).encode()


def _put_catalog(env: Env, spacing: int = 100) -> tuple[str, str]:
    original = _original()
    docs = build_stop_catalog(original, spacing)
    env.blob.objects[transit_catalog_original_routes_key(catalog_version=CATALOG)] = original
    env.blob.objects[transit_stop_catalog_manifest_key(stop_catalog_version=docs.version)] = (
        docs.manifest_bytes
    )
    env.blob.objects[transit_stop_catalog_stops_key(stop_catalog_version=docs.version)] = (
        docs.stops_bytes
    )
    return CATALOG, docs.version


def _run(env: Env, settings: ConversionSettings) -> task.PrepOutcome:
    job = task.PrepJob(PROJECT, AREA, "corr-1", INPUT_KEY, env.fixture, env.work)
    return task.prepare_network(
        job,
        task.PrepPorts(env.blob, env.db, env.params),
        settings.without_quality_gates(),
        StepClock(),
        limits_prefix=LIMITS,
    )


def _documents(env: Env) -> dict[str, dict]:
    keys = artifact_keys(PROJECT, AREA, REVISION)
    return {
        role: json.loads(env.blob.objects[keys[role]])
        for role in ("roads", "conversionSettings", "idMapping", "networkIdIndex")
    }


def test_a_catalog_adds_base_routes_stops_and_provenance(tmp_path: Path) -> None:
    env = Env(tmp_path)
    catalog, stops = _put_catalog(env)
    outcome = _run(
        env,
        ConversionSettings(transit_catalog_version=catalog, transit_stop_catalog_version=stops),
    )
    assert (outcome.outcome, outcome.exit_code) == ("READY", 0)
    docs = _documents(env)
    roads, settings, mapping, index = (
        docs["roads"],
        docs["conversionSettings"],
        docs["idMapping"],
        docs["networkIdIndex"],
    )
    assert roads["schemaVersion"] == mapping["schemaVersion"] == "1.1.0"
    assert settings["schemaVersion"] == "1.1.0"
    route_ids = [r["routeId"] for r in roads["transitRoutes"]]
    assert route_ids == sorted(route_ids) and "osm-route-100" in route_ids
    catalog_routes = [
        r for r in roads["transitRoutes"] if r["routeId"].startswith("catalog-route-")
    ]
    assert [r["routeId"] for r in catalog_routes] == ["catalog-route-synth-a"]
    assert catalog_routes[0]["name"] == "Synthetic operator · Synthetic A"
    assert catalog_routes[0]["headwayMinutes"] == 15 and len(catalog_routes[0]["stopIds"]) >= 2
    stop_ids = set(catalog_routes[0]["stopIds"])
    assert stop_ids <= set(index["transitStopIds"])
    assert set(route_ids) == set(index["transitRouteIds"])
    entries = {e["stopId"]: e for e in mapping["transitStops"]}
    for stop_id in stop_ids:
        assert entries[stop_id]["osmRefs"] == []
        assert entries[stop_id]["catalogRef"] == {"stopCatalogVersion": stops, "stopId": stop_id}
    assert settings["transitCatalog"] == {
        "catalogVersion": catalog,
        "stopCatalogVersion": stops,
        "spacingMeters": 100,
    }
    assert {"routeId": "catalog-route-synth-a", "source": "CATALOG_DEFAULT"} in settings[
        "transitRouteHeadwaySources"
    ]
    assert settings["excludedCatalogRoutes"] == []
    stop_features = [f for f in roads["features"] if f["properties"]["kind"] == "stop"]
    assert stop_ids <= {f["id"] for f in stop_features}


def test_without_a_catalog_the_documents_stay_at_1_0_0(tmp_path: Path) -> None:
    env = Env(tmp_path)
    assert _run(env, ConversionSettings()).outcome == "READY"
    docs = _documents(env)
    assert docs["roads"]["schemaVersion"] == docs["idMapping"]["schemaVersion"] == "1.0.0"
    assert docs["conversionSettings"]["schemaVersion"] == "1.0.0"
    assert "transitCatalog" not in docs["conversionSettings"]
    assert "excludedCatalogRoutes" not in docs["conversionSettings"]
    assert all("catalogRef" not in s for s in docs["idMapping"]["transitStops"])
    assert [r["routeId"] for r in docs["roads"]["transitRoutes"]] == ["osm-route-100"]


def test_the_network_itself_is_the_same_with_and_without_a_catalog(tmp_path: Path) -> None:
    plain, with_catalog = Env(tmp_path / "a"), Env(tmp_path / "b")
    catalog, stops = _put_catalog(with_catalog)
    assert _run(plain, ConversionSettings()).outcome == "READY"
    assert (
        _run(
            with_catalog,
            ConversionSettings(transit_catalog_version=catalog, transit_stop_catalog_version=stops),
        ).outcome
        == "READY"
    )
    keys = artifact_keys(PROJECT, AREA, REVISION)
    for role in ("network", "sourceOsm", "featureIndex", "networkGeometry"):
        assert plain.blob.objects[keys[role]] == with_catalog.blob.objects[keys[role]], role


def test_a_missing_catalog_object_fails_the_preparation(tmp_path: Path) -> None:
    env = Env(tmp_path)
    catalog, stops = _put_catalog(env)
    del env.blob.objects[transit_stop_catalog_stops_key(stop_catalog_version=stops)]
    outcome = _run(
        env,
        ConversionSettings(transit_catalog_version=catalog, transit_stop_catalog_version=stops),
    )
    assert_failed(env, outcome, "SOURCE_UNAVAILABLE")


def test_a_stop_catalog_cut_from_another_route_catalog_fails(tmp_path: Path) -> None:
    env = Env(tmp_path)
    _catalog, stops = _put_catalog(env)
    other = "transit-catalog-ba9876543210"
    env.blob.objects[transit_catalog_original_routes_key(catalog_version=other)] = _original()
    outcome = _run(
        env,
        ConversionSettings(transit_catalog_version=other, transit_stop_catalog_version=stops),
    )
    assert_failed(env, outcome, "STOP_CATALOG_INVALID")


def test_a_tampered_stop_file_fails_its_checksum(tmp_path: Path) -> None:
    env = Env(tmp_path)
    catalog, stops = _put_catalog(env)
    key = transit_stop_catalog_stops_key(stop_catalog_version=stops)
    env.blob.objects[key] = env.blob.objects[key] + b" "
    outcome = _run(
        env,
        ConversionSettings(transit_catalog_version=catalog, transit_stop_catalog_version=stops),
    )
    assert_failed(env, outcome, "STOP_CATALOG_INVALID")


def test_one_catalog_version_without_the_other_is_rejected() -> None:
    with pytest.raises(ValueError, match="set together"):
        ConversionSettings(transit_catalog_version=CATALOG)
    with pytest.raises(ValueError, match="set together"):
        ConversionSettings(transit_stop_catalog_version="transit-stops-0123456789ab")
    with pytest.raises(ValueError, match="not a transit catalog version"):
        ConversionSettings(
            transit_catalog_version="latest",
            transit_stop_catalog_version="transit-stops-0123456789ab",
        )


def test_main_reads_the_catalog_versions_from_the_environment(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = Env(tmp_path)
    catalog, stops = _put_catalog(env)
    seen: list[ConversionSettings] = []
    real = task.prepare_network

    def spy(job, ports, settings, clock, **kwargs):  # type: ignore[no-untyped-def]
        seen.append(settings)
        return real(job, ports, settings.without_quality_gates(), clock, **kwargs)

    monkeypatch.setattr(task, "prepare_network", spy)
    environ = {
        "PROJECT_ID": PROJECT,
        "CORRELATION_ID": "corr-1",
        "JOB_ID": AREA,
        "INPUT_KEY": INPUT_KEY,
        "SIMTJ_FIXTURE_DIR": str(env.fixture),
        "LIMITS_PARAMETER_PREFIX": LIMITS,
        "TRANSIT_CATALOG_VERSION": catalog,
        "TRANSIT_STOP_CATALOG_VERSION": stops,
    }
    ports = task.PrepPorts(env.blob, env.db, env.params)
    assert task.main(environ, ports=ports, clock=StepClock(), work_dir=env.work) == 0
    assert (seen[0].transit_catalog_version, seen[0].transit_stop_catalog_version) == (
        catalog,
        stops,
    )
    # Only one of the two is a configuration error, not a silent downgrade.
    half = {k: v for k, v in environ.items() if k != "TRANSIT_STOP_CATALOG_VERSION"}
    assert task.main(half, ports=ports, clock=StepClock(), work_dir=env.work) == 2
    # Blank values count as unset (a fresh study area: the first one holds 1.1.0 artifacts).
    fresh = Env(tmp_path / "fresh")
    blank = {
        **environ,
        "SIMTJ_FIXTURE_DIR": str(fresh.fixture),
        "TRANSIT_CATALOG_VERSION": " ",
        "TRANSIT_STOP_CATALOG_VERSION": "",
    }
    fresh_ports = task.PrepPorts(fresh.blob, fresh.db, fresh.params)
    assert task.main(blank, ports=fresh_ports, clock=StepClock(), work_dir=fresh.work) == 0
    assert seen[-1].transit_catalog_version is None
