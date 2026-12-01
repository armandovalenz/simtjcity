"""Fixture_Api: an in-process FAKE of the SimTJ read APIs (test support, not exported).

An ``httpx.MockTransport`` that serves the routes the Planning_Tools read (PA-5) from the
committed Zona Río fixture (``fixtures/zona-rio/``, read-only, ``geo-agent``) and a synthetic
Verified_Run labeled FIXTURE (``services/agents/planning/evals/fixtures/``). It is not a
deployment and makes no network call.

It enforces ``project.view`` through the Permission_Matrix and a mutable membership table keyed
by bearer token, answers 404 for a non-member or a ``deleting`` project like the real routes,
and records every request with its headers.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final

import httpx
from simtj_contracts import authorize, load_json
from simtj_contracts.canonical_json import canonical_json

from simtj_planning_agent.testing.fakes import (
    AREA_ID,
    DEMAND_REVISION_ID,
    NETWORK_REVISION_ID,
    PROJECT_ID,
    SCENARIO_ID,
)
from simtj_planning_agent.testing.scenario_world import ScenarioWorld

REPO_ROOT: Final = Path(__file__).resolve().parents[6]
ZONA_RIO: Final = REPO_ROOT / "fixtures/zona-rio"
BASELINE_RUN: Final = (
    REPO_ROOT / "services/agents/planning/evals/fixtures/zona-rio-baseline-run.json"
)
API_BASE: Final = "https://api.fixture.invalid/v1"
REGION: Final = "test-region-1"  # inert: no request ever leaves the MockTransport
BUCKET_HOST: Final = f"fixture-bucket.s3.{REGION}.amazonaws.com"
EXPIRES: Final = "2026-11-01T12:15:00Z"


def _json(status: int, doc: Any) -> httpx.Response:
    return httpx.Response(status, content=canonical_json(doc).encode("utf-8"))


@dataclass
class Caller:
    sub: str
    role: str


@dataclass
class FixtureApi:
    """Mutable world: callers by token, project members, deleting flags, run-result status."""

    callers: dict[str, Caller] = field(default_factory=dict)
    members: set[tuple[str, str]] = field(default_factory=set)  # (projectId, sub)
    deleting: set[str] = field(default_factory=set)
    results_status: int = 200  # 409 makes /results answer "not verified"
    with_baseline_run: bool = True
    world: ScenarioWorld = field(default_factory=ScenarioWorld)
    requests: list[httpx.Request] = field(default_factory=list)
    _files: dict[str, bytes] = field(default_factory=dict)

    def __post_init__(self) -> None:
        roads = (ZONA_RIO / "reference/roads.geojson").read_bytes()
        index = (ZONA_RIO / "reference/network-id-index.json").read_bytes()
        baseline = load_json(BASELINE_RUN.read_bytes())
        self._baseline = baseline
        prefix = f"projects/{PROJECT_ID}/areas/{AREA_ID}/revisions/{NETWORK_REVISION_ID}"
        self._files = {
            f"/{prefix}/roads.geojson": roads,
            f"/{prefix}/network-id-index.json": index,
            "/" + baseline["manifest"]["metricsKey"]: canonical_json(baseline["metrics"]).encode(),
        }
        self._artifact_paths = {
            "roads": f"/{prefix}/roads.geojson",
            "networkIdIndex": f"/{prefix}/network-id-index.json",
        }

    # -------------------------------------------------------------------- set-up helpers
    def add_caller(self, token: str, sub: str, role: str, *, member: bool = True) -> None:
        self.callers[token] = Caller(sub, role)
        if member:
            self.members.add((PROJECT_ID, sub))

    def remove_member(self, sub: str, project_id: str = PROJECT_ID) -> None:
        self.members.discard((project_id, sub))

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self._handle)

    # -------------------------------------------------------------------- routing
    def _presigned(self, path: str) -> str:
        return f"https://{BUCKET_HOST}{path}?X-Amz-Expires=900&X-Amz-Signature=FIXTURE"

    def _visible(self, request: httpx.Request, project_id: str) -> bool:
        header = request.headers.get("authorization", "")
        caller = self.callers.get(header[7:]) if header.startswith("Bearer ") else None
        if caller is None or project_id != PROJECT_ID or project_id in self.deleting:
            return False
        result = authorize(
            role=caller.role,
            permission="project.view",
            is_project_member=(project_id, caller.sub) in self.members,
            is_run_creator=False,
        )
        return bool(result["allowed"])

    def _handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        url = request.url
        if request.method != "GET":
            return _json(405, {"code": "VALIDATION_ERROR"})
        if url.host == BUCKET_HOST:
            body = self._files.get(url.path)
            return httpx.Response(200, content=body) if body else httpx.Response(404)
        if not str(url).startswith(API_BASE):
            return httpx.Response(404)
        if not request.headers.get("authorization", "").startswith("Bearer "):
            return _json(401, {"code": "UNAUTHENTICATED"})
        parts = url.path.removeprefix("/v1").strip("/").split("/")
        return self._route(request, parts)

    def _route(self, request: httpx.Request, parts: list[str]) -> httpx.Response:
        not_found = _json(404, {"code": "NOT_FOUND"})
        if len(parts) == 2 and parts[0] == "projects":  # GET /projects/{projectId} (AI Helper)
            if not self._visible(request, parts[1]):
                return not_found
            return _json(200, {"projectId": parts[1]})
        if len(parts) >= 3 and parts[0] == "projects":
            routed = self.world.handle(self, request, parts)  # scenario, demand, zone set
            if routed is not None:
                return routed
        if len(parts) >= 4 and parts[0] == "projects" and parts[2] == "areas":
            project_id, area_id = parts[1], parts[3]
            if not self._visible(request, project_id) or area_id != AREA_ID:
                return not_found
            if len(parts) == 4:
                return _json(200, self._study_area())
            if len(parts) == 8 and parts[4:6] == ["revisions", NETWORK_REVISION_ID]:
                role = parts[7]
                if parts[6] == "artifacts" and role in self._artifact_paths:
                    url = self._presigned(self._artifact_paths[role])
                    return _json(200, {"role": role, "url": url, "expiresAt": EXPIRES})
            return not_found
        if parts[:1] == ["scenarios"] and len(parts) == 3 and parts[2] == "runs":
            if parts[1] != SCENARIO_ID or not self._visible(request, PROJECT_ID):
                return not_found
            if "runs" in self.world.fail:
                return _json(self.world.fail["runs"], {"code": "FORBIDDEN"})
            items = [self._baseline["run"]] if self.with_baseline_run else []
            items += self.world.extra_runs
            items = [{**i, **self.world.tamper.get("run", {})} for i in items]
            return _json(200, {"items": items, "nextCursor": None})
        if parts[:1] == ["runs"] and len(parts) == 3 and parts[2] == "results":
            run = self._baseline["run"]
            if parts[1] != run["runId"] or not self._visible(request, PROJECT_ID):
                return not_found
            if self.results_status != 200:
                return _json(self.results_status, {"code": "VALIDATION_ERROR"})
            manifest = self._baseline["manifest"]
            key = manifest["metricsKey"]
            urls = [{"s3Key": key, "url": self._presigned("/" + key), "expiresAt": EXPIRES}]
            if self.world.edge_metrics is not None:  # SYNTHETIC per-edge document (FAKE)
                edge_key = manifest["metricsKey"].replace("metrics.json", "edge-metrics.json")
                self._files["/" + edge_key] = canonical_json(
                    {
                        "schemaVersion": "1.0.0",
                        "networkRevisionId": NETWORK_REVISION_ID,
                        "items": self.world.edge_metrics,
                    }
                ).encode()
                checksum = {"s3Key": edge_key, "checksum": "sha256:" + "6" * 64}
                manifest = {
                    **manifest,
                    "edgeMetricsKey": edge_key,
                    "artifactChecksums": [*manifest["artifactChecksums"], checksum],
                }
                urls.append(
                    {
                        "s3Key": edge_key,
                        "url": self._presigned("/" + edge_key),
                        "expiresAt": EXPIRES,
                    }
                )
            return _json(200, {"run": run, "manifest": manifest, "urls": urls})
        return not_found

    def _study_area(self) -> dict[str, Any]:
        boundary = load_json((ZONA_RIO / "boundary.geojson").read_bytes())
        geometry = boundary.get("geometry", boundary) if isinstance(boundary, Mapping) else {}
        if geometry.get("type") == "FeatureCollection":
            geometry = geometry["features"][0]["geometry"]
        ring = geometry["coordinates"][0]
        lons = [p[0] for p in ring]
        lats = [p[1] for p in ring]
        return {
            "schemaVersion": "1.0.0",
            "areaId": AREA_ID,
            "projectId": PROJECT_ID,
            "name": "Zona Rio fixture",
            "boundary": {"type": "Polygon", "coordinates": geometry["coordinates"]},
            "bboxWgs84": [min(lons), min(lats), max(lons), max(lats)],
            "networkRevisionId": NETWORK_REVISION_ID,
            "boundaryS3Key": f"projects/{PROJECT_ID}/areas/{AREA_ID}/boundary.geojson",
            "status": "READY",
        }

    @property
    def demand_revision_id(self) -> str:
        return DEMAND_REVISION_ID
