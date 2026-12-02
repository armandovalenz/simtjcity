"""The Fixture_Api: an ``httpx.MockTransport`` that stands in for the SimTJ read APIs (task 11.1).

LABEL: FIXTURE. It serves committed Zona Río comparison fixtures
(``services/agents/evaluation/evals/fixtures/``), not a deployed API and not a SUMO execution.
It enforces the Permission_Matrix with a mutable membership table per bearer token, returns 404
for a non-member and for a ``deleting`` project, and records every request with its headers.
"""

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final
from urllib.parse import urlsplit

import httpx

from simtj_evaluation_agent.contracts import (
    ContractIssues,
    authorize,
    load_json,
    to_error_envelope,
    to_wire,
)

EVALS_DIR: Final = Path(__file__).resolve().parents[3] / "evals"
FIXTURE_DIR: Final = EVALS_DIR / "fixtures"
_UUID: Final = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_PLACEHOLDER_CORRELATION: Final = "00000000-0000-0000-0000-00000000f1f0"


@dataclass(frozen=True)
class RecordedRequest:
    method: str
    url: str
    host: str
    path: str
    headers: dict[str, str]


@dataclass
class TokenGrant:
    role: str
    project_ids: set[str]


def load_case(name: str) -> dict[str, Any]:
    return load_json((FIXTURE_DIR / f"{name}.json").read_bytes())


@dataclass
class FixtureApi:
    """``client()`` returns an ``httpx.Client`` whose transport is this fixture."""

    case: dict[str, Any]
    region: str
    base_url: str = "https://api.fixture.test"
    requests: list[RecordedRequest] = field(default_factory=list)
    tokens: dict[str, TokenGrant] = field(default_factory=dict)
    deleting: set[str] = field(default_factory=set)
    fail_paths: dict[str, int] = field(default_factory=dict)

    @property
    def s3_host(self) -> str:
        return f"fake-artifact-bucket.s3.{self.region}.amazonaws.com"

    def grant(self, token: str, role: str, *project_ids: str) -> None:
        self.tokens[token] = TokenGrant(role, set(project_ids))

    def revoke(self, token: str, project_id: str | None = None) -> None:
        if project_id is None:
            self.tokens.pop(token, None)
        elif token in self.tokens:
            self.tokens[token].project_ids.discard(project_id)

    def client(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self._handle))

    def api_requests(self) -> list[RecordedRequest]:
        return [r for r in self.requests if r.host != self.s3_host]

    # -- internals ------------------------------------------------------------------------
    def _error(self, code: str, status: int, request: httpx.Request) -> httpx.Response:
        correlation = request.headers.get("x-correlation-id", "")
        envelope = to_error_envelope(
            ContractIssues(code=code, field_errors=()),
            correlation if _UUID.fullmatch(correlation) else _PLACEHOLDER_CORRELATION,
        )
        return httpx.Response(status, json=to_wire(envelope))

    def _allowed(self, request: httpx.Request, project_id: str, permission: str) -> int | None:
        """``None`` when allowed, else the HTTP status to answer with."""
        header = request.headers.get("authorization", "")
        grant = self.tokens.get(header[7:]) if header.startswith("Bearer ") else None
        if grant is None:
            return 401
        if project_id in self.deleting:
            return 404
        result = authorize(
            role=grant.role,
            permission=permission,
            is_project_member=project_id in grant.project_ids,
            is_run_creator=False,
        )
        if result["allowed"]:
            return None
        return 404 if result["reason"] == "NOT_A_MEMBER" else 403

    def _handle(self, request: httpx.Request) -> httpx.Response:
        parts = urlsplit(str(request.url))
        self.requests.append(
            RecordedRequest(
                request.method,
                str(request.url),
                parts.hostname or "",
                parts.path,
                {k.lower(): v for k, v in request.headers.items()},
            )
        )
        if parts.hostname == self.s3_host:
            return self._serve_metrics(parts.path)
        forced = self.fail_paths.get(parts.path)
        if forced:
            return self._error(
                "INTERNAL_ERROR" if forced == 500 else "SERVICE_UNAVAILABLE", forced, request
            )
        comparison = self.case["comparison"]
        project_id = comparison["projectId"]
        segments = [s for s in parts.path.split("/") if s]
        if segments[:1] == ["comparisons"] and len(segments) == 2:
            if segments[1] != comparison["comparisonId"]:
                return self._error("NOT_FOUND", 404, request)
            return self._answer(request, project_id, "comparison.view", comparison)
        if segments[:1] == ["runs"] and len(segments) in (2, 3):
            run = self.case["runs"].get(segments[1])
            if run is None:
                return self._error("NOT_FOUND", 404, request)
            if len(segments) == 2:
                return self._answer(request, project_id, "run.replay", run["run"])
            return self._results(request, project_id, run)
        if segments[:1] == ["projects"] and segments[-2:] == ["artifacts", "interventions"]:
            patch_set = self.case["patchSets"].get(segments[5]) if len(segments) == 8 else None
            if patch_set is None or segments[1] != project_id:
                return self._error("NOT_FOUND", 404, request)
            return self._answer(
                request, project_id, "project.view", self._presign_patch_set(segments[5])
            )
        if segments[:1] == ["projects"] and segments[2:3] == ["scenarios"] and len(segments) == 4:
            scenario = self._scenario(segments[3])
            if scenario is None or segments[1] != project_id:
                return self._error("NOT_FOUND", 404, request)
            return self._answer(request, project_id, "project.view", scenario)
        if segments[:1] == ["projects"] and segments[2:3] == ["areas"] and len(segments) == 8:
            revision = self._synthetic_roads()["networkRevisionId"]
            if segments[1] != project_id or segments[4:6] != ["revisions", revision]:
                return self._error("NOT_FOUND", 404, request)
            if segments[6:] != ["artifacts", "roads"]:
                return self._error("NOT_FOUND", 404, request)
            return self._answer(request, project_id, "project.view", self._presign_roads(revision))
        return self._error("NOT_FOUND", 404, request)

    def _synthetic_roads(self) -> dict[str, Any]:
        """The SYNTHETIC ``roads.geojson`` of the case (FAKE): see ``testing/roads_fixture.py``."""
        from simtj_evaluation_agent.testing.roads_fixture import synthetic_roads

        base = self.case["comparison"]["provenance"][0]["networkRevisionId"]
        return self.case.get("roads") or synthetic_roads(base)

    def _scenario(self, scenario_id: str) -> dict[str, Any] | None:
        """A SYNTHETIC ``Scenario`` for a scenario of the comparison's provenance (FAKE)."""
        provenance = self.case["comparison"]["provenance"]
        found = next((e for e in provenance if e["scenarioId"] == scenario_id), None)
        if found is None:
            return None
        return {
            "schemaVersion": "1.0.0",
            "scenarioId": scenario_id,
            "projectId": self.case["comparison"]["projectId"],
            "areaId": "area-zonario01",
            "networkRevisionId": found["networkRevisionId"],
            "name": "Synthetic scenario",
            "headVersionId": "v000002",
            "createdBy": "11111111-2222-3333-4444-555555555555",
            "createdAt": "2026-10-30T20:00:00.000Z",
        }

    def _presign_roads(self, revision: str) -> dict[str, Any]:
        return {
            "role": "roads",
            "url": f"https://{self.s3_host}/roads/{revision}.json?X-Amz-Signature=FAKE",
            "expiresAt": "2026-10-31T12:15:00Z",
        }

    def _answer(
        self, request: httpx.Request, project_id: str, permission: str, body: Any
    ) -> httpx.Response:
        denied = self._allowed(request, project_id, permission)
        if denied is not None:
            code = {401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND"}[denied]
            return self._error(code, denied, request)
        return httpx.Response(200, json=body)

    def _results(
        self, request: httpx.Request, project_id: str, run: dict[str, Any]
    ) -> httpx.Response:
        denied = self._allowed(request, project_id, "run.replay")
        if denied is not None:
            code = {401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND"}[denied]
            return self._error(code, denied, request)
        status = run["resultsStatus"]
        if status == 409:
            return self._error("VALIDATION_ERROR", 409, request)
        if status != 200:
            return self._error("NOT_FOUND", 404, request)
        manifest = run["manifest"]
        url = f"https://{self.s3_host}/{manifest['metricsKey']}?X-Amz-Signature=FAKE"
        return httpx.Response(
            200,
            json={
                "run": run["run"],
                "manifest": manifest,
                "urls": [
                    {
                        "s3Key": manifest["metricsKey"],
                        "url": url,
                        "expiresAt": "2026-10-31T12:15:00Z",
                    }
                ],
            },
        )

    def _presign_patch_set(self, scenario_version_id: str) -> dict[str, Any]:
        return {
            "role": "interventions",
            "url": f"https://{self.s3_host}/patch-sets/{scenario_version_id}.json?X-Amz-Signature=FAKE",
            "expiresAt": "2026-10-31T12:15:00Z",
        }

    def _serve_metrics(self, path: str) -> httpx.Response:
        key = path.lstrip("/")
        for run in self.case["runs"].values():
            manifest = run.get("manifest")
            if manifest and manifest["metricsKey"] == key:
                return httpx.Response(200, content=run["metrics"].encode("utf-8"))
        roads = re.fullmatch(r"roads/(.+)\.json", key)
        if roads and roads.group(1) == self._synthetic_roads()["networkRevisionId"]:
            import json

            return httpx.Response(200, content=json.dumps(self._synthetic_roads()).encode())
        match = re.fullmatch(r"patch-sets/(.+)\.json", key)
        if match and match.group(1) in self.case["patchSets"]:
            import json

            return httpx.Response(
                200, content=json.dumps(self.case["patchSets"][match.group(1)]).encode()
            )
        return httpx.Response(404)
