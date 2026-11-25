"""S3 object key builders and DynamoDB key values (Requirements 22, 24.42-24.44,
26.14-26.16; design "Key_Builder", DC-11, DC-13, DC-19).

The Python twin of ``src/storage/keys.ts``. Pure functions: no I/O, no clock, no
environment. ``parseKey`` is TS-only (22.6), so it has no Python counterpart.

Each S3 builder takes keyword-only ID arguments and returns a key string assembled from
one shared template table. Every ID argument is validated against its ``ID_PATTERNS`` entry
(Requirement 19) and additionally rejected if it contains ``/``, ``..``, whitespace or a
control character. ``name`` and ``chunk_index`` have their own checks. A failure raises
``KeyBuilderError`` (a ``ValueError``) with ``argument`` set to the parameter name (22.4),
never the rejected value.

The template segments contain no ``latest``, date or other mutable segment (22.7).
"""

import re

from simtj_contracts._generated.constants import (
    ASSUMPTIONS_VERSION_PATTERN,
    ID_PATTERNS,
    TRANSIT_CATALOG_VERSION_PATTERN,
    TRANSIT_STOP_CATALOG_VERSION_PATTERN,
)

_ID_PATTERNS: dict[str, re.Pattern[str]] = {
    prefix: re.compile(pattern) for prefix, pattern in ID_PATTERNS.items()
}

_TRANSIT_CATALOG_VERSION_RE = re.compile(TRANSIT_CATALOG_VERSION_PATTERN)
_TRANSIT_STOP_CATALOG_VERSION_RE = re.compile(TRANSIT_STOP_CATALOG_VERSION_PATTERN)
# `v` followed by exactly 6 digits, never `v000000` (19.2, RF-27).
_SCENARIO_VERSION_ID_PATTERN = re.compile(r"^v[0-9]{6}$")
_FIRST_VERSION_ID_FLOOR = "v000000"

# A run input object name: `^[a-z0-9][a-z0-9._-]{0,127}$`, and no `..` (design "Key_Builder").
_RUN_INPUT_NAME_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")

# `/`, `..`, any whitespace or any control character are forbidden in every argument (22.4).
_WHITESPACE_OR_CONTROL = re.compile(r"[\s\x00-\x1f\x7f]")

_MIN_CHUNK_INDEX = 1
_MAX_CHUNK_INDEX = 9999


class KeyBuilderError(ValueError):
    """Raised when a Key_Builder argument fails its pattern or the shared character rules (22.4).

    ``argument`` is the name of the offending parameter. The rejected value is never included.
    """

    def __init__(self, argument: str) -> None:
        super().__init__(f"invalid key-builder argument: {argument}")
        self.argument = argument


def _has_forbidden_chars(value: str) -> bool:
    return "/" in value or ".." in value or _WHITESPACE_OR_CONTROL.search(value) is not None


def _assert_id(argument: str, value: object, prefix: str) -> str:
    if (
        not isinstance(value, str)
        or _has_forbidden_chars(value)
        or _ID_PATTERNS[prefix].match(value) is None
    ):
        raise KeyBuilderError(argument)
    return value


def _assert_scenario_version_id(argument: str, value: object) -> str:
    if (
        not isinstance(value, str)
        or _has_forbidden_chars(value)
        or _SCENARIO_VERSION_ID_PATTERN.match(value) is None
        or value == _FIRST_VERSION_ID_FLOOR
    ):
        raise KeyBuilderError(argument)
    return value


def _assert_catalog_version(argument: str, value: object) -> str:
    if (
        not isinstance(value, str)
        or _has_forbidden_chars(value)
        or _TRANSIT_CATALOG_VERSION_RE.match(value) is None
    ):
        raise KeyBuilderError(argument)
    return value


def _assert_stop_catalog_version(argument: str, value: object) -> str:
    if (
        not isinstance(value, str)
        or _has_forbidden_chars(value)
        or _TRANSIT_STOP_CATALOG_VERSION_RE.match(value) is None
    ):
        raise KeyBuilderError(argument)
    return value


def _assert_run_input_name(value: object) -> str:
    if (
        not isinstance(value, str)
        or _has_forbidden_chars(value)
        or _RUN_INPUT_NAME_PATTERN.match(value) is None
    ):
        raise KeyBuilderError("name")
    return value


# A run output object name: the run input name rule, and not one of the names that have
# their own builder (`manifest.json`, `metrics.json`, `trajectories-*`).
_RESERVED_OUTPUT_NAMES = frozenset({"manifest.json", "metrics.json"})
_RESERVED_OUTPUT_PREFIX = "trajectories-"
# `signal-states-NNNN.json.gz` has its own builder (`signal_state_chunk_key`, DC-44).
_RESERVED_SIGNAL_STATE_NAME = re.compile(r"^signal-states-[0-9]{4}\.json\.gz\Z")


def _assert_run_output_name(value: object) -> str:
    if (
        not isinstance(value, str)
        or _has_forbidden_chars(value)
        or _RUN_INPUT_NAME_PATTERN.match(value) is None
        or value in _RESERVED_OUTPUT_NAMES
        or value.startswith(_RESERVED_OUTPUT_PREFIX)
        or _RESERVED_SIGNAL_STATE_NAME.match(value) is not None
    ):
        raise KeyBuilderError("name")
    return value


def _format_chunk_index(value: object) -> str:
    # A bool is an int in Python; reject it so `True` cannot pass as 1.
    if (
        isinstance(value, bool)
        or not isinstance(value, int)
        or value < _MIN_CHUNK_INDEX
        or value > _MAX_CHUNK_INDEX
    ):
        raise KeyBuilderError("chunk_index")
    return f"{value:04d}"


# --- S3 builders ------------------------------------------------------------


def network_boundary_key(*, project_id: str, area_id: str, network_revision_id: str) -> str:
    return _network_revision_key(project_id, area_id, network_revision_id, "boundary.geojson")


def network_source_osm_key(*, project_id: str, area_id: str, network_revision_id: str) -> str:
    return _network_revision_key(project_id, area_id, network_revision_id, "source.osm.xml")


def network_roads_key(*, project_id: str, area_id: str, network_revision_id: str) -> str:
    return _network_revision_key(project_id, area_id, network_revision_id, "roads.geojson")


def network_net_xml_key(*, project_id: str, area_id: str, network_revision_id: str) -> str:
    return _network_revision_key(project_id, area_id, network_revision_id, "network.net.xml")


def network_manifest_key(*, project_id: str, area_id: str, network_revision_id: str) -> str:
    return _network_revision_key(project_id, area_id, network_revision_id, "manifest.json")


def network_conversion_settings_key(
    *, project_id: str, area_id: str, network_revision_id: str
) -> str:
    return _network_revision_key(
        project_id, area_id, network_revision_id, "conversion-settings.json"
    )


def network_id_mapping_key(*, project_id: str, area_id: str, network_revision_id: str) -> str:
    return _network_revision_key(project_id, area_id, network_revision_id, "id-mapping.json")


def network_id_index_key(*, project_id: str, area_id: str, network_revision_id: str) -> str:
    return _network_revision_key(project_id, area_id, network_revision_id, "network-id-index.json")


def network_feature_index_key(*, project_id: str, area_id: str, network_revision_id: str) -> str:
    return _network_revision_key(project_id, area_id, network_revision_id, "feature-index.json")


def network_geometry_key(*, project_id: str, area_id: str, network_revision_id: str) -> str:
    return _network_revision_key(project_id, area_id, network_revision_id, "network-geometry.json")


def network_sidewalks_key(*, project_id: str, area_id: str, network_revision_id: str) -> str:
    return _network_revision_key(project_id, area_id, network_revision_id, "sidewalks.geojson")


def _network_revision_key(
    project_id: str, area_id: str, network_revision_id: str, leaf: str
) -> str:
    pid = _assert_id("projectId", project_id, "prj")
    aid = _assert_id("areaId", area_id, "area")
    nid = _assert_id("networkRevisionId", network_revision_id, "net")
    return f"projects/{pid}/areas/{aid}/revisions/{nid}/{leaf}"


def scenario_interventions_key(
    *, project_id: str, scenario_id: str, scenario_version_id: str
) -> str:
    return _scenario_version_key(project_id, scenario_id, scenario_version_id, "interventions.json")


def scenario_manifest_key(*, project_id: str, scenario_id: str, scenario_version_id: str) -> str:
    return _scenario_version_key(
        project_id, scenario_id, scenario_version_id, "scenario-manifest.json"
    )


def _scenario_version_key(
    project_id: str, scenario_id: str, scenario_version_id: str, leaf: str
) -> str:
    pid = _assert_id("projectId", project_id, "prj")
    sid = _assert_id("scenarioId", scenario_id, "scn")
    vid = _assert_scenario_version_id("scenarioVersionId", scenario_version_id)
    return f"projects/{pid}/scenarios/{sid}/versions/{vid}/{leaf}"


def run_input_key(*, project_id: str, run_id: str, name: str) -> str:
    pid = _assert_id("projectId", project_id, "prj")
    rid = _assert_id("runId", run_id, "run")
    nm = _assert_run_input_name(name)
    return f"projects/{pid}/runs/{rid}/inputs/{nm}"


def run_output_key(*, project_id: str, run_id: str, name: str) -> str:
    """``projects/{projectId}/runs/{runId}/outputs/{name}``; ``name`` must not be reserved."""
    pid = _assert_id("projectId", project_id, "prj")
    rid = _assert_id("runId", run_id, "run")
    nm = _assert_run_output_name(name)
    return f"projects/{pid}/runs/{rid}/outputs/{nm}"


def run_metrics_key(*, project_id: str, run_id: str) -> str:
    return _run_output_key(project_id, run_id, "metrics.json")


def run_result_manifest_key(*, project_id: str, run_id: str) -> str:
    return _run_output_key(project_id, run_id, "manifest.json")


def run_trajectory_key(*, project_id: str, run_id: str, chunk_index: int) -> str:
    pid = _assert_id("projectId", project_id, "prj")
    rid = _assert_id("runId", run_id, "run")
    chunk = _format_chunk_index(chunk_index)
    return f"projects/{pid}/runs/{rid}/outputs/trajectories-{chunk}.json.gz"


def signal_state_chunk_key(*, project_id: str, run_id: str, chunk_index: int) -> str:
    """``projects/{projectId}/runs/{runId}/outputs/signal-states-{NNNN}.json.gz`` (DC-44)."""
    pid = _assert_id("projectId", project_id, "prj")
    rid = _assert_id("runId", run_id, "run")
    chunk = _format_chunk_index(chunk_index)
    return f"projects/{pid}/runs/{rid}/outputs/signal-states-{chunk}.json.gz"


def _run_output_key(project_id: str, run_id: str, leaf: str) -> str:
    pid = _assert_id("projectId", project_id, "prj")
    rid = _assert_id("runId", run_id, "run")
    return f"projects/{pid}/runs/{rid}/outputs/{leaf}"


def ai_result_key(*, project_id: str, request_id: str) -> str:
    pid = _assert_id("projectId", project_id, "prj")
    qid = _assert_id("requestId", request_id, "req")
    return f"projects/{pid}/ai/{qid}/result.json"


def evaluation_report_key(*, project_id: str, report_id: str) -> str:
    pid = _assert_id("projectId", project_id, "prj")
    rid = _assert_id("reportId", report_id, "rep")
    return f"projects/{pid}/ai/evaluations/{rid}/report.json"


def demand_manifest_key(*, project_id: str, demand_revision_id: str) -> str:
    return _demand_revision_key(project_id, demand_revision_id, "manifest.json")


def demand_od_inputs_key(*, project_id: str, demand_revision_id: str) -> str:
    return _demand_revision_key(project_id, demand_revision_id, "od-inputs.json")


def demand_vtypes_key(*, project_id: str, demand_revision_id: str) -> str:
    return _demand_revision_key(project_id, demand_revision_id, "vtypes.add.xml")


def demand_trips_key(*, project_id: str, demand_revision_id: str) -> str:
    return _demand_revision_key(project_id, demand_revision_id, "trips.trips.xml")


def demand_routes_key(*, project_id: str, demand_revision_id: str) -> str:
    return _demand_revision_key(project_id, demand_revision_id, "routes.rou.xml")


def _demand_revision_key(project_id: str, demand_revision_id: str, leaf: str) -> str:
    pid = _assert_id("projectId", project_id, "prj")
    did = _assert_id("demandRevisionId", demand_revision_id, "demand")
    return f"projects/{pid}/demand/{did}/{leaf}"


def demand_build_inputs_key(*, project_id: str, demand_build_id: str) -> str:
    pid = _assert_id("projectId", project_id, "prj")
    bid = _assert_id("demandBuildId", demand_build_id, "dbuild")
    return f"projects/{pid}/demand-builds/{bid}/inputs.json"


def zone_set_geojson_key(*, project_id: str, area_id: str, zone_set_revision_id: str) -> str:
    return _zone_set_key(project_id, area_id, zone_set_revision_id, "zones.geojson")


def zone_set_taz_key(*, project_id: str, area_id: str, zone_set_revision_id: str) -> str:
    return _zone_set_key(project_id, area_id, zone_set_revision_id, "zones.taz.xml")


def zone_set_manifest_key(*, project_id: str, area_id: str, zone_set_revision_id: str) -> str:
    return _zone_set_key(project_id, area_id, zone_set_revision_id, "manifest.json")


def _zone_set_key(project_id: str, area_id: str, zone_set_revision_id: str, leaf: str) -> str:
    pid = _assert_id("projectId", project_id, "prj")
    aid = _assert_id("areaId", area_id, "area")
    zid = _assert_id("zoneSetRevisionId", zone_set_revision_id, "zones")
    return f"projects/{pid}/areas/{aid}/zone-sets/{zid}/{leaf}"


def comparison_result_key(*, project_id: str, comparison_id: str) -> str:
    pid = _assert_id("projectId", project_id, "prj")
    cid = _assert_id("comparisonId", comparison_id, "cmp")
    return f"projects/{pid}/comparisons/{cid}/result.json"


# --- Transit catalog keys: citywide, not project-scoped (DC-47) ---------------
def _transit_catalog_key(catalog_version: str, leaf: str) -> str:
    cv = _assert_catalog_version("catalogVersion", catalog_version)
    return f"transit/catalogs/{cv}/{leaf}"


def transit_catalog_manifest_key(*, catalog_version: str) -> str:
    return _transit_catalog_key(catalog_version, "manifest.json")


def transit_catalog_routes_display_key(*, catalog_version: str) -> str:
    return _transit_catalog_key(catalog_version, "display/routes.geojson")


def transit_catalog_terminals_display_key(*, catalog_version: str) -> str:
    return _transit_catalog_key(catalog_version, "display/terminals.geojson")


def transit_catalog_original_routes_key(*, catalog_version: str) -> str:
    return _transit_catalog_key(catalog_version, "original/routes.geojson")


# --- Transit stop catalog keys: citywide, not project-scoped (DC-48) ----------
def _transit_stop_catalog_key(stop_catalog_version: str, leaf: str) -> str:
    sv = _assert_stop_catalog_version("stopCatalogVersion", stop_catalog_version)
    return f"transit/stop-catalogs/{sv}/{leaf}"


def transit_stop_catalog_manifest_key(*, stop_catalog_version: str) -> str:
    return _transit_stop_catalog_key(stop_catalog_version, "manifest.json")


def transit_stop_catalog_stops_key(*, stop_catalog_version: str) -> str:
    return _transit_stop_catalog_key(stop_catalog_version, "stops.geojson")


# --- DynamoDB key values (Requirement 26, DC-19) ----------------------------
#
# Same module, same argument checks and same KeyBuilderError, different return type.
# `projectId` never contains `#` (its `prj-` pattern allows only `[a-z0-9-]`), so
# stripping a fixed prefix returns the original ID, and two different IDs never collide
# even when one is a string prefix of the other (26.17).

PROJECT_DELETION_PK_PREFIX = "PROJECTDELETION#"
PROJECT_DELETION_SK = "META"
PROJECT_ITEMS_PK_PREFIX = "PROJECTITEMS#"
# The attribute holding the Project_Items_Partition_Value (CR-13, DC-31).
PROJECT_ITEMS_PK_ATTRIBUTE = "ProjectItemsPK"


def project_deletion_record_key(*, project_id: str) -> dict[str, str]:
    """``{"PK": "PROJECTDELETION#<projectId>", "SK": "META"}`` (26.14)."""
    pid = _assert_id("projectId", project_id, "prj")
    return {"PK": f"{PROJECT_DELETION_PK_PREFIX}{pid}", "SK": PROJECT_DELETION_SK}


def project_items_partition_value(*, project_id: str) -> str:
    """The Project_Items_Partition_Value ``PROJECTITEMS#<projectId>`` (26.15)."""
    pid = _assert_id("projectId", project_id, "prj")
    return f"{PROJECT_ITEMS_PK_PREFIX}{pid}"


_ASSUMPTIONS_VERSION_RE = re.compile(ASSUMPTIONS_VERSION_PATTERN)


def default_demand_idempotency_key(*, network_revision_id: str, assumptions_version: str) -> str:
    """``default-demand:{networkRevisionId}:{assumptionsVersion}`` (D-15, DC-43).

    The idempotency key of a Default_Demand_Job (geospatial-persistence Requirement 30
    criterion 1). It is an internal deduplication key, not a client ``Idempotency-Key`` header
    value: it contains ``:`` and ``.``. The twin of TS ``defaultDemandIdempotencyKey``; an
    argument that fails its pattern raises ``KeyBuilderError`` naming the argument.
    """
    net = _assert_id("networkRevisionId", network_revision_id, "net")
    if (
        not isinstance(assumptions_version, str)
        or _ASSUMPTIONS_VERSION_RE.fullmatch(assumptions_version) is None
    ):
        raise KeyBuilderError("assumptionsVersion")
    return f"default-demand:{net}:{assumptions_version}"
