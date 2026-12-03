"""Scenario, demand, zone set and run documents for the Fixture_Api (test support, a FAKE).

Everything here is SYNTHETIC and labeled so: a scenario named "Zona Rio baseline" with two
versions, a synthetic demand revision, a two-zone zone set and the patch set of the head version.
Ids reuse the Zona Río fixture identities of ``fakes.py``. ``FixtureApi`` serves these routes:

    GET /projects/{p}/scenarios/{s}
    GET /projects/{p}/scenarios/{s}/versions
    GET /projects/{p}/scenarios/{s}/versions/{v}
    GET /projects/{p}/scenarios/{s}/versions/{v}/artifacts/interventions
    GET /projects/{p}/demand-revisions/{d}
    GET /projects/{p}/demand-revisions/{d}/artifacts/manifest
    GET /projects/{p}/areas/{a}/zone-sets/{z}
    GET /projects/{p}/areas/{a}/zone-sets/{z}/artifacts/zonesGeojson

Adversarial tests set ``names`` (free text), ``tamper`` (fields overwritten in a served document,
for example another ``projectId``) and ``fail`` (an HTTP status for one document).
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any, Final

import httpx
from simtj_contracts import load_json
from simtj_contracts.canonical_json import canonical_json

from simtj_planning_agent.testing.fakes import (
    AREA_ID,
    DEMAND_REVISION_ID,
    NETWORK_REVISION_ID,
    PROJECT_ID,
    SCENARIO_ID,
)

if TYPE_CHECKING:
    from simtj_planning_agent.testing.fixture_api import FixtureApi

REPO_ROOT: Final = Path(__file__).resolve().parents[6]
ZONE_SET_ID: Final = "zones-fixture-zona-rio-v1"
HEAD_VERSION: Final = "v000002"
BASE_VERSION: Final = "v000001"
SCENARIO_NAME: Final = "Zona Rio baseline"
ZONE_NAMES: Final = {"zone-centro": "Zona Centro", "zone-otay": "Otay"}
PATCH_EDGE: Final = "-1018404816"
SIGNAL_JUNCTION: Final = "14073401563"
USER_SUB: Final = "11111111-2222-3333-4444-555555555555"
FIXED_TIME: Final = "2026-11-01T09:00:00Z"
CHECKSUM: Final = "sha256:" + "0" * 64


def _json(status: int, doc: Any) -> httpx.Response:
    return httpx.Response(status, content=canonical_json(doc).encode("utf-8"))


def patch_set(version_id: str) -> dict[str, Any]:
    operations: list[dict[str, Any]] = []
    if version_id == HEAD_VERSION:
        operations = [
            {"opId": "op-reverse1", "type": "REVERSE_DIRECTION", "edgeId": PATCH_EDGE},
            {
                "opId": "op-setdir1",
                "type": "SET_EDGE_DIRECTION",
                "edgeId": "-1020650447",
                "direction": "ONE_WAY_FORWARD",
            },
            {
                "opId": "op-signal1",
                "type": "SET_SIGNAL_PHASE",
                "junctionId": SIGNAL_JUNCTION,
                "phaseId": "0",
                "durationSeconds": 45,
            },
            {
                "opId": "op-route1",
                "type": "UPSERT_TRANSIT_ROUTE",
                "routeId": "route-synth-1",
                "name": "Synthetic route",
                "mode": "BUS",
                "stopIds": ["stop-synth-1", "stop-synth-2"],
                "headwayMinutes": 12,
            },
        ]
    return {
        "schemaVersion": "1.0.0",
        "baseNetworkRevisionId": NETWORK_REVISION_ID,
        "operations": operations,
    }


def _version_doc(version_id: str) -> dict[str, Any]:
    return {
        "schemaVersion": "1.0.0",
        "versionId": version_id,
        "scenarioId": SCENARIO_ID,
        "projectId": PROJECT_ID,
        "parentVersionId": None if version_id == BASE_VERSION else BASE_VERSION,
        "networkRevisionId": NETWORK_REVISION_ID,
        "demandRevisionId": DEMAND_REVISION_ID,
        "interventionsS3Key": f"projects/{PROJECT_ID}/scenarios/{SCENARIO_ID}"
        f"/versions/{version_id}/interventions.json",
        "interventionsChecksum": CHECKSUM,
        "operationCount": len(patch_set(version_id)["operations"]),
        "createdBy": {"kind": "USER", "userId": USER_SUB},
        "createdAt": FIXED_TIME,
        "status": "READY",
    }


def _zones(names: Mapping[str, str]) -> dict[str, Any]:
    def ring(lon: float, lat: float) -> list[list[list[float]]]:
        return [
            [[lon, lat], [lon + 0.02, lat], [lon + 0.02, lat + 0.01], [lon, lat + 0.01], [lon, lat]]
        ]

    def feature(zone_id: str, kind: str, lon: float, lat: float) -> dict[str, Any]:
        return {
            "type": "Feature",
            "geometry": {"type": "Polygon", "coordinates": ring(lon, lat)},
            "properties": {
                "zoneId": zone_id,
                "name": names.get(zone_id, ZONE_NAMES[zone_id]),
                "kind": kind,
                "gatewayEdgeIds": [],
                "sourceEdgeIds": [],
                "sinkEdgeIds": [],
            },
        }

    return {
        "schemaVersion": "1.0.0",
        "zoneSetRevisionId": ZONE_SET_ID,
        "networkRevisionId": NETWORK_REVISION_ID,
        "type": "FeatureCollection",
        "features": [
            feature("zone-centro", "INTERNAL", -117.03, 32.53),
            feature("zone-otay", "SURROUNDING", -117.04, 32.5),
        ],
    }


def demand_manifest() -> dict[str, Any]:
    """The contract fixture of a default demand revision, re-keyed to the Zona Río ids."""
    path = (
        REPO_ROOT / "packages/contracts/fixtures/valid/demand-revision-manifest/1.0.0/default.json"
    )
    doc: dict[str, Any] = load_json(path.read_bytes())
    doc.update(
        demandRevisionId=DEMAND_REVISION_ID,
        networkRevisionId=NETWORK_REVISION_ID,
        zoneSetRevisionId=ZONE_SET_ID,
    )
    doc["assumptions"]["zoneSetRevisionId"] = ZONE_SET_ID
    return doc


FAILED_RUN_ID: Final = "run-fixture-failed"


def failed_run(message: str = "SUMO stopped.") -> dict[str, Any]:
    """A SYNTHETIC FAILED run of the bound scenario (newer than the baseline run)."""
    return {
        "schemaVersion": "1.0.0",
        "runId": FAILED_RUN_ID,
        "projectId": PROJECT_ID,
        "scenarioId": SCENARIO_ID,
        "scenarioVersionId": HEAD_VERSION,
        "networkRevisionId": NETWORK_REVISION_ID,
        "demandRevisionId": DEMAND_REVISION_ID,
        "seed": 7,
        "durationSeconds": 600,
        "status": "FAILED",
        "idempotencyKey": "idem-helper-scenario-world",
        "correlationId": "11111111-2222-3333-4444-555555555555",
        "createdBy": USER_SUB,
        "createdAt": "2026-11-02T09:00:00Z",
        "updatedAt": "2026-11-02T09:05:00Z",
        "failure": {"category": "SUMO_ERROR", "code": "INTERNAL_ERROR", "message": message},
    }


RUNNING_RUN_ID: Final = "run-fixture-running"
SECOND_RUN_ID: Final = "run-fixture-second"
BASELINE_RUN_ID: Final = "run-fixture-zona-rio-base"
COMPARISON_ID: Final = "cmp-fixture-zona-rio"
RECOMMENDATION_ID: Final = "rec-fixture-zona-rio"
OTHER_REVISION: Final = "net-fixture-other-revision"


def second_succeeded_run(version_id: str = HEAD_VERSION) -> dict[str, Any]:
    """A SYNTHETIC SUCCEEDED run of the bound scenario next to the baseline run (FAKE)."""
    run = {k: v for k, v in failed_run().items() if k != "failure"}
    run.update(
        runId=SECOND_RUN_ID,
        scenarioVersionId=version_id,
        status="SUCCEEDED",
        idempotencyKey="idem-helper-scenario-world-second",
        createdAt="2026-11-02T11:00:00Z",
        updatedAt="2026-11-02T11:10:00Z",
        resultManifestS3Key=f"projects/{PROJECT_ID}/runs/{SECOND_RUN_ID}/outputs/manifest.json",
        runFingerprint="sha256:" + "1" * 64,
        resultManifestChecksum="sha256:" + "2" * 64,
    )
    return run


def comparison_summary(
    run_ids: tuple[str, str] = (BASELINE_RUN_ID, SECOND_RUN_ID),
) -> dict[str, Any]:
    """A SYNTHETIC ``ComparisonSummary`` for two runs (FAKE)."""
    return {
        "comparisonId": COMPARISON_ID,
        "baselineRunId": run_ids[0],
        "comparisonRunIds": [run_ids[1]],
        "comparisonKind": "STREET_CHANGE",
        "comparable": True,
        "createdAt": "2026-11-02T12:00:00.000Z",
    }


def recommendation_record(
    *, text: str = "Next step to test: shorten the cycle at the signal.", **overrides: Any
) -> dict[str, Any]:
    """A SYNTHETIC stored ``Recommendation`` of the bound scenario version (FAKE)."""
    record: dict[str, Any] = {
        "schemaVersion": "1.0.0",
        "recommendationId": RECOMMENDATION_ID,
        "projectId": PROJECT_ID,
        "sourceAgent": "evaluation",
        "sourceRequestId": "req-fixture-evaluation",
        "scenarioId": SCENARIO_ID,
        "scenarioVersionId": HEAD_VERSION,
        "runIds": [BASELINE_RUN_ID, SECOND_RUN_ID],
        "recommendations": [{"text": text}],
        "createdAt": "2026-11-02T13:00:00.000Z",
        "createdBy": USER_SUB,
    }
    record.update(overrides)
    return record


def running_run() -> dict[str, Any]:
    """A SYNTHETIC RUNNING run of the bound scenario (newer than the baseline run): no results."""
    run = {k: v for k, v in failed_run().items() if k != "failure"}
    run.update(
        runId=RUNNING_RUN_ID,
        status="RUNNING",
        idempotencyKey="idem-helper-scenario-world-live",
        createdAt="2026-11-02T10:00:00Z",
        updatedAt="2026-11-02T10:01:00Z",
    )
    return run


@dataclass
class ScenarioWorld:
    """Mutable knobs for one test; the defaults are the happy path."""

    names: dict[str, str] = field(default_factory=dict)  # scenario name, zone names by zoneId
    tamper: dict[str, dict[str, Any]] = field(default_factory=dict)  # document -> field overrides
    fail: dict[str, int] = field(default_factory=dict)  # document -> HTTP status
    extra_runs: list[dict[str, Any]] = field(default_factory=list)  # FAILED/RUNNING runs
    head_version: str = HEAD_VERSION
    present: bool = True
    # SYNTHETIC whole-run per-edge figures of the baseline run (``EdgeMetricItem`` dicts). When set,
    # the results view lists an ``edgeMetricsKey`` and serves the document; ``None`` lists none.
    edge_metrics: list[dict[str, Any]] | None = None
    # SYNTHETIC delegation data (FAKE): comparisons of the project, evaluation reports by
    # comparison id, and the stored recommendations of the project.
    comparisons: list[dict[str, Any]] = field(default_factory=list)
    reports: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    recommendations: list[dict[str, Any]] = field(default_factory=list)

    def _doc(self, name: str, doc: dict[str, Any]) -> httpx.Response:
        status = self.fail.get(name)
        if status is not None:
            return _json(status, {"code": "FORBIDDEN" if status == 403 else "NOT_FOUND"})
        return _json(200, {**doc, **self.tamper.get(name, {})})

    def _artifact(
        self, api: "FixtureApi", name: str, role: str, path: str, doc: Any
    ) -> httpx.Response:
        status = self.fail.get(name)
        if status is not None:
            return _json(status, {"code": "NOT_FOUND"})
        api._files[path] = canonical_json({**doc, **self.tamper.get(name, {})}).encode()  # noqa: SLF001
        return _json(
            200, {"role": role, "url": api._presigned(path), "expiresAt": "2026-11-01T12:15:00Z"}
        )  # noqa: SLF001

    def scenario(self) -> dict[str, Any]:
        return {
            "schemaVersion": "1.0.0",
            "scenarioId": SCENARIO_ID,
            "projectId": PROJECT_ID,
            "areaId": AREA_ID,
            "networkRevisionId": NETWORK_REVISION_ID,
            "name": self.names.get("scenario", SCENARIO_NAME),
            "headVersionId": self.head_version,
            "createdBy": USER_SUB,
            "createdAt": FIXED_TIME,
        }

    def handle(
        self, api: "FixtureApi", request: httpx.Request, parts: list[str]
    ) -> httpx.Response | None:
        """The response for a ``/projects/{p}/...`` scenario route, ``None`` for any other."""
        project_id = parts[1]
        if not self.present or not api._visible(request, project_id):  # noqa: SLF001
            return None if len(parts) < 3 else _json(404, {"code": "NOT_FOUND"})
        scenario = ["projects", project_id, "scenarios", SCENARIO_ID]
        if parts == ["projects", project_id, "comparisons"]:
            return self._doc("comparisons", {"items": self.comparisons, "nextToken": None})
        if parts == ["projects", project_id, "ai", "recommendations"]:
            return self._doc("recommendations", {"items": self.recommendations, "nextCursor": None})
        if parts == ["projects", project_id, "ai", "evaluation-requests"]:
            wanted = request.url.params.get("comparisonId", "")
            return self._doc("reports", {"items": self.reports.get(wanted, [])})
        if parts == scenario:
            return self._doc("scenario", self.scenario())
        if parts[:4] == scenario and parts[4:5] == ["versions"]:
            return self._version_route(api, request, parts[5:])
        if parts[:3] == ["projects", project_id, "demand-revisions"] and len(parts) in (4, 6):
            return self._demand_route(api, parts)
        if parts[2:3] == ["areas"] and parts[4:5] == ["zone-sets"] and len(parts) in (6, 8):
            return self._zone_route(api, parts)
        return None

    def _version_route(
        self, api: "FixtureApi", request: httpx.Request, rest: list[str]
    ) -> httpx.Response:
        ids = [BASE_VERSION, HEAD_VERSION]
        known = [v for v in ids if v <= self.head_version]
        if not rest:
            items = [_version_doc(v) for v in reversed(known)]
            limit = int(request.url.params.get("limit", "50"))
            return self._doc("versions", {"items": items[:limit], "nextCursor": None})
        if rest[0] not in known:
            return _json(404, {"code": "NOT_FOUND"})
        if len(rest) == 1:
            return self._doc("version", _version_doc(rest[0]))
        if rest[1:] == ["artifacts", "interventions"]:
            base = f"/projects/{PROJECT_ID}/scenarios/{SCENARIO_ID}/versions/{rest[0]}"
            path = f"{base}/interventions.json"
            return self._artifact(api, "patch-set", "interventions", path, patch_set(rest[0]))
        return _json(404, {"code": "NOT_FOUND"})

    def _demand_route(self, api: "FixtureApi", parts: list[str]) -> httpx.Response:
        if parts[3] != DEMAND_REVISION_ID:
            return _json(404, {"code": "NOT_FOUND"})
        if len(parts) == 4:
            view = {
                "demandRevisionId": DEMAND_REVISION_ID,
                "networkRevisionId": NETWORK_REVISION_ID,
                "zoneSetRevisionId": ZONE_SET_ID,
                "synthetic": True,
                "dataLabel": "SYNTHETIC_DEMAND",
                "createdAt": FIXED_TIME,
                "origin": "DEFAULT",
                "assumptionsVersion": "default-demand-1.1.0",
            }
            return self._doc("demand", view)
        if parts[4:] == ["artifacts", "manifest"]:
            path = f"/projects/{PROJECT_ID}/demand/{DEMAND_REVISION_ID}/manifest.json"
            return self._artifact(api, "demand-manifest", "manifest", path, demand_manifest())
        return _json(404, {"code": "NOT_FOUND"})

    def _zone_route(self, api: "FixtureApi", parts: list[str]) -> httpx.Response:
        if parts[3] != AREA_ID or parts[5] != ZONE_SET_ID:
            return _json(404, {"code": "NOT_FOUND"})
        if len(parts) == 6:
            prefix = f"projects/{PROJECT_ID}/areas/{AREA_ID}/zone-sets/{ZONE_SET_ID}"
            pointer = {
                "schemaVersion": "1.0.0",
                "projectId": PROJECT_ID,
                "areaId": AREA_ID,
                "zoneSetRevisionId": ZONE_SET_ID,
                "parentZoneSetRevisionId": None,
                "networkRevisionId": NETWORK_REVISION_ID,
                "manifestS3Key": f"projects/{PROJECT_ID}/areas/{AREA_ID}/zone-sets/"
                f"{ZONE_SET_ID}/manifest.json",
                "manifestChecksum": CHECKSUM,
                "status": "READY",
                "createdBy": USER_SUB,
                "createdAt": FIXED_TIME,
            }
            manifest = {
                "schemaVersion": "1.0.0",
                "zoneSetRevisionId": ZONE_SET_ID,
                "parentZoneSetRevisionId": None,
                "networkRevisionId": NETWORK_REVISION_ID,
                "areaId": AREA_ID,
                "zoneCount": 2,
                "gatewayToleranceMeters": 20,
                "artifacts": [
                    {
                        "role": "zonesGeojson",
                        "s3Key": f"{prefix}/zones.geojson",
                        "checksum": CHECKSUM,
                        "bytes": 4096,
                    },
                    {
                        "role": "zonesTaz",
                        "s3Key": f"{prefix}/zones.taz.xml",
                        "checksum": CHECKSUM,
                        "bytes": 2048,
                    },
                ],
                "createdBy": USER_SUB,
                "createdAt": "2026-11-01T09:00:00.000Z",
            }
            status = self.fail.get("zone-set")
            if status is not None:
                return _json(status, {"code": "FORBIDDEN"})
            tampered = self.tamper.get("zone-set", {})
            return _json(
                200,
                {"pointer": {**pointer, **tampered}, "manifest": manifest},
            )
        if parts[6:] == ["artifacts", "zonesGeojson"]:
            path = f"/projects/{PROJECT_ID}/areas/{AREA_ID}/zone-sets/{ZONE_SET_ID}/zones.geojson"
            return self._artifact(api, "zones", "zonesGeojson", path, _zones(self.names))
        return _json(404, {"code": "NOT_FOUND"})
