"""Read-only scenario tools of the AI Helper (DC-51): what is configured, and what was run.

Six tools, all through ``SimtjReadClient`` as the caller, so every read passes the same
authorizer and project-membership check as a direct user call:

``get_scenario``          ``GET /projects/{p}/scenarios/{s}``
``get_scenario_version``  ``GET /projects/{p}/scenarios/{s}/versions/{v}`` (or the list) and the
                          ``interventions`` artifact (the patch set)
``get_demand_revision``   ``GET /projects/{p}/demand-revisions/{d}`` and its ``manifest`` artifact
``get_zone_set``          ``GET /projects/{p}/areas/{a}/zone-sets/{z}`` and ``zonesGeojson``
``list_runs``             ``GET /scenarios/{s}/runs``
``get_run_results``       ``GET /runs/{r}/results`` and the metrics file of its result manifest

Scope is fixed by the validated request, never by the model. The project, study area and
scenario come from the request. The version is the request's, or one the model names inside the
bound scenario. The demand revision and zone set are not arguments at all: they are read from the
version and the demand revision. A run id is accepted only when it is in the run list of the bound
scenario. Every document is also checked for the bound project, scenario and study area, so a
read that answers for anything else is a ``NOT_FOUND``.

Every fact a tool returns is cited by this code (``CitationLedger``); the model never writes a
citation. Names are untrusted text and are neutralized by the caller before the model sees them.
Demand is always marked ``synthetic`` and run numbers ``simulated`` (product rules 1 and 2).
"""

from collections import Counter
from collections.abc import Callable, Mapping
from typing import Any, Final

from simtj_contracts import D02_METRICS, parse_contract

from simtj_planning_agent.helper.citations import VERSION_ID, CitationLedger
from simtj_planning_agent.helper.tool_errors import (
    INVALID,
    NOT_FOUND,
    UNAVAILABLE,
    DataMissing,
    ToolError,
    ok_or_raise,
)
from simtj_planning_agent.tools.simtj_client import SimtjReadClient

MAX_OPERATIONS_LISTED: Final = 30
MAX_VERSIONS_LISTED: Final = 10
MAX_RUNS_LISTED: Final = 8
MAX_ZONES_LISTED: Final = 30

SCENARIO_TOOL_NAMES: Final = (
    "get_scenario",
    "get_scenario_version",
    "get_demand_revision",
    "get_zone_set",
    "list_runs",
    "get_run_results",
)

# Read only when the turn's context says ``Delegation: AVAILABLE`` (spin-agent-delegation 3.2a).
STAGE_TOOL_NAMES: Final = ("get_scenario_stage",)
SCENARIO_STAGES: Final = (
    "NO_RUN",
    "RUN_IN_PROGRESS",
    "ONE_COMPLETED_RUN",
    "COMPARABLE_RUNS",
    "REPORT_EXISTS",
    "UNKNOWN",
)
MAX_STAGE_COMPARISONS: Final = 5
_TERMINAL_RUN_STATUSES: Final = frozenset({"SUCCEEDED", "FAILED", "CANCELLED"})

_RUN_ID_PROPERTY: Final = {"type": "string", "maxLength": 64}

SCENARIO_TOOL_DESCRIPTIONS: Final[dict[str, tuple[str, dict[str, Any]]]] = {
    "get_scenario": (
        "The scenario open in the editor: name, head scenario version and how many versions it "
        "has. Takes no arguments.",
        {},
    ),
    "get_scenario_version": (
        "One scenario version of the open scenario: network revision, demand revision and a "
        "summary of its patch set (operation counts by type and the first operations with their "
        "target road segment, intersection or transit route and key values). Without arguments "
        "it reads the version open in the editor; when none is open it lists the latest "
        "versions. Pass versionId (like v000002) to read another version of the same scenario.",
        {"versionId": {"type": "string", "maxLength": 7}},
    ),
    "get_demand_revision": (
        "The synthetic demand revision of the scenario version: time window, slices, trips per "
        "vehicle class and the zone set it uses. Takes no arguments. The demand is always "
        "synthetic.",
        {},
    ),
    "get_zone_set": (
        "The zone set of that demand revision: how many zones, their names and ids, and how many "
        "are inside the study area or surrounding it. Takes no arguments.",
        {},
    ),
    "list_runs": (
        "The latest simulation runs of the open scenario: status, scenario version, duration, "
        "seed and timestamps. When a run is open in the replay it is marked current, with "
        "whether its results are final. Takes no arguments.",
        {},
    ),
    "get_run_results": (
        "The simulated whole-run metrics of one SUCCEEDED run, from its result manifest (not "
        "values at a moment of the replay). Pass runId from list_runs, or none for the run open "
        "in the replay, or the newest succeeded run when none is open. Never use it to compare "
        "runs.",
        {"runId": _RUN_ID_PROPERTY},
    ),
}


STAGE_TOOL_DESCRIPTIONS: Final[dict[str, tuple[str, dict[str, Any]]]] = {
    "get_scenario_stage": (
        "Where the open scenario version is in its workflow, from its runs: NO_RUN (no completed "
        "run on this version), RUN_IN_PROGRESS (a run is queued or running), ONE_COMPLETED_RUN, "
        "COMPARABLE_RUNS (two or more completed runs on the same network revision, listed in "
        "comparableRunIds, with comparisonIds that already exist for them), REPORT_EXISTS "
        "(an evaluation report already exists for those runs) or UNKNOWN. Computed on each call, "
        "never stored. Takes no arguments. Call it before you delegate.",
        {},
    ),
}


def _dig(doc: Mapping[str, Any], *path: str) -> Any:
    value: Any = doc
    for key in path:
        if not isinstance(value, Mapping) or key not in value:
            return None
        value = value[key]
    return value


def _checked(contract: str, body: Any) -> dict[str, Any]:
    """``body`` as a dict once it parses as ``contract``; otherwise an unavailable-service error."""
    if not isinstance(body, dict) or not parse_contract(contract, body).ok:
        raise ToolError(dict(UNAVAILABLE))
    return body


class ScenarioReads:
    """The bodies of the six scenario tools for one request."""

    def __init__(
        self,
        *,
        project_id: str,
        area_id: str | None,
        scenario_id: str | None,
        scenario_version_id: str | None,
        client: SimtjReadClient,
        citations: CitationLedger,
        run_id: str | None = None,
    ) -> None:
        self._project = project_id
        self._area = area_id
        self._scenario_id = scenario_id
        self._bound_version = scenario_version_id
        self._bound_run = run_id
        self._client = client
        self._citations = citations
        self._memo: dict[str, Any] = {}
        # Ids a tool returned this turn: a delegation may only name these (never a model's own).
        self.seen_run_ids: set[str] = set()
        self.seen_comparison_ids: set[str] = set()

    def stage_bodies(self) -> dict[str, Callable[[Mapping[str, Any]], dict[str, Any]]]:
        return {"get_scenario_stage": self.get_scenario_stage}

    def bodies(self) -> dict[str, Callable[[Mapping[str, Any]], dict[str, Any]]]:
        return {
            "get_scenario": self.get_scenario,
            "get_scenario_version": self.get_scenario_version,
            "get_demand_revision": self.get_demand_revision,
            "get_zone_set": self.get_zone_set,
            "list_runs": self.list_runs,
            "get_run_results": self.get_run_results,
        }

    # ------------------------------------------------------------------ reads (memoized)
    def _once(self, key: str, read: Callable[[], Any]) -> Any:
        """Memoize a read and its failure, so one turn never asks the API twice."""
        if key not in self._memo:
            try:
                self._memo[key] = ("ok", read())
            except (ToolError, DataMissing) as error:
                self._memo[key] = ("error", error)
        kind, value = self._memo[key]
        if kind == "error":
            raise value
        return value

    def _need_scenario_id(self) -> str:
        if self._scenario_id is None:
            raise DataMissing("NO_SCENARIO")
        return self._scenario_id

    def _scenario(self) -> dict[str, Any]:
        scenario_id = self._need_scenario_id()

        def read() -> dict[str, Any]:
            path = f"/projects/{self._project}/scenarios/{scenario_id}"
            doc = _checked("Scenario", ok_or_raise(self._client.get_json(path)))
            in_scope = doc["scenarioId"] == scenario_id and doc["projectId"] == self._project
            if not in_scope or (self._area is not None and doc["areaId"] != self._area):
                raise ToolError(dict(NOT_FOUND))
            return doc

        result: dict[str, Any] = self._once("scenario", read)
        return result

    def _version(self, version_id: str) -> dict[str, Any]:
        scenario = self._scenario()

        def read() -> dict[str, Any]:
            path = (
                f"/projects/{self._project}/scenarios/{scenario['scenarioId']}"
                f"/versions/{version_id}"
            )
            doc = _checked("ScenarioVersion", ok_or_raise(self._client.get_json(path)))
            in_scope = (
                doc["versionId"] == version_id
                and doc["scenarioId"] == scenario["scenarioId"]
                and doc["projectId"] == self._project
            )
            if not in_scope:
                raise ToolError(dict(NOT_FOUND))
            return doc

        result: dict[str, Any] = self._once(f"version:{version_id}", read)
        return result

    def _current_version(self) -> dict[str, Any]:
        """The version open in the editor, or the scenario head when none is open."""
        scenario = self._scenario()
        return self._version(self._bound_version or scenario["headVersionId"])

    def _demand(self) -> dict[str, Any]:
        version = self._current_version()
        demand_id = version["demandRevisionId"]

        def read() -> dict[str, Any]:
            path = f"/projects/{self._project}/demand-revisions/{demand_id}"
            doc = _checked("DemandPointerView", ok_or_raise(self._client.get_json(path)))
            if doc["demandRevisionId"] != demand_id:
                raise ToolError(dict(NOT_FOUND))
            return doc

        result: dict[str, Any] = self._once("demand", read)
        return result

    def _artifact(self, path: str, contract: str) -> dict[str, Any] | None:
        """A JSON artifact through its presigned URL, or ``None`` when it cannot be read."""
        try:
            presigned = ok_or_raise(self._client.get_json(path))
            if not parse_contract("PresignedArtifact", presigned).ok:
                return None
            document = ok_or_raise(self._client.get_presigned(presigned["url"]))
        except ToolError:
            return None
        if not isinstance(document, dict) or not parse_contract(contract, document).ok:
            return None
        return document

    def _runs(self) -> list[dict[str, Any]]:
        scenario_id = self._need_scenario_id()

        def read() -> list[dict[str, Any]]:
            body = ok_or_raise(self._client.get_json(f"/scenarios/{scenario_id}/runs"))
            page = _checked("RunPage", body)
            runs: list[dict[str, Any]] = []
            for raw in page["items"]:
                run = raw if isinstance(raw, dict) and parse_contract("Run", raw).ok else None
                # The run list is not project-scoped in its path: keep only this project's
                # runs of the bound scenario, whatever the API sent.
                if (
                    run is not None
                    and run["projectId"] == self._project
                    and run["scenarioId"] == scenario_id
                ):
                    runs.append(run)
            runs.sort(key=lambda r: (r["createdAt"], r["runId"]), reverse=True)
            return runs

        result: list[dict[str, Any]] = self._once("runs", read)
        return result

    def bound_area_id(self) -> str | None:
        """The study area of the request, else the bound scenario's, else ``None``.

        A page that knows the run's scenario but not its study area (the replay, the comparison)
        sends no ``areaId``; the Scenario document carries it. The scenario read is the memoized,
        scope-checked ``_scenario`` (as the caller), so its ``ToolError`` propagates.
        """
        if self._area is not None:
            return self._area
        if self._scenario_id is None:
            return None
        area: str = self._scenario()["areaId"]
        return area

    # ------------------------------------------------------------------ tool bodies
    def demand_revision_id(self) -> str:
        """The demand revision of the open scenario version (for the synthetic assumption)."""
        revision: str = self._current_version()["demandRevisionId"]
        return revision

    def get_scenario(self, _args: Mapping[str, Any]) -> dict[str, Any]:
        scenario = self._scenario()
        revision = scenario["networkRevisionId"]
        if not self._citations.cite_scenario(scenario["scenarioId"], revision):
            raise DataMissing("NOT_CITABLE")
        head = scenario["headVersionId"]
        # Versions are numbered 1, 2, 3 ... without gaps (monotonic), so the head number is the
        # version count. The scenario record carries no status and no baseline flag.
        return {
            "scenarioId": scenario["scenarioId"],
            "name": scenario["name"],
            "networkRevisionId": revision,
            "areaId": scenario["areaId"],
            "headVersionId": head,
            "versionCount": int(head[1:]),
            "createdAt": scenario["createdAt"],
            "versionOpenInEditor": self._bound_version,
        }

    def get_scenario_version(self, args: Mapping[str, Any]) -> dict[str, Any]:
        asked = args.get("versionId")
        if asked is not None and (not isinstance(asked, str) or not VERSION_ID.fullmatch(asked)):
            raise ToolError(dict(INVALID))
        target = asked or self._bound_version
        if target is None:
            return self._list_versions()
        version = self._version(target)
        scenario_id, revision = version["scenarioId"], version["networkRevisionId"]
        if not self._citations.cite_scenario_version(scenario_id, version["versionId"], revision):
            raise DataMissing("NOT_CITABLE")
        out: dict[str, Any] = {
            "scenarioId": scenario_id,
            "versionId": version["versionId"],
            "parentVersionId": version["parentVersionId"],
            "networkRevisionId": revision,
            "demandRevisionId": version["demandRevisionId"],
            "demandIsSynthetic": True,
            "status": version["status"],
            "createdAt": version["createdAt"],
            "operationCount": version["operationCount"],
        }
        out.update(self._patch_set_summary(version))
        return out

    def _list_versions(self) -> dict[str, Any]:
        scenario = self._scenario()
        path = f"/projects/{self._project}/scenarios/{scenario['scenarioId']}/versions?limit="
        page = ok_or_raise(self._client.get_json(path + str(MAX_VERSIONS_LISTED)))
        if not isinstance(page, dict) or not isinstance(page.get("items"), list):
            raise ToolError(dict(UNAVAILABLE))
        items: list[dict[str, Any]] = []
        for raw in page["items"]:
            ok = isinstance(raw, dict) and parse_contract("ScenarioVersion", raw).ok
            if ok and raw["scenarioId"] == scenario["scenarioId"]:
                if raw["projectId"] == self._project:
                    items.append(raw)
        items.sort(key=lambda v: v["versionId"], reverse=True)
        listed: list[dict[str, Any]] = []
        for v in items[:MAX_VERSIONS_LISTED]:
            cited = self._citations.cite_scenario_version(
                v["scenarioId"], v["versionId"], v["networkRevisionId"]
            )
            if cited:
                listed.append(
                    {
                        "versionId": v["versionId"],
                        "parentVersionId": v["parentVersionId"],
                        "demandRevisionId": v["demandRevisionId"],
                        "operationCount": v["operationCount"],
                        "createdAt": v["createdAt"],
                    }
                )
        return {
            "scenarioId": scenario["scenarioId"],
            "versionOpenInEditor": None,
            "versions": listed,
            "headVersionId": scenario["headVersionId"],
            "listedOnlyLatest": page.get("nextCursor") is not None or len(items) > len(listed),
        }

    def _patch_set_summary(self, version: Mapping[str, Any]) -> dict[str, Any]:
        path = (
            f"/projects/{self._project}/scenarios/{version['scenarioId']}"
            f"/versions/{version['versionId']}/artifacts/interventions"
        )
        patch_set = self._artifact(path, "PatchSet")
        if patch_set is None or patch_set["baseNetworkRevisionId"] != version["networkRevisionId"]:
            return {"patchSetAvailable": False}
        self._citations.cite_scenario_version(
            version["scenarioId"], version["versionId"], version["networkRevisionId"], "PATCH_SET"
        )
        operations = patch_set["operations"]
        by_type = Counter(op["type"] for op in operations)
        listed = [_operation_facts(op) for op in operations[:MAX_OPERATIONS_LISTED]]
        return {
            "patchSetAvailable": True,
            "operationCountsByType": dict(sorted(by_type.items())),
            "operations": listed,
            "operationsListed": len(listed),
            "operationsOmitted": len(operations) - len(listed),
        }

    def get_demand_revision(self, _args: Mapping[str, Any]) -> dict[str, Any]:
        demand = self._demand()
        revision = demand["networkRevisionId"]
        if not self._citations.cite_demand_revision(demand["demandRevisionId"], revision):
            raise DataMissing("NOT_CITABLE")
        out: dict[str, Any] = {
            "demandRevisionId": demand["demandRevisionId"],
            "synthetic": True,  # always: demand is never observed traffic (product rule 1)
            "dataLabel": demand["dataLabel"],
            "networkRevisionId": revision,
            "zoneSetRevisionId": demand["zoneSetRevisionId"],
            "createdAt": demand["createdAt"],
        }
        for key in ("origin", "assumptionsVersion"):
            if key in demand:
                out[key] = demand[key]
        path = (
            f"/projects/{self._project}/demand-revisions/{demand['demandRevisionId']}"
            "/artifacts/manifest"
        )
        manifest = self._artifact(path, "DemandRevisionManifest")
        if manifest is None or manifest["demandRevisionId"] != demand["demandRevisionId"]:
            out["detailsAvailable"] = False
            return out
        out["detailsAvailable"] = True
        out.update(_demand_details(manifest))
        return out

    def get_zone_set(self, _args: Mapping[str, Any]) -> dict[str, Any]:
        demand = self._demand()
        zone_set_id = demand["zoneSetRevisionId"]
        area_id = self._area or self._scenario()["areaId"]
        base = f"/projects/{self._project}/areas/{area_id}/zone-sets/{zone_set_id}"

        def read() -> dict[str, Any]:
            doc = _checked("ZoneSetWithManifest", ok_or_raise(self._client.get_json(base)))
            pointer = doc["pointer"]
            if pointer["zoneSetRevisionId"] != zone_set_id or pointer["projectId"] != self._project:
                raise ToolError(dict(NOT_FOUND))
            if pointer["areaId"] != area_id:
                raise ToolError(dict(NOT_FOUND))
            return doc

        view = self._once("zone-set", read)
        manifest = view["manifest"]
        revision = manifest["networkRevisionId"]
        if not self._citations.cite_zone_set(zone_set_id, revision):
            raise DataMissing("NOT_CITABLE")
        out: dict[str, Any] = {
            "zoneSetRevisionId": zone_set_id,
            "networkRevisionId": revision,
            "zoneCount": manifest["zoneCount"],
            "demandIsSynthetic": True,
        }
        if "origin" in manifest:
            out["origin"] = manifest["origin"]
        zones = self._artifact(f"{base}/artifacts/zonesGeojson", "ZoneSet")
        if zones is None or zones["zoneSetRevisionId"] != zone_set_id:
            out["zonesAvailable"] = False
            return out
        features = zones["features"]
        kinds = Counter(f["properties"]["kind"] for f in features)
        listed = [
            {
                "zoneId": f["properties"]["zoneId"],
                "name": f["properties"]["name"],
                "kind": f["properties"]["kind"],
            }
            for f in features[:MAX_ZONES_LISTED]
        ]
        out.update(
            {
                "zonesAvailable": True,
                "insideStudyAreaZoneCount": kinds.get("INTERNAL", 0),
                "surroundingZoneCount": kinds.get("SURROUNDING", 0),
                "zones": listed,
                "zonesListed": len(listed),
                "zonesOmitted": len(features) - len(listed),
            }
        )
        return out

    def list_runs(self, _args: Mapping[str, Any]) -> dict[str, Any]:
        runs = self._runs()
        current = self._current_run(runs)
        shown = runs[:MAX_RUNS_LISTED]
        if current is not None and all(r["runId"] != current["runId"] for r in shown):
            shown = [*shown, current]  # the open run is always listed, even when older
        listed: list[dict[str, Any]] = []
        for run in shown:
            if not self._citations.cite_run(run["runId"], run["networkRevisionId"]):
                continue
            self.seen_run_ids.add(run["runId"])
            item: dict[str, Any] = {
                "runId": run["runId"],
                "status": run["status"],
                "scenarioVersionId": run["scenarioVersionId"],
                "demandRevisionId": run["demandRevisionId"],
                "durationSeconds": run["durationSeconds"],
                "seed": run["seed"],
                "createdAt": run["createdAt"],
                "updatedAt": run["updatedAt"],
            }
            if current is not None and run["runId"] == current["runId"]:
                item["current"] = True  # the run open in the replay
                item["resultsFinal"] = run["status"] == "SUCCEEDED"
            if run["status"] == "FAILED" and _dig(run, "failure", "category") is not None:
                item["failureCategory"] = run["failure"]["category"]
            wall = _dig(run, "measurements", "wallClockSeconds")
            if wall is not None:
                item["wallClockSeconds"] = wall
            listed.append(item)
        body: dict[str, Any] = {
            "scenarioId": self._need_scenario_id(),
            "simulated": True,
            "runCount": len(runs),
            "runs": listed,
            "listedOnlyLatest": len(runs) > len(listed),
            "engineVersionNote": "The engine version is part of get_run_results.",
        }
        if self._bound_run is not None:
            body["currentRunId"] = self._bound_run if current is not None else None
            if current is None:  # named by the request, not a run of the bound scenario
                body["currentRun"] = {"available": False, "reason": "NOT_IN_SCENARIO"}
        return body

    def get_scenario_stage(self, _args: Mapping[str, Any]) -> dict[str, Any]:
        """The stage of the open scenario version, derived from its runs (never stored).

        Same rule as the Helper_API's server-side check, which stays the authority: a run still
        queued or running on the version is ``RUN_IN_PROGRESS``; with no succeeded run on the
        version it is ``NO_RUN``; comparable runs are succeeded runs of the scenario on the
        version's network revision (two or more: ``COMPARABLE_RUNS``). ``REPORT_EXISTS`` is
        reported only when an evaluation report of a comparison of exactly those runs is
        readable. A read that fails gives ``UNKNOWN`` with a reason, never a guess.
        """
        try:
            version = self._current_version()
            runs = self._runs()
        except (ToolError, DataMissing) as error:
            reason = error.payload.get("reason") or error.payload["error"]["code"]
            return {"stage": "UNKNOWN", "reason": reason}
        version_id, revision = version["versionId"], version["networkRevisionId"]
        active = [r for r in runs if r["scenarioVersionId"] == version_id]
        out: dict[str, Any] = {
            "scenarioId": version["scenarioId"],
            "scenarioVersionId": version_id,
            "networkRevisionId": revision,
            "simulated": True,
        }
        if any(r["status"] not in _TERMINAL_RUN_STATUSES for r in active):
            statuses = sorted(
                {r["status"] for r in active if r["status"] not in _TERMINAL_RUN_STATUSES}
            )
            return {**out, "stage": "RUN_IN_PROGRESS", "runStatuses": statuses}
        if not any(r["status"] == "SUCCEEDED" for r in active):
            return {**out, "stage": "NO_RUN"}
        comparable = [
            r["runId"]
            for r in runs
            if r["status"] == "SUCCEEDED" and r["networkRevisionId"] == revision
        ]
        shown = [rid for rid in comparable if self._citations.cite_run(rid, revision)]
        self.seen_run_ids.update(shown)
        if len(comparable) < 2:
            return {**out, "stage": "ONE_COMPLETED_RUN", "completedRunIds": shown}
        out.update(
            stage="COMPARABLE_RUNS", comparableRunIds=shown, comparableRunCount=len(comparable)
        )
        comparisons, report = self._reports_for(comparable)
        self.seen_comparison_ids.update(comparisons)
        if comparisons:
            out["comparisonIds"] = comparisons
        if report is None:
            out["reportCheck"] = "UNAVAILABLE"
        elif report:
            out["stage"] = "REPORT_EXISTS"
        return out

    def _reports_for(self, run_ids: list[str]) -> tuple[list[str], bool | None]:
        """Comparison ids of exactly these runs, and whether one has an evaluation report.

        ``None`` for the second value when a read fails: the stage then stays as it is and the
        Helper_API's own check decides (it also derives ``REPORT_EXISTS``).
        """
        wanted = sorted(run_ids)
        comparisons: list[str] = []
        try:
            path = f"/projects/{self._project}/comparisons?limit=50"
            page = _checked("ComparisonListResponse", ok_or_raise(self._client.get_json(path)))
            for item in page["items"]:
                ids = [item["baselineRunId"], *item["comparisonRunIds"]]
                if sorted(ids) == wanted and item["comparisonId"] not in comparisons:
                    comparisons.append(item["comparisonId"])
            comparisons = comparisons[:MAX_STAGE_COMPARISONS]
            exists = False
            for comparison_id in comparisons:
                base = f"/projects/{self._project}/ai/evaluation-requests?comparisonId="
                reports = _checked(
                    "EvaluationReportList", ok_or_raise(self._client.get_json(base + comparison_id))
                )
                if reports["items"]:
                    exists = True
                    break
        except ToolError:
            return comparisons, None
        return comparisons, exists

    def _current_run(self, runs: list[dict[str, Any]]) -> dict[str, Any] | None:
        """The run named by the request, only when it is a run of the bound scenario."""
        if self._bound_run is None:
            return None
        return next((r for r in runs if r["runId"] == self._bound_run), None)

    def get_run_results(self, args: Mapping[str, Any]) -> dict[str, Any]:
        asked = args.get("runId")
        if asked is not None and (not isinstance(asked, str) or not 0 < len(asked) <= 64):
            raise ToolError(dict(INVALID))
        runs = self._runs()
        if asked is None and self._bound_run is not None:
            asked = self._bound_run  # the run open in the replay is the default
        if asked is None:
            run = next((r for r in runs if r["status"] == "SUCCEEDED"), None)
            if run is None:
                raise DataMissing("NO_SUCCEEDED_RUN", runCount=len(runs))
        else:
            run = next((r for r in runs if r["runId"] == asked), None)
            if run is None:
                raise ToolError(dict(NOT_FOUND))  # not a run of this scenario in this project
        if run["status"] != "SUCCEEDED":
            # A failed or unfinished run is shown as it is; it has no results to cite.
            raise DataMissing("RUN_NOT_SUCCEEDED", runId=run["runId"], status=run["status"])
        view = self._results_view(run)
        manifest = view["manifest"]
        metrics = self._metrics(view, run["runId"])
        revision = run["networkRevisionId"]
        if not self._citations.cite_run(run["runId"], revision):
            raise DataMissing("NOT_CITABLE")
        shown = {
            name: metrics[name]
            for name in D02_METRICS
            if self._citations.cite_metric(name, run["runId"], revision)
        }
        return {
            "runId": run["runId"],
            "status": "SUCCEEDED",
            "simulated": True,  # simulated output, never observed congestion (product rule 2)
            "syntheticDemand": "SYNTHETIC_DEMAND" in manifest["labels"],
            "labels": list(manifest["labels"]),
            "scenarioVersionId": run["scenarioVersionId"],
            "networkRevisionId": revision,
            "demandRevisionId": run["demandRevisionId"],
            "seed": run["seed"],
            "durationSeconds": run["durationSeconds"],
            "engineVersion": manifest["sumoVersion"],
            "source": "RESULT_MANIFEST",
            "metrics": shown,
            "comparisonNote": "Comparisons are made in the Compare step; this is one run only.",
        }

    def _results_view(self, run: Mapping[str, Any]) -> dict[str, Any]:
        """``GET /runs/{r}/results`` of a SUCCEEDED run of the bound scenario, scope-checked."""
        outcome = self._client.get_json(f"/runs/{run['runId']}/results")
        if outcome.status == 409:  # results not verified yet
            raise DataMissing("NOT_READY", runId=run["runId"])
        view = _checked("RunResultsView", ok_or_raise(outcome))
        manifest = view["manifest"]
        in_scope = (
            view["run"]["runId"] == run["runId"]
            and view["run"]["projectId"] == self._project
            and view["run"]["scenarioId"] == self._need_scenario_id()
            and manifest["runId"] == run["runId"]
            and manifest["status"] == "SUCCEEDED"
        )
        if not in_scope:
            raise ToolError(dict(NOT_FOUND))
        return view

    def edge_metrics(self, revision_id: str) -> dict[str, Any]:
        """The whole-run ``EdgeMetrics`` of the run bound by the request (DC-52), memoized.
        Raises ``DataMissing`` when no run is bound, it did not succeed, or the document is not
        listed, not readable or for another network revision. Never raises for a missing file.
        """
        return self._once("edge-metrics", lambda: self._read_edge_metrics(revision_id))

    def _read_edge_metrics(self, revision_id: str) -> dict[str, Any]:
        if self._bound_run is None:
            raise DataMissing("NO_RUN")
        run = next((r for r in self._runs() if r["runId"] == self._bound_run), None)
        if run is None:
            raise ToolError(dict(NOT_FOUND))
        if run["status"] != "SUCCEEDED":
            raise DataMissing("RUN_NOT_SUCCEEDED", runId=run["runId"], status=run["status"])
        if run["networkRevisionId"] != revision_id:
            raise DataMissing("RUN_OTHER_NETWORK_REVISION", runId=run["runId"])
        view = self._results_view(run)
        key = view["manifest"].get("edgeMetricsKey")
        urls = [u["url"] for u in view["urls"] if u["s3Key"] == key] if key else []
        if not urls:
            raise DataMissing("NO_EDGE_METRICS", runId=run["runId"])
        body = self._client.get_presigned(urls[0])
        doc = body.body if body.status is not None and 200 <= body.status <= 299 else None
        if not (
            isinstance(doc, dict)
            and parse_contract("EdgeMetrics", doc).ok
            and doc["networkRevisionId"] == revision_id
        ):
            raise DataMissing("NO_EDGE_METRICS", runId=run["runId"])
        return {"runId": run["runId"], "items": doc["items"]}

    def _metrics(self, view: Mapping[str, Any], run_id: str) -> dict[str, Any]:
        key = view["manifest"]["metricsKey"]
        urls = [u["url"] for u in view["urls"] if u["s3Key"] == key]
        if not urls:
            raise DataMissing("NOT_READY", runId=run_id)
        body = self._client.get_presigned(urls[0])
        if body.status is not None and 200 <= body.status <= 299:
            doc = body.body
            if (
                isinstance(doc, dict)
                and parse_contract("RunMetrics", doc).ok
                and doc["runId"] == run_id
            ):
                return doc
        raise DataMissing("NOT_READY", runId=run_id)


def _operation_facts(op: Mapping[str, Any]) -> dict[str, Any]:
    """Compact, bounded facts of one operation: type, target and key values. No free text."""
    kind = op["type"]
    facts: dict[str, Any] = {"opId": op["opId"], "type": kind}
    if kind == "REVERSE_DIRECTION":
        facts["edgeId"] = op["edgeId"]
    elif kind == "SET_EDGE_DIRECTION":
        facts.update(edgeId=op["edgeId"], direction=op["direction"])
    elif kind == "SET_SIGNAL_PHASE":
        facts.update(
            junctionId=op["junctionId"],
            phaseId=op["phaseId"],
            durationSeconds=op["durationSeconds"],
        )
    elif kind == "UPSERT_TRANSIT_ROUTE":
        facts.update(
            routeId=op["routeId"],
            mode=op["mode"],
            headwayMinutes=op["headwayMinutes"],
            stopCount=len(op["stopIds"]),
        )
    elif kind == "REMOVE_TRANSIT_ROUTE":
        facts["routeId"] = op["routeId"]
    return facts


def _demand_details(manifest: Mapping[str, Any]) -> dict[str, Any]:
    window = manifest["timeWindow"]
    profile = manifest["assumptions"]["timeProfile"]
    horizon = window["endSeconds"] - window["startSeconds"]
    routability = manifest["routability"]
    per_class = {
        name: counts["routedTrips"]
        for name, counts in routability["byVehicleClass"].items()
        if counts["requestedTrips"] > 0
    }
    return {
        "timeWindowStartSeconds": window["startSeconds"],
        "timeWindowEndSeconds": window["endSeconds"],
        "horizonSeconds": horizon,
        "horizonMinutes": horizon // 60 if horizon % 60 == 0 else horizon / 60,
        "sliceSeconds": profile["sliceSeconds"],
        "sliceCount": len(profile["sliceShares"]),
        "tripCount": manifest["tripCount"],
        "requestedTrips": routability["requestedTrips"],
        "routedTrips": routability["routedTrips"],
        "unroutableTrips": routability["unroutableTrips"],
        "routedTripsByVehicleClass": per_class,
        "seed": manifest["seed"],
        "generator": {
            "name": manifest["generator"]["name"],
            "version": manifest["generator"]["version"],
        },
    }
