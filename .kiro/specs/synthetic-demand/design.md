# Design Document: synthetic-demand

## Overview

`synthetic-demand` delivers `simtj_demand`, the Python 3.12 package in `packages/demand` (distribution `simtj-demand`), owned by `geo-agent`. It turns one validated `DemandRequest` into one immutable, seeded demand revision for one `READY` network revision and one `READY` zone set revision, following D-14:

1. Validate the request in two layers: the `DemandRequest` contract through `simtj_contracts.parse_contract`, then the semantic OD checks of Requirement 11 against the zone set.
2. Split each OD_Cell into integer trip counts per Time_Slice with the largest-remainder Slice_Allocation.
3. Write one O-format matrix file per (Vehicle_Class, Time_Slice) and run `od2trips` once per Vehicle_Class with `--vtype`, `--prefix` and the request `seed`.
4. Route the merged trips with one `duarouter` call that uses the same `seed`, respects lane permissions and skips unroutable trips without aborting.
5. Canonicalize the XML outputs, count routability, apply the `maxUnroutableFraction` gate, and build the `DemandRevisionManifest`.
6. Upload five objects with `If-None-Match: *`, then write the Demand_Pointer and the Demand_Build `READY` status in one DynamoDB transaction. On failure, delete what was uploaded.

The same code runs in three places:

- the `demand-build` Fargate task on the SUMO ARM64 image (`build-demand` command, infrastructure-security IS-4 and IR-010), started by the `SimTJ-<Env>-DemandBuild` state machine
- the local CLI that rebuilds the Zona_Rio_Demand_Fixture without AWS
- the Hypothesis property tests, which run real `od2trips` and `duarouter` from the pinned `eclipse-sumo` wheel against the committed Zona Río network

The package also exports two read-side functions that other specs call: `read_demand_revision`, which always returns `synthetic` and `dataLabel` (Requirement 7.5), and the Routability_Checker `check_route_file`, which `simulation-lifecycle` uses on candidate networks (Requirement 9.4 to 9.6).

Every demand revision is synthetic. The label is a constant written by the builder and cannot be set by any input.

### Research findings that shape the design

| Finding | Source | Consequence |
|---|---|---|
| `od2trips` reads O/D data as O/V matrices (`--od-matrix-files`), Amitran XML (`--od-amitran-files`) or tazRelation XML (`--tazrelation-files`). The docs state that `--vtype` only works with `--od-matrix-files`. For Amitran, the vehicle type comes from `actorConfig id`. | [SUMO: od2trips](https://sumo.dlr.de/docs/od2trips.html) | tazRelation input would give every trip the default vehicle type, so Requirement 12.5 could only be met by rewriting `type` afterwards. The design uses O-format files with `--vtype` (SD-1). |
| The O-format is a `$OR;D2` header, a `HOUR.MINUTE HOUR.MINUTE` time range, a factor line, and one `FROM TO AMOUNT` line per cell. Lines starting with `*` are comments. | [SUMO: Importing O/D Matrices](https://sumo.dlr.de/docs/Demand/Importing_O/D_Matrices.html) | Time ranges have minute resolution, so slice boundaries must fall on whole minutes (SD-2). A zone ID that starts with `*` would be read as a comment, so the matrix uses generated TAZ aliases (SD-3). |
| Several `od2trips` calls can be combined. Each call needs a distinct `--prefix` so trip IDs do not collide. | same | One call per Vehicle_Class with `--prefix <vehicleClass>_`. |
| Fractional amounts are rounded randomly. The V-format "R" flag names this behavior. | same | R-05 is avoided by passing only integer amounts (Requirement 15.1). Properties 5 and 6 check that conservation holds after `od2trips`. |
| `od2trips` options include `--seed` (default 23423), `--random` (seed from the system clock), `--spread.uniform`, `--scale`, `--departlane`, `--departspeed`, `--precision` (default 2) and `--write-metadata`. | [SUMO: od2trips](https://sumo.dlr.de/docs/od2trips.html) | `--seed` is always passed, `--random` is never passed, and `--scale 1` is explicit. |
| SUMO tools write an XML header comment with the generation date and the full option list, including absolute paths. | observed tool behavior, requirements R-01 | Every SUMO output passes through the XML canonicalizer, which drops all comments and processing instructions. |
| Whether a non-zero container exit makes `ecs:runTask.sync` fail is reported inconsistently. | [Stack Overflow 67533242](https://stackoverflow.com/q/67533242), [step-functions-runtask-retry](https://github.com/mcattarinussi/step-functions-runtask-retry) | The builder writes its own terminal status and does not rely on the state machine to notice a non-zero exit. A hard crash is covered by a request to infrastructure-security (X-02). |

The `duarouter` flags in "SUMO invocation" are checked against `duarouter --help` of the pinned SUMO version at implementation. An unknown flag makes the tool exit non-zero, which the example tests catch.

### Design decisions that need confirmation

| ID | Decision | Default in this design | Alternative and trade-off |
|---|---|---|---|
| SD-1 | Matrix format given to `od2trips` | **O-format**, one file per (Vehicle_Class, Time_Slice) with at least one non-zero count, and one `od2trips` call per Vehicle_Class with `--vtype <vehicleClass>`. | tazRelation XML has second-resolution intervals, but `--vtype` is ignored for it, so the type would have to be rewritten after generation. Amitran XML carries both the type and millisecond time slices in one file and needs one call. It needs `--xml-validation never` because its schema allows only integer type IDs. Amitran is the fallback if SD-2 is rejected. |
| SD-2 | Slice boundaries in O-format | **`startSeconds` and `sliceSeconds` must be multiples of 60.** Otherwise the request fails with `VALIDATION_ERROR` at `/timeProfile`. The default Time_Profile (A-07) satisfies this. | This adds a rejection rule that Requirement 11 does not list. It needs a one-line requirement amendment, a demand draft fixture case in `data-contracts`, and the same rule in `2d-editor`'s `validateDemandDraft`. Switching to Amitran (SD-1) removes the rule. |
| SD-3 | Zone IDs inside `od2trips` input | **Generated TAZ aliases** `t0000`, `t0001`, … assigned in code-unit order of `zoneId`. The canonical trips file maps `fromTaz` and `toTaz` back to the real `zoneId`. | Real `zoneId`s are readable in raw tool files, but a `SumoId` may start with `*` or `$`, which the O-format parser treats specially. |
| SD-4 | When the `demandRevisionId` is assigned | **At the start of persistence**, after the routability gate has passed. Timeout, tool failure, unroutable threshold and empty demand happen before any ID exists, so they write no Demand_Pointer (5.4). Only persistence failures write a `FAILED` Demand_Pointer (10.5). The Demand_Build always records the failure. | Assigning the ID at the start of generation turns every late failure into a `FAILED` Demand_Pointer, which contradicts 5.4 for timeouts. |
| SD-5 | Input_Fingerprint reuse lookup (6.4) | **A fingerprint claim item** `PK = PROJECT#<projectId>`, `SK = DEMANDFP#<inputFingerprint>` holding the `demandRevisionId`. It is written in the same `TransactWriteItems` as the Demand_Pointer, with `attribute_not_exists`. A lookup is one `GetItem`, and two concurrent builds of the same inputs cannot both publish. | `Query` on `GSI1` `ZONESET#<id>#DEMANDS` with a filter on `inputFingerprint` needs no new item, but reads every revision of the zone set and lets two concurrent builds both publish. |
| SD-6 | `FAILED` Demand_Pointers in lists | **No `GSI1` keys on a `FAILED` Demand_Pointer**, so `listDemandRevisions` (geospatial-persistence) shows only `READY` revisions. `DemandPointerView` has no `status` field to tell them apart. | Indexing failed pointers would require a `status` in the view and a filter in every consumer. |
| SD-7 | Top-level code for a `bus` OD_Cell | The schema layer returns `VALIDATION_ERROR` with field code `OD_BUS_NOT_ALLOWED` (data-contracts A-20). **When every field error has code `OD_BUS_NOT_ALLOWED`, the builder promotes the top-level code to `OD_BUS_NOT_ALLOWED`** (11.3, 11.12). With mixed errors it stays `VALIDATION_ERROR`. | Always returning `VALIDATION_ERROR` contradicts 11.3. |
| SD-8 | Path for a `sliceShares` length mismatch | **`/timeProfile/sliceShares`**, as fixed by the shared demand draft fixture `slice-count-mismatch`. A `sliceSeconds` that does not divide the window reports `/timeProfile`, as 11.9 says. | Following 11.9 literally breaks the shared fixture, which `2d-editor` also asserts. Requirement 11.9 needs a one-line amendment. |
| SD-9 | Outcome order after routing | **`DEMAND_EMPTY` first** (`routedTrips` = 0, 4.6), then `DEMAND_UNROUTABLE_THRESHOLD` (4.3). A build whose `unroutableTrips` exceeds `MAX_UNROUTABLE_TRIP_IDS` (1,000) also fails with `DEMAND_UNROUTABLE_THRESHOLD`, because the manifest cannot list the IDs. That is unreachable with the default limits: 0.02 × 20,000 = 400. | Truncating the ID list breaks 4.2 and 9.5. |
| SD-10 | Seed use | **The request `seed` is passed verbatim** as `--seed` to every `od2trips` call and to `duarouter`. No derived seeds are used. | Per-class derived seeds give independent edge choices per class, but add a derivation rule that must itself be versioned. |
| SD-11 | Fixed tool options that affect the simulation | `--spread.uniform true`, `--departlane best` and `--departspeed max` are fixed in `TOOL_OPTIONS`. Changing any option bumps `generator.version`, so the Input_Fingerprint changes (R-02 logic). | Recording the options in `assumptions` is more transparent, but `assumptions` is a closed contract object. That is optional gap X-05. |
| SD-12 | vType placement | `duarouter` writes vTypes to a discarded `--vtype-output` file, so `routes.rou.xml` holds vehicles only. A run loads `vtypes.add.xml` as an additional file before `routes.rou.xml`. | Embedding vTypes in the route file makes SUMO reject the duplicate vType IDs when `vtypes.add.xml` is also loaded. |
| SD-13 | Fixture `CHECKSUMS` scope | **All five files**, including `manifest.json`. The fixture rebuild reuses the committed `demandRevisionId`, `createdAt` and `correlationId` through an injected clock and ID source, so the manifest is reproducible too. | Covering only the four artifact roles is enough for 8.5, but then a manifest edit goes unnoticed. |
| SD-14 | Bicycle demand (P1) | Off by default. The task enables it with environment variable `SIMTJ_DEMAND_BICYCLE=1`. While it is off, a `bicycle` OD_Cell fails with `VALIDATION_ERROR` and field code `INVALID_ENUM` at `/odMatrix/{i}/vehicleClass`. | A Limits_Parameter could hold the switch, but limits are numeric under IR-010. |

## Architecture

### Placement

```mermaid
flowchart LR
  subgraph api["services/api (geospatial-persistence)"]
    di["demand-input Lambda"]
    dbf["demand-build-failure Lambda"]
  end
  subgraph sfn["SimTJ-Env-DemandBuild (IS-4, IR-010)"]
    task["Task: ecs:runTask.sync"]
  end
  subgraph fargate["demand-build task, SUMO ARM64 image"]
    entry["python -m simtj_demand.task"]
    od["od2trips (per class)"]
    dua["duarouter"]
  end
  s3[("Artifact_Bucket")]
  ddb[("Projects_Table")]
  ssm[("Limits_Parameters")]

  di -->|"PutObject inputs.json, PutItem DBUILD PENDING"| s3
  di -->|StartExecution| task
  task --> entry
  entry --> od --> dua
  entry -->|"GetObject inputs, zone set, network"| s3
  entry -->|"PutObject If-None-Match demand/…"| s3
  entry -->|"GetItem, TransactWriteItems, UpdateItem"| ddb
  entry -->|GetParameter| ssm
  task -->|"Catch States.ALL"| dbf
  dbf -->|"UpdateItem DBUILD FAILED (guarded)"| ddb
```

The demand-input Lambda writes the `DemandRequest` to `demandBuildInputsKey` and the Demand_Build item as `PENDING`. It then starts the state machine with `PROJECT_ID`, `CORRELATION_ID`, `JOB_ID` (the `demandBuildId`) and `INPUT_KEY` (geospatial-persistence, Requirement 27). The builder writes `BUILDING`, `READY` and builder-reported `FAILED` with the guarded updates of GP-7. `demand-build-failure` handles crashes and timeouts.

### Build sequence

```mermaid
sequenceDiagram
  autonumber
  participant T as task.main
  participant S3 as Artifact_Bucket
  participant D as Projects_Table
  participant V as validation
  participant P as pipeline
  participant X as od2trips / duarouter

  T->>S3: GetObject INPUT_KEY (DemandRequest bytes)
  T->>D: UpdateItem DBUILD → BUILDING (if PENDING)
  T->>V: load_request (schema layer, simtj_contracts)
  T->>D: GetItem ZONESET#id, GetItem AREA#areaId
  T->>S3: GetObject zone set manifest, zones.geojson, zones.taz.xml (verify sha256)
  T->>V: validate_semantics + limits (pure)
  T->>T: input_fingerprint
  T->>D: GetItem DEMANDFP#fp → reuse? (DBUILD → READY with existing id, stop)
  T->>S3: GetObject network manifest, network.net.xml (verify sha256)
  T->>P: build_artifacts
  P->>X: od2trips × classes, duarouter (seed, deadline)
  P->>P: canonicalize, check_routability, decide_outcome
  T->>T: assign demandRevisionId, build + validate manifest
  T->>S3: PutObject × 5 (If-None-Match: *)
  T->>D: TransactWriteItems [DEMAND#id, DEMANDFP#fp, DBUILD → READY]
  Note over T,D: on any failure after step 13: delete uploaded keys,<br/>Put DEMAND#id FAILED, DBUILD → FAILED
```

Steps 1 to 7 read only metadata and zone set artifacts. The network is not downloaded until the request is known to be valid and new.

### Layers inside `simtj_demand`

```mermaid
flowchart TB
  task["task.py, cli.py (entrypoints)"] --> orch["orchestrator.py (run_build)"]
  orch --> io["adapters: aws_store.py, aws_blobs.py, limits.py"]
  orch --> pipe["pipeline.py (build_artifacts)"]
  pipe --> tools["sumo_tools.py (ToolRunner)"]
  pipe --> pure["pure core: request.py, semantics.py, zones.py, allocation.py,<br/>odformat.py, vtypes.py, canonical_xml.py, routability.py,<br/>outcome.py, fingerprint.py, manifest.py"]
  orch --> pure
  read["read.py (read_demand_revision)"] --> io
  check["routability.check_route_file"] --> pure
```

The pure core performs no I/O, reads no clock and reads no environment. The orchestrator receives every side effect through protocols (`Store`, `Blobs`, `ToolRunner`, `Clock`, `IdSource`, `Logger`), so tests run it against in-memory fakes.

## Components and Interfaces

### Package layout

```
packages/demand/
├── pyproject.toml                    simtj-demand; deps simtj-contracts (workspace), sumolib==<SUMO>, boto3, python-ulid
├── README.md
└── src/simtj_demand/
    ├── __init__.py                   __version__ (Generator_Version), public exports
    ├── errors.py                     BuilderError, to_error_envelope
    ├── request.py                    load_request, apply_default_time_profile
    ├── semantics.py                  validate_semantics
    ├── zones.py                      ZoneIndex, effective_zones, write_districts_taz, taz_aliases
    ├── allocation.py                 cell_trip_total, slice_allocation, slice_bounds
    ├── odformat.py                   plan_od_files, write_o_matrix
    ├── vtypes.py                     write_vtypes
    ├── sumo_tools.py                 ToolRunner, SubprocessToolRunner, od2trips_args, duarouter_args, sumo_version
    ├── canonical_xml.py              canonical_xml, canonicalize_trips, canonicalize_routes
    ├── routability.py                NetGraph, load_net_graph, check_routability, check_route_file
    ├── outcome.py                    decide_outcome
    ├── fingerprint.py                fingerprint_inputs, input_fingerprint, od_inputs_bytes
    ├── manifest.py                   build_manifest
    ├── pipeline.py                   build_artifacts
    ├── orchestrator.py               run_build, persist
    ├── read.py                       read_demand_revision
    ├── ports.py                      Store, Blobs, Clock, IdSource, Logger protocols
    ├── aws_store.py, aws_blobs.py    boto3 adapters
    ├── limits.py                     load_limits (SSM)
    ├── logging.py                    log (closed field set)
    ├── task.py                       Fargate entrypoint
    ├── cli.py                        build-local, rebuild-fixture, check-routes
    ├── testing/                      strategies.py, fakes.py (test support, not exported)
    └── test_*.py                     colocated tests
```

Runtime dependencies are `simtj-contracts` (workspace source), `sumolib` pinned to the SUMO version of the image, `boto3` and `python-ulid`. Versions are pinned at implementation. `eclipse-sumo` stays in the root dev group (geospatial-persistence X-13). These changes require a root-manifest relock by `infra-agent` (X-07).

### Errors (`errors.py`)

```python
@dataclass(frozen=True)
class BuilderIssue:
    code: str                 # ERROR_CODES ∪ FIELD_ERROR_CODES ∪ SCHEMA_ISSUE_CODES
    path: str | None          # RFC 6901 JSON Pointer
    message: str              # fixed catalogue text, never tool output or request content

class BuilderError(Exception):
    code: ErrorCode           # top-level, a member of ERROR_CODES
    issues: tuple[BuilderIssue, ...]
    details: FailureDetails | None   # DemandBuild.failure.details (DC-10)

def to_error_envelope(err: BuilderError, correlation_id: str) -> ErrorEnvelope: ...
def to_build_failure(err: BuilderError) -> DemandBuildFailure: ...
```

`retryable` is never set by the builder. It is always `ERROR_CODE_TABLE[code].retryable` (data-contracts RF-15). At most `MAX_FIELD_ERRORS` issues are returned, sorted by path and then code.

### Validation layer 1: schema (`request.py`)

```python
DEFAULT_TIME_PROFILE: Final = TimeProfile(
    time_window=TimeWindow(start_seconds=25200, end_seconds=28800),
    slice_seconds=900, slice_shares=(0.20, 0.30, 0.30, 0.20))      # A-07

def load_request(raw: bytes) -> DemandRequest:
    """simtj_contracts.load_json + parse_contract("DemandRequest").
    Raises BuilderError(VALIDATION_ERROR | UNSUPPORTED_SCHEMA_VERSION | OD_BUS_NOT_ALLOWED)."""

def apply_default_time_profile(req: DemandRequest) -> DemandRequest: ...   # 11.11
```

The contract does most of Requirements 1.2, 1.10, 5.3 (duplicates), 7.3, 11.2, 11.3 and 12.3 to 12.6:

| Defect | Where it is caught | Result |
|---|---|---|
| Undeclared property, including `synthetic`, `dataLabel` and `vTypes` | strict model | `VALIDATION_ERROR`, `UNDECLARED_PROPERTY` at the property's path, for example `/synthetic` (7.3) and `/vTypes` (12.6) |
| Missing field, out-of-range `seed`, `timeWindow` bounds | schema | `VALIDATION_ERROR` at the field's path (1.2, 1.10) |
| `endSeconds` ≤ `startSeconds` | RF-21 | `VALIDATION_ERROR` at `/timeProfile/timeWindow/endSeconds` |
| Negative or fractional `vehiclesPerHour` | `int 0..10,000`, strict | `VALIDATION_ERROR` at `/odMatrix/{i}/vehiclesPerHour` (11.2) |
| `vehicleClass` not in `VehicleClass` | enum | `VALIDATION_ERROR`, `INVALID_ENUM` (12.3) |
| `vehicleClass` `bus` | `FIELD_CODE_RULES` | field code `OD_BUS_NOT_ALLOWED` with the contract message, promoted to top-level `OD_BUS_NOT_ALLOWED` under SD-7 (11.3) |
| Duplicate OD_Key | RF-19 | `VALIDATION_ERROR`, `DUPLICATE` at `/odMatrix/{k}` of the second entry (5.3, data-contracts A-23) |
| Duplicate Traffic_Input `edgeId` | RF-20 | `VALIDATION_ERROR`, `DUPLICATE` at `/trafficInputs/{k}` |

The CLI exposes no option that sets `synthetic` or marks volumes as observed. `cli.py` rejects `--synthetic`, `--no-synthetic` and `--observed` explicitly with `VALIDATION_ERROR` at `/synthetic` (7.3). Any other unknown option is a usage error.

### Validation layer 2: semantics (`semantics.py`, `zones.py`)

```python
@dataclass(frozen=True)
class ZoneRecord:
    zone_id: str
    kind: Literal["INTERNAL", "SURROUNDING"]
    gateway_edge_ids: frozenset[str]
    source_edge_ids: frozenset[str]      # from zones.taz.xml, equal to zones.geojson
    sink_edge_ids: frozenset[str]

@dataclass(frozen=True)
class ZoneIndex:
    zones: Mapping[str, ZoneRecord]
    @staticmethod
    def from_artifacts(zone_set: ZoneSet, taz_xml: bytes) -> "ZoneIndex": ...

@dataclass(frozen=True)
class EffectiveZone:
    zone_id: str
    kind: Literal["INTERNAL", "SURROUNDING"]
    sources: tuple[str, ...]             # sorted, code-unit order
    sinks: tuple[str, ...]

def effective_zones(index: ZoneIndex, traffic_inputs: Sequence[TrafficInput]) -> dict[str, EffectiveZone]:
    """Internal_Zone: sources and sinks from the zone set.
    Surrounding_Zone: sources = Traffic_Input edges of that zone marked SOURCE or BOTH,
    sinks = edges marked SINK or BOTH (13.1, 13.2, 13.5)."""

@dataclass(frozen=True)
class DemandLimits:
    max_demand_trips: int; max_demand_window_seconds: int
    max_demand_build_seconds: int; max_unroutable_fraction: float

def validate_semantics(req: DemandRequest, index: ZoneIndex, limits: DemandLimits,
                       *, bicycle_enabled: bool) -> list[BuilderIssue]:
    """Pure. Returns every issue found, in check order. The first issue's code is the top-level code."""
```

`ZoneIndex.from_artifacts` parses `zones.taz.xml` with the same element whitelist as geospatial-persistence `parseTaz` (`additional`, `taz`, `tazSource`, `tazSink`), with DTDs and entities refused. If the TAZ source and sink lists differ from the `zones.geojson` properties, the zone set is corrupt, and the build fails with `ZONE_SET_CHECKSUM_MISMATCH`. Both files were verified against the manifest, so this can happen only if the zone set writer has a bug.

Checks run in this order. Each one names its requirement and its path:

| # | Check | Code | Path |
|---|---|---|---|
| 1 | window length is a positive multiple of 3,600 | `VALIDATION_ERROR` | `/timeProfile/timeWindow` (11.8) |
| 2 | window length ≤ `maxDemandWindowSeconds` | `VALIDATION_ERROR` | `/timeProfile/timeWindow` (5.2) |
| 3 | `sliceSeconds` divides the window length | `VALIDATION_ERROR` | `/timeProfile` (11.9) |
| 4 | `startSeconds` and `sliceSeconds` are multiples of 60 | `VALIDATION_ERROR` | `/timeProfile` (SD-2) |
| 5 | `len(sliceShares)` equals the slice count | `VALIDATION_ERROR` | `/timeProfile/sliceShares` (11.9, SD-8) |
| 6 | no share is negative, and \|Σ shares − 1\| ≤ `SLICE_SHARE_SUM_TOLERANCE` | `VALIDATION_ERROR` | `/timeProfile/sliceShares` (11.10) |
| 7 | cell count ≤ zone count² × vehicle class count | `VALIDATION_ERROR` | `/odMatrix` (5.3) |
| 8 | per cell i: origin zone exists, then destination zone exists | `OD_UNKNOWN_ZONE` | `/odMatrix/{i}/originZoneId` or `/destinationZoneId` (11.1) |
| 9 | per cell i: not the same Surrounding_Zone on both ends | `OD_SURROUNDING_SELF_PAIR` | `/odMatrix/{i}` (11.4) |
| 10 | per cell i: `bicycle` only when enabled | `VALIDATION_ERROR`, `INVALID_ENUM` | `/odMatrix/{i}/vehicleClass` (12.2, SD-14) |
| 11 | per input k: zone exists, is SURROUNDING, and `edgeId` ∈ its `gatewayEdgeIds` | `TRAFFIC_INPUT_NOT_GATEWAY` | `/trafficInputs/{k}/edgeId` (11.7) |
| 12 | per cell i with `vehiclesPerHour` > 0 and known zones: the origin has sources | `ZONE_HAS_NO_SOURCE` | `/odMatrix/{i}/originZoneId` (11.5) |
| 13 | same, the destination has sinks | `ZONE_HAS_NO_SINK` | `/odMatrix/{i}/destinationZoneId` (11.6) |
| 14 | Σ Cell_Trip_Total ≤ `maxDemandTrips`, checked only if 1 to 13 found nothing | `DEMAND_TRIP_CAP_EXCEEDED`, `details.totalTrips` | none (5.1) |

Checks 7 to 14 need valid time data. If checks 1 to 6 report an issue, check 14 is skipped, because Cell_Trip_Total is undefined. Checks 12 and 13 are skipped for a cell whose zone is unknown, so one defect never produces a second code. The paths of 8, 11, 12 and 13 are the ones fixed by the shared demand draft fixtures (data-contracts, "Fixture_Suite layout").

### Slice_Allocation (`allocation.py`)

```python
def cell_trip_total(vehicles_per_hour: int, window: TimeWindow) -> int:
    """vph × (end − start) / 3600. Exact, because the window is a multiple of 3600 (11.8)."""

def slice_allocation(total: int, shares: Sequence[float]) -> tuple[int, ...]:
    """Largest-remainder method over exact rationals.
    quota_k = total × Fraction(s_k) / Σ Fraction(s_j)
    n_k = floor(quota_k), then the R = total − Σ n_k units go one each to the slices with
    the largest fractional parts quota_k − n_k, ties broken by lower index."""

def slice_bounds(profile: TimeProfile) -> tuple[tuple[int, int], ...]:
    """Half-open [start + k·slice, start + (k+1)·slice) for each Time_Slice k."""
```

`Fraction(float)` is exact for IEEE doubles, so the result does not depend on floating-point summation order. Because R equals the sum of the fractional parts and each part is below 1, R never exceeds the number of slices with a non-zero fractional part. A slice with share 0 therefore always gets 0 trips. The function rejects `total < 0`, an empty `shares`, a negative share or a zero sum with `ValueError`. Validation has already excluded all of these.

### O-format writer (`odformat.py`)

```python
@dataclass(frozen=True)
class OdFile:
    vehicle_class: VehicleClass
    slice_index: int
    file_name: str              # f"od-{vehicle_class}-{slice_index:03d}.txt"
    content: bytes

def plan_od_files(req: DemandRequest, aliases: Mapping[str, str]) -> tuple[OdFile, ...]:
    """For each class present (VEHICLE_CLASSES order) and each slice, the non-zero
    Slice_Allocation counts of that class's cells. Files with no non-zero count are omitted."""

def write_o_matrix(begin_s: int, end_s: int, rows: Sequence[tuple[str, str, int]]) -> bytes:
    """
    $OR;D2\n
    * From-Time  To-Time\n
    {H}.{MM} {H}.{MM}\n          e.g. 7.15 7.30 ; begin and end are whole minutes (SD-2)
    * Factor\n
    1.00\n
    {origin_alias} {destination_alias} {count}\n   one per row, sorted by (origin, destination)
    """
```

Counts are written as integers. The factor is `1.00` and `od2trips` runs with `--scale 1`, so no fractional amount ever reaches `od2trips` (15.1, R-05). Aliases (SD-3) contain only `[a-z0-9]`, so no row can look like a comment.

### TAZ and vType writers (`zones.py`, `vtypes.py`)

```python
def taz_aliases(zone_ids: Iterable[str]) -> dict[str, str]:     # zoneId → "t0000"…, code-unit order
def write_districts_taz(effective: Mapping[str, EffectiveZone], aliases: Mapping[str, str]) -> bytes:
    """<additional> with one <taz id=alias> per zone in alias order; <tazSource id=edge weight="1.00"/>
    per sorted source, then <tazSink …/> per sorted sink. No comments, no shape, XML-escaped IDs."""

def write_vtypes(classes: Iterable[VehicleClass]) -> bytes:
    """<additional> with one <vType id=c vClass=VTYPE_DEFAULTS[c].vClass length maxSpeed accel decel sigma/>
    per class present, in VEHICLE_CLASSES order. Numbers use repr(float) from VTYPE_DEFAULTS (12.4)."""
```

The districts file implements Requirement 13.5. A Surrounding_Zone lists only its SOURCE or BOTH Traffic_Input edges as `tazSource` and only its SINK or BOTH edges as `tazSink`. Internal_Zones keep the zone set lists. Equal weights mean `od2trips` picks among a zone's edges uniformly, using the seed.

### SUMO invocation (`sumo_tools.py`)

```python
class ToolRunner(Protocol):
    def run(self, tool: Literal["od2trips", "duarouter"], args: Sequence[str], *,
            cwd: Path, deadline: float) -> None: ...      # raises BuilderError

class SubprocessToolRunner:
    """Popen with start_new_session=True, stdout/stderr to files in cwd, wait(timeout=deadline − now).
    On timeout: killpg(SIGKILL), BuilderError(DEMAND_BUILD_TIMEOUT). On non-zero exit:
    BuilderError(DEMAND_TOOL_FAILED, details.tool=tool). Tool output is never read into a message."""

def sumo_version(runner_env: Mapping[str, str]) -> str:
    """Parses 'Version X.Y.Z' from `od2trips --version` and `duarouter --version`. Both must agree
    and match ^[0-9]+\\.[0-9]+\\.[0-9]+, otherwise DEMAND_TOOL_FAILED."""

def od2trips_args(vehicle_class: VehicleClass, od_files: Sequence[str], seed: int) -> list[str]: ...
def duarouter_args(seed: int) -> list[str]: ...
```

`od2trips`, one call per Vehicle_Class present:

```
od2trips --taz-files districts.taz.xml --od-matrix-files od-<c>-000.txt,od-<c>-001.txt,…
  --output-file raw-trips-<c>.xml --vtype <c> --prefix <c>_ --seed <seed> --scale 1
  --spread.uniform true --departlane best --departspeed max --precision 2
  --write-license false --write-metadata false --human-readable-time false
  --no-step-log true --xml-validation never --error-log od2trips-<c>.log
```

- `--seed <seed>` with no `--random` makes edge choice reproducible (2.2).
- `--vtype <c>` sets `type` on every trip of the call (12.5). `--prefix <c>_` keeps IDs unique across calls.
- `--spread.uniform true` spaces departures evenly inside each matrix period, so departures always fall inside their Time_Slice. The smallest spacing is `sliceSeconds / maxDemandTrips` ≥ 60 / 20,000 = 0.003 s. Rounding at `--precision 2` could still round a departure up to the slice end. Property 5 checks this, and if it fails, the canonicalizer is not allowed to repair it: the fix is a higher `--precision` and a generator version bump.
- All paths are relative to the working directory, and the canonicalizer removes the header comment that echoes them.

`duarouter`, one call:

```
duarouter --net-file network.net.xml --route-files trips.trips.xml --additional-files vtypes.add.xml
  --output-file raw-routes.xml --vtype-output discard-vtypes.xml --alternatives-output discard-alt.xml
  --seed <seed> --ignore-errors true --routing-algorithm dijkstra --routing-threads 0
  --weights.random-factor 1 --precision 2 --write-license false --write-metadata false
  --no-step-log true --xml-validation never --error-log duarouter.log
```

- `--seed <seed>` (2.2). `--weights.random-factor 1` and single-threaded routing remove the remaining sources of variation.
- `--ignore-errors true` makes `duarouter` skip a trip it cannot route, instead of aborting the build. This covers no path permitted for the class (14.2) and a depart or arrival edge that does not allow the class (14.3). Skipped trips are counted by the Routability_Checker, and they are absent from the route file (4.4).
- SUMO routers only use edges that allow the vehicle's vClass, which comes from the trip's `type` and `vtypes.add.xml` (14.1). Property 4 checks this independently on every routed truck and trailer.
- `--with-taz` and `--junction-taz` are never passed, so the router keeps the `from` and `to` edges chosen by `od2trips` (13.1 to 13.4).
- `--vtype-output` keeps vTypes out of `routes.rou.xml` (SD-12). The discarded files never leave the working directory.

`TOOL_OPTIONS_SNAPSHOT` is a test fixture with both argument templates. A test fails if the templates change while `__version__` stays the same (SD-11).

### Canonical XML (`canonical_xml.py`)

```python
def canonical_xml(root: Element, *, leading_comment: str | None = None) -> bytes:
    """UTF-8, b'<?xml version="1.0" encoding="UTF-8"?>\\n', LF line ends, 4-space indent,
    one element per line, attributes in source order, values escaped (& < > " '),
    no comments or processing instructions except leading_comment as the root's first child."""

def canonicalize_trips(raw_by_class: Mapping[VehicleClass, bytes], alias_to_zone: Mapping[str, str]) -> bytes:
    """Parse each od2trips output, drop comments, map fromTaz/toTaz aliases to zoneId,
    merge and sort trips by (Decimal(depart), id). Root <routes>."""

def canonicalize_routes(raw: bytes) -> bytes:
    """Parse duarouter output, drop comments, keep <vehicle> elements in duarouter order,
    leading_comment = 'SYNTHETIC_DEMAND: generated, not observed' (7.4)."""
```

Parsing uses `xml.etree.ElementTree` with an expat parser that refuses DTDs. Numbers stay the strings SUMO wrote, because re-formatting them would make the output depend on the canonicalizer's float handling. The canonical form drops everything that can differ between machines or runs: the header comment with the date, host, options and absolute paths, `xsi` schema attributes, and whitespace text. Root attributes are dropped too, and SUMO's schema reference is not needed to load the file (2.3). `vtypes.add.xml` is written directly in canonical form. `trips.trips.xml` is both `duarouter`'s input and the stored artifact, so the routed trips are exactly the stored trips.

### Routability_Checker (`routability.py`)

```python
@dataclass(frozen=True)
class NetGraph:
    edge_classes: Mapping[str, frozenset[str]]                      # edgeId → vClasses allowed by ≥1 lane
    links: Mapping[tuple[str, str], frozenset[str]]                 # (from, to) → vClasses allowed on both lanes of ≥1 connection

def load_net_graph(net_path: Path) -> NetGraph:
    """sumolib.net.readNet(withInternal=False, withPrograms=False) → NetGraph.
    Any parse error raises BuilderError(NETWORK_PARSE_FAILED) (9.6)."""

@dataclass(frozen=True)
class TripRef:   trip_id: str; vehicle_class: VehicleClass; from_edge: str; to_edge: str
@dataclass(frozen=True)
class RoutedVehicle: vehicle_id: str; vehicle_class: VehicleClass; edges: tuple[str, ...]

@dataclass(frozen=True)
class RoutabilityReport:
    requested_trips: int; routed_trips: int; unroutable_trips: int
    by_vehicle_class: Mapping[VehicleClass, ClassCounts]          # all eight keys (PerClassCounts)
    unroutable_trip_ids: tuple[str, ...]                          # sorted, complete, no cap

def check_routability(requested: Sequence[TripRef], routed: Sequence[RoutedVehicle], graph: NetGraph) -> RoutabilityReport:
    """A requested trip is routed iff a vehicle with its ID exists whose route starts at from_edge,
    ends at to_edge, has every edge allowing the class and every consecutive pair linked for the class.
    Everything else is unroutable. requested = routed + unroutable, in total and per class (4.1, 14.4)."""

def check_route_file(route_xml: bytes, net_path: Path) -> RoutabilityReport:
    """Public API for simulation-lifecycle (9.4, 9.5). Requested = the vehicles in the file. Reads only
    the given bytes and network; it holds no S3, DynamoDB or manifest handle, so it cannot modify a revision."""
```

The build uses `check_routability` with the trips of `trips.trips.xml` as `requested` and the vehicles of `routes.rou.xml` as `routed`. A trip that `duarouter` skipped has no vehicle and is unroutable. A vehicle whose route fails a check is also unroutable, and the pipeline removes it from `routes.rou.xml` before the canonical form is written (4.4). This second case is defensive, because a correct `duarouter` never produces it. The vClass of a trip comes from its `type`, which equals its Vehicle_Class (SD-12, 12.5).

### Outcome (`outcome.py`)

```python
def decide_outcome(report: RoutabilityReport, limits: DemandLimits) -> BuilderError | None:
    """routed == 0 → DEMAND_EMPTY;
    unroutable / requested > max_unroutable_fraction or unroutable > MAX_UNROUTABLE_TRIP_IDS
        → DEMAND_UNROUTABLE_THRESHOLD with details {totalTrips: requested, byVehicleClass};
    otherwise None (SD-9, 4.3, 4.6)."""
```

The comparison uses exact rationals: `Fraction(unroutable, requested) > Fraction(str(limit))`. A fraction exactly at the limit therefore passes, as 4.4 ("within") requires.

### Input_Fingerprint and `odInputs` (`fingerprint.py`)

```python
def fingerprint_inputs(req: DemandRequest, *, generator_version: str, sumo_version: str,
                       vtype_defaults_version: str) -> dict[str, Any]:
    """{ networkRevisionId, zoneSetRevisionId,
         trafficInputs: sorted by edgeId, odMatrix: sorted by (originZoneId, destinationZoneId, vehicleClass),
         timeProfile: the applied profile (default included), seed,
         generator: {name: "simtj-demand", version}, sumoVersion, vTypeDefaultsVersion }"""

def input_fingerprint(inputs: Mapping[str, Any]) -> str:
    """'sha256:' + sha256(simtj_contracts.canonical_json(inputs)).hexdigest()  (JCS, data-contracts A-21)"""

def od_inputs_bytes(req: DemandRequest) -> bytes:
    """canonical_json({trafficInputs, odMatrix, timeProfile}) + b'\\n', same sorting (3.5)."""
```

Sorting uses Python string order, which is code-unit order for the ASCII-only `SumoId` and `zones-` IDs. The applied Time_Profile goes into the fingerprint, so a request that omits the profile and one that spells out the default get the same fingerprint. `projectId` and `correlationId` are excluded. Reuse is scoped to the project by the claim item key (SD-5).

### Manifest (`manifest.py`)

```python
def build_manifest(*, demand_revision_id: str, req: DemandRequest, outputs: BuildOutputs,
                   report: RoutabilityReport, keys: DemandKeys, generator_version: str,
                   sumo_version: str, fingerprint: str, correlation_id: str,
                   created_at: str) -> DemandRevisionManifest:
    """Builds the document and runs parse_contract("DemandRevisionManifest") on its wire form (3.6).
    A failure is a builder bug and raises INTERNAL_ERROR."""
```

| Manifest field | Value |
|---|---|
| `generator` | `{ name: "simtj-demand", version: __version__ }` |
| `seed`, `timeWindow` | from the request and the applied profile |
| `tripCount` | `report.routed_trips` (4.5) |
| `artifacts` | `odInputs`, `vtypes`, `trips`, `routes`, each `{ role, s3Key, checksum: "sha256:…", bytes }` over the exact uploaded bytes (3.4) |
| `synthetic`, `dataLabel` | `true`, `SYNTHETIC_DEMAND` (7.1, 7.2) |
| `assumptions` | `method: "ZONES_OD2TRIPS_DUAROUTER"`, `zoneSetRevisionId`, `odTotalsByVehicleClass` (Σ Cell_Trip_Total per class, all eight keys, 3.3), `vTypeDefaultsVersion`, `timeProfile` (applied, 11.11), `sumoVersion` (3.2) |
| `routability` | the report's totals, per-class counts and `unroutableTripIds` (4.2, 14.2) |
| `provenance` | `{ correlationId, inputFingerprint }` (10.2) |

The manifest is serialized as `canonical_json(to_wire(manifest)) + b"\n"`.

### Pipeline (`pipeline.py`)

```python
@dataclass(frozen=True)
class BuildOutputs:
    od_inputs: bytes; vtypes: bytes; trips: bytes; routes: bytes
    report: RoutabilityReport

def build_artifacts(req: DemandRequest, effective: Mapping[str, EffectiveZone], net_path: Path,
                    *, runner: ToolRunner, workdir: Path, deadline: float) -> BuildOutputs:
    """1. aliases, districts.taz.xml, vtypes.add.xml, od-*.txt   (pure writers)
       2. od2trips per class                                     (runner)
       3. canonicalize_trips → trips.trips.xml
       4. duarouter                                              (runner)
       5. check_routability(load_net_graph(net_path)); drop invalid vehicles; canonicalize_routes"""
```

`build_artifacts` takes no store, bucket or clock. The SUMO-calling properties and the fixture rebuild test call it directly. When the total trip count is 0, the orchestrator stops with `DEMAND_EMPTY` before calling `build_artifacts`, so no tool runs on an empty matrix.

### Orchestrator and persistence (`orchestrator.py`, `ports.py`)

```python
class Store(Protocol):            # Projects_Table
    def get_item(self, pk: str, sk: str) -> dict | None: ...
    def update_status(self, pk: str, sk: str, to: str, sources: Sequence[str], set_: dict) -> bool: ...
    def transact_publish(self, pointer: dict, claim: dict, build_update: StatusUpdate) -> PublishResult: ...
    def put_if_absent(self, item: dict) -> bool: ...

class Blobs(Protocol):            # Artifact_Bucket
    def get(self, key: str) -> bytes: ...
    def put_if_absent(self, key: str, body: bytes, content_type: str) -> None: ...   # raises AlreadyExists
    def delete(self, key: str) -> None: ...

def run_build(job: JobInput, deps: Deps) -> BuildResult: ...
def persist(ctx: PersistContext, outputs: BuildOutputs, deps: Deps) -> str: ...      # returns demandRevisionId
```

`run_build` steps, with the Demand_Build guards of geospatial-persistence ("Job status guards"):

1. `blobs.get(INPUT_KEY)`, then `update_status(DBUILD → BUILDING, sources [PENDING])`. A false return means another writer already finished the build, so the task exits 0 and does nothing else.
2. `load_request`. The schema layer runs before any network or zone set artifact is read (1.1).
3. `GetItem ZONESET#<zoneSetRevisionId>` under `PROJECT#<projectId>`. If it is missing or not `READY`, the result is `ZONE_SET_NOT_READY` (1.6). If its `networkRevisionId` differs from the request, the result is `ZONE_SET_NETWORK_MISMATCH` (1.7).
4. `GetItem AREA#<areaId>` with the pointer's `areaId`. The area must be `READY` with `networkRevisionId` equal to the request, otherwise `NETWORK_NOT_READY` (1.3). The request carries no `areaId`, so the zone set pointer has to be read first.
5. Read the zone set manifest, `zones.geojson` and `zones.taz.xml`. Verify each SHA-256 against the manifest, or fail with `ZONE_SET_CHECKSUM_MISMATCH` (1.8).
6. `load_limits`, `apply_default_time_profile`, `validate_semantics`.
7. `sumo_version`, `input_fingerprint`. `GetItem DEMANDFP#<fp>`. If it names a `READY` Demand_Pointer, apply `DBUILD → READY, SET demandRevisionId = <existing>` and stop (6.4).
8. Read the network manifest and `network.net.xml`, and verify the `network` artifact checksum, or fail with `NETWORK_CHECKSUM_MISMATCH` (1.4, 1.5). In local mode, `.net.xml.gz` is decompressed first, because the manifest checksum covers the uncompressed bytes.
9. If Σ Cell_Trip_Total = 0, fail with `DEMAND_EMPTY`. Otherwise `build_artifacts` with `deadline = t0 + maxDemandBuildSeconds − 30 s`. The 30 s reserve lets the builder record a timeout before the state machine's task timeout fires (5.4).
10. `decide_outcome`.
11. `persist` (below).
12. Log `demand.build.completed` with `durationMs` from the injected monotonic clock and `tripCount` (5.6).

Any `BuilderError` in steps 2 to 10 leads to `update_status(DBUILD → FAILED, sources [PENDING, BUILDING], SET failure = to_build_failure(err))` (GP-7). No Demand_Pointer is written for these failures (SD-4, 5.4). Unexpected exceptions become `INTERNAL_ERROR` the same way.

`persist`:

1. `demandRevisionId = "demand-" + ULID.lower()` from the `IdSource` (1.9).
2. `build_manifest` and validate it.
3. Upload `od-inputs.json`, `vtypes.add.xml`, `trips.trips.xml`, `routes.rou.xml`, then `manifest.json`, each with `If-None-Match: *` at the Key_Builder keys `demandOdInputsKey`, `demandVtypesKey`, `demandTripsKey`, `demandRoutesKey` and `demandManifestKey` (6.1, 6.3). Each key is recorded after its upload succeeds.
4. `transact_publish`, one `TransactWriteItems` with three items:
   - `Put DEMAND#<id>`, `status READY`, with `attribute_not_exists(PK)` (6.2)
   - `Put DEMANDFP#<fp>` with `attribute_not_exists(PK)` (SD-5)
   - `Update DBUILD#<demandBuildId>` `SET status = READY, demandRevisionId`, conditioned on `status IN (PENDING, BUILDING)`
5. On a failure in step 3 or 4, delete every recorded key in reverse order, then act on the cause:
   - **The claim item already exists.** Another build of the same inputs won the race. Point the Demand_Build at the winner with `READY`, `SET demandRevisionId = <winner>`. The result is the same as step 7 of `run_build`.
   - **The Demand_Build condition failed.** `demand-build-failure` already marked the build `FAILED`. Stop. Nothing is published.
   - **Anything else.** `put_if_absent(DEMAND#<id>` as `FAILED` with `failure.code = DEMAND_PERSIST_FAILED`, no `GSI1` keys, SD-6). Then `DBUILD → FAILED` with `DEMAND_PERSIST_FAILED`, which is retryable (6.5, 10.5).

A delete that fails is logged with its key (the key contains no secret) and left for the Orphan_Sweeper (X-03). S3 versioning keeps a noncurrent version until the bucket lifecycle expires it.

### Read function (`read.py`)

```python
@dataclass(frozen=True)
class DemandRevisionView:
    demand_revision_id: str; network_revision_id: str; zone_set_revision_id: str
    synthetic: Literal[True]; data_label: Literal["SYNTHETIC_DEMAND"]
    trip_count: int; artifacts: tuple[ArtifactEntry, ...]; routability: Routability
    manifest_checksum: str

def read_demand_revision(project_id: str, demand_revision_id: str, *, store: Store, blobs: Blobs) -> DemandRevisionView:
    """GetItem DEMAND#id (must be READY, else NOT_FOUND); GetObject manifestS3Key; sha256 must equal
    pointer.manifestChecksum (else INTERNAL_ERROR); parse_contract("DemandRevisionManifest")."""
```

The view always carries `synthetic` and `dataLabel` (7.5). The manifest is immutable and its checksum is verified on every read, so every read returns the same artifact checksums (9.3).

### Fargate entrypoint (`task.py`)

The image command `build-demand` runs `python -m simtj_demand.task`. `simulation-agent` adds it to `containers/sumo-runner` (infrastructure-security G-02, X-04 below).

| Variable | Source | Use |
|---|---|---|
| `PROJECT_ID`, `CORRELATION_ID`, `JOB_ID`, `INPUT_KEY` | state machine overrides (IR-010) | `JOB_ID` is the `demandBuildId`. `INPUT_KEY` must equal `demandBuildInputsKey(projectId, demandBuildId)`, otherwise `INTERNAL_ERROR`. |
| `ARTIFACT_BUCKET`, `PROJECTS_TABLE`, `LIMITS_PARAMETER_PREFIX` | task definition environment (X-02) | names only, no secrets |
| `SIMTJ_DEMAND_BICYCLE` | task definition, default unset | SD-14 |
| `AWS_REGION` | Fargate | never hardcoded |

Exit codes:

- **0**: the builder wrote a terminal Demand_Build status (`READY` or `FAILED`), or found the build already terminal.
- **1**: the builder could not write a terminal status, for example because DynamoDB was unreachable. The task fails, and if the state machine treats that as a failure, `demand-build-failure` writes `FAILED`.

`SIGTERM` (task stop or timeout) kills the tool process group and attempts the `FAILED` write with `DEMAND_BUILD_TIMEOUT` within the ECS stop timeout.

The working directory is a fresh `tempfile.mkdtemp()` under the task's ephemeral storage. It is removed in a `finally` block.

### CLI (`cli.py`)

| Command | Purpose |
|---|---|
| `build-local --request <DemandRequest.json> --network <dir> --zone-set <dir> --out <dir> [--demand-revision-id] [--created-at] [--correlation-id]` | Runs `run_build` with filesystem `Blobs`, an in-memory `Store` seeded from the given directories, and no AWS calls. |
| `rebuild-fixture [--check]` | Rebuilds `fixtures/zona-rio/demand/` from its `manifest.json` and `od-inputs.json`, reusing the committed ID, `createdAt` and `correlationId` (SD-13). `--check` compares the result with `CHECKSUMS` and writes nothing. |
| `check-routes --routes <file> --network <file>` | Prints the `RoutabilityReport` as JSON. |

### Logging (`logging.py`)

`log(level, message, **fields)` writes one JSON object per line to stdout. `message` comes from a fixed catalogue, for example `demand.build.started`, `demand.build.completed`, `demand.build.failed`, `demand.tool.finished` and `demand.cleanup.failed`. The allowed fields are a closed set: `correlationId`, `projectId`, `networkRevisionId`, `zoneSetRevisionId`, `demandRevisionId`, `seed`, `step`, `tool`, `durationMs`, `tripCount`, `requestedTrips`, `unroutableTrips`, `errorCode`, `outcome` and `key` (cleanup only). An unknown field raises `ValueError` in tests and is dropped in production (10.4). The logger receives the `correlationId` once and adds it to every line (10.2). If the request has no `correlationId`, the builder generates a UUID v4 and uses it everywhere, including `provenance.correlationId` (10.3).

## Data Models

Shared shapes come from `simtj_contracts`. Nothing below redeclares one: `DemandRequest`, `TimeProfile`, `OdCell`, `TrafficInput`, `ZoneSet`, `ZoneSetManifest`, `NetworkRevisionManifest`, `DemandRevisionManifest`, `DemandBuild`, `PerClassCounts`, `ArtifactEntry`, `ErrorEnvelope`, `VEHICLE_CLASSES`, `VTYPE_DEFAULTS`, `SYNTHETIC_DEMAND`, `ERROR_CODE_TABLE`, `FIELD_ERROR_CODES`, the Contract_Constants, `canonical_json` and the Key_Builder functions. The dataclasses in "Components and Interfaces" are internal to `packages/demand` and never cross a language boundary.

### Projects_Table items written by the builder

| Item | PK | SK | Index keys | Shape | Condition |
|---|---|---|---|---|---|
| Demand_Pointer (READY) | `PROJECT#<projectId>` | `DEMAND#<demandRevisionId>` | `GSI1PK = ZONESET#<zoneSetRevisionId>#DEMANDS`, `GSI1SK = <createdAt>#<demandRevisionId>` (GP-4) | `DemandPointer` (X-01) | `attribute_not_exists(PK)` |
| Demand_Pointer (FAILED) | same | same | none (SD-6) | `DemandPointer` with `failure` | `attribute_not_exists(PK)` |
| Fingerprint claim | `PROJECT#<projectId>` | `DEMANDFP#<inputFingerprint>` | none | internal `{ demandRevisionId, createdAt }` (SD-5) | `attribute_not_exists(PK)` |
| Demand_Build | `PROJECT#<projectId>` | `DBUILD#<demandBuildId>` | — | `DemandBuild` | status guards of GP-7 |

`DemandPointer`, proposed to `data-contracts` (geospatial-persistence X-03 assigns its ownership to this spec):

```text
DemandPointer (doc): schemaVersion, demandRevisionId, projectId, networkRevisionId, zoneSetRevisionId,
  demandBuildId, inputFingerprint (Sha256), status: READY | FAILED,
  synthetic: true, dataLabel: "SYNTHETIC_DEMAND", correlationId (UUID), createdAt,
  manifestS3Key?, manifestChecksum?   (iff READY)
  failure? { code: ErrorCode }        (iff FAILED)
```

Every item is a few hundred bytes. The OD_Matrix, routes and Unroutable_Trip IDs live only in S3 (6.6). A unit test serializes a maximal pointer and asserts it is below `MAX_METADATA_ITEM_BYTES`.

### Artifact_Bucket objects

| Key builder | File | Content | Content-Type |
|---|---|---|---|
| `demandOdInputsKey` | `od-inputs.json` | `od_inputs_bytes(req)` | `application/json` |
| `demandVtypesKey` | `vtypes.add.xml` | `write_vtypes` | `application/xml` |
| `demandTripsKey` | `trips.trips.xml` | `canonicalize_trips` | `application/xml` |
| `demandRoutesKey` | `routes.rou.xml` | `canonicalize_routes` | `application/xml` |
| `demandManifestKey` | `manifest.json` | canonical `DemandRevisionManifest` | `application/json` |

All keys are under `projects/{projectId}/demand/{demandRevisionId}/`. The builder reads `demandBuildInputsKey`, the zone set keys under `projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}/`, `networkManifestKey` and `networkNetXmlKey`, all from the Key_Builder.

### Intermediate files (working directory only)

| File | Writer | Notes |
|---|---|---|
| `districts.taz.xml` | `write_districts_taz` | effective sources and sinks with aliases |
| `od-<class>-<kkk>.txt` | `write_o_matrix` | non-zero counts of one class and slice |
| `raw-trips-<class>.xml`, `raw-routes.xml` | SUMO | canonicalized, never uploaded |
| `discard-vtypes.xml`, `discard-alt.xml`, `*.log` | SUMO | never uploaded, never logged |

### Zona_Rio_Demand_Fixture (`fixtures/zona-rio/demand/`)

```
fixtures/zona-rio/demand/
├── README.md          fixed IDs, "SYNTHETIC_DEMAND: generated, not observed", rebuild command
├── od-inputs.json
├── vtypes.add.xml
├── trips.trips.xml
├── routes.rou.xml
├── manifest.json      demand-fixture-zona-rio-v1, net-fixture-zona-rio-v1, zones-fixture-zona-rio-v1
└── CHECKSUMS          "sha256:<hex>  <file>" per line, all five files, sorted by file name (SD-13)
```

- IDs: `projectId` `prj-fixture-zona-rio`, `demandRevisionId` `demand-fixture-zona-rio-v1`, seed `42`, and the default Time_Profile (A-07).
- OD content (8.3):
  - Internal_Zone → Internal_Zone `passenger` cells
  - Zona Centro → Internal_Zone `passenger`
  - Internal_Zone → Otay `truck`
  - Otay → San Ysidro / El Chaparral `passenger` and `truck`, which is the Through_Traffic cell
  - Gateway_Edges come from the committed zone fixture
- Size: the total is kept to about 300 trips, a hypothesis of about 150 KB of routes. The size is measured at the first build and must stay below 1 MB (8.4). A test asserts this.
- `CHECKSUMS` is a separate file from geospatial-persistence's `SHA256SUMS`, which must exclude `demand/` the same way it excludes `zones/` (X-06).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Properties 1 to 7 are the seven `FOR ALL` criteria of the requirements (2.7, 2.8, 11.12, 14.5, 15.2, 15.3, 15.4). Properties 8 to 15 cover pure logic that example tests would cover poorly. Properties 1, 2, 4, 5 and 7 run real `od2trips` and `duarouter` from the pinned `eclipse-sumo` wheel against the committed Zona Río network. They are called **SUMO properties** below. All others are pure or use in-memory fakes.

**Shared generator for the SUMO properties** (`testing/strategies.py`, `sumo_demand_cases()`):

- `seed`: 0 to 2,147,483,647.
- `networkRevisionId`: `net-fixture-zona-rio-v1`.
- Zone_Set: 1 to `MAX_ZONES` Zones, at least one Internal_Zone. Internal_Zones get random non-empty subsets of the fixture network's edges as sources and sinks. Surrounding_Zones get Gateway_Edges drawn from the boundary candidates: the fixture zone set's gateway edges plus `sumolib` fringe edges, computed once per session. Every Zone has at least one source or sink.
- Traffic_Inputs: a random direction per gateway edge.
- Time_Profile: a window of 3,600 or 7,200 s (≤ `maxDemandWindowSeconds`), `startSeconds` a multiple of 60, `sliceSeconds` a multiple of 60 dividing the window with at most 8 slices, and non-negative shares normalized to sum 1.
- OD_Matrix: at most 12 non-zero cells over at most 3 Vehicle_Classes (never `bus` or `bicycle`). Cells are valid under checks 1 to 14.
- Trip count: Σ Cell_Trip_Total from 1 to `PBT_SUMO_MAX_TRIPS` = 40.

This is a subset of the requirement bounds, chosen to keep CI time down (see "CI runtime"). The upper bound `maxDemandTrips` is covered by Property 6 and the trip cap examples, which call no tool.

### Property 1: Same request, byte-identical artifacts

*For any* case from `sumo_demand_cases()`, calling `build_artifacts` twice in fresh working directories returns `vtypes`, `trips` and `routes` bytes that are identical. Their `sha256:` checksums are therefore equal.

Targets `build_artifacts`.

**Validates: Requirements 2.1, 2.7**

### Property 2: Each manifest records its own seed, and every checksum matches the uploaded bytes

*For any* case from `sumo_demand_cases()` and any second seed different from the first, running `run_build` on both requests with real tools and in-memory `Store` and `Blobs` gives two manifests that satisfy all of the following:

- each records the `seed` of its own request
- every `artifacts[k].checksum` equals `sha256:` of the bytes stored at `artifacts[k].s3Key`, and `bytes` equals their length
- `tripCount` equals `routability.routedTrips`
- `synthetic` is `true` and `dataLabel` is `SYNTHETIC_DEMAND`
- the two Input_Fingerprints differ

Targets `run_build` and `build_manifest`.

**Validates: Requirements 2.8, 3.4, 4.5, 7.1, 7.2**

### Property 3: One injected defect yields its own code, and no tool runs

*For any* valid `DemandRequest` and `ZoneIndex` from the pure generator `valid_demand_cases()`, and any one defect from {unknown origin or destination Zone, negative `vehiclesPerHour`, fractional `vehiclesPerHour`, `bus` OD_Cell, Surrounding_Zone self-pair, `sliceShares` not summing to 1 within 0.0001}, injected at a random cell, `run_build` with in-memory fakes and a `RecordingToolRunner` behaves as follows:

- it ends with the Demand_Build `FAILED`, with the expected code from this table:

  | Defect | Code | Path |
  |---|---|---|
  | unknown Zone | `OD_UNKNOWN_ZONE` | `/odMatrix/{i}/originZoneId` or `/destinationZoneId` |
  | negative or fractional `vehiclesPerHour` | `VALIDATION_ERROR` | `/odMatrix/{i}/vehiclesPerHour` |
  | `bus` | `OD_BUS_NOT_ALLOWED` | `/odMatrix/{i}/vehicleClass` |
  | Surrounding_Zone self-pair | `OD_SURROUNDING_SELF_PAIR` | `/odMatrix/{i}` |
  | shares not summing to 1 | `VALIDATION_ERROR` | `/timeProfile/sliceShares` |

- the expected path is among the field errors
- the runner recorded zero calls
- the fake `Blobs` holds no object under `projects/*/demand/`

Targets `load_request` and `validate_semantics` through `run_build`.

**Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.10, 11.12**

### Property 4: Routed trucks and trailers use only edges that allow their class

*For any* case from `sumo_demand_cases()` in which at least one cell is `truck` or `trailer`, every vehicle of type `truck` or `trailer` in the resulting `routes.rou.xml` has a route in which every edge has at least one lane that allows that vClass. The check uses `sumolib` `Edge.allows` on the fixture network directly, not `NetGraph`, so the oracle does not share code with the Routability_Checker.

The generator weights `truck` and `trailer` so that at least half of the cases contain one.

Targets `build_artifacts` (`duarouter` invocation).

**Validates: Requirements 14.1, 14.5**

### Property 5: Trips per OD_Cell and Time_Slice equal the Slice_Allocation

*For any* case from `sumo_demand_cases()`, any OD_Cell and any Time_Slice k, the number of trips in `trips.trips.xml` with that cell's `fromTaz`, `toTaz` and `type`, and a `depart` in `[start + k·slice, start + (k+1)·slice)`, equals `slice_allocation(cell_trip_total(cell), shares)[k]`.

The test also re-checks two bounds with independent `Fraction` arithmetic: each count differs from the Cell_Trip_Total multiplied by the normalized share by less than 1, and the counts of a cell sum to its Cell_Trip_Total. No trip in the file belongs to a key outside the OD_Matrix.

Targets `plan_od_files`, `od2trips` and `canonicalize_trips` through `build_artifacts`.

**Validates: Requirements 12.5, 15.1, 15.2**

### Property 6: Slice_Allocation sums exactly and stays within 1 of each quota

*For any* integer `total` from 0 to `maxDemandTrips` (default 20,000) and any list of 1 to `MAX_TIME_SLICES` non-negative shares with a positive sum (normalized or not), `slice_allocation(total, shares)` satisfies all of the following:

- it returns `len(shares)` non-negative integers
- the integers sum to `total`
- each `n_k` satisfies `|n_k − total·s_k/Σs| < 1`
- every slice with `s_k = 0` gets `n_k = 0`
- when two slices have equal fractional parts and only one of them gets a remainder unit, it is the one with the lower index

Targets `slice_allocation`.

**Validates: Requirements 15.3**

### Property 7: Every trip starts and ends on its Zones' edges

*For any* case from `sumo_demand_cases()`, every trip in `trips.trips.xml` satisfies two conditions:

- its `from` edge is in the `sources` of `effective_zones(...)[fromTaz]`, which for a Surrounding_Zone are its SOURCE or BOTH Traffic_Input edges
- its `to` edge is in the `sinks` of `effective_zones(...)[toTaz]`, which for a Surrounding_Zone are its SINK or BOTH edges

The oracle recomputes the sets from the generated Zone_Set and Traffic_Inputs, not from `districts.taz.xml`.

Targets `write_districts_taz`, `od2trips` and the alias mapping in `canonicalize_trips`.

**Validates: Requirements 13.1, 13.2, 13.3, 13.4, 15.4**

### Property 8: The Input_Fingerprint ignores ordering and sees every input

*For any* valid request from `valid_demand_cases()`, the following hold:

- Shuffling the OD_Cells, shuffling the Traffic_Inputs and re-ordering object keys in the raw JSON leave `input_fingerprint` and `od_inputs_bytes` unchanged.
- Changing exactly one of `seed`, one `vehiclesPerHour`, one share, one Traffic_Input direction, `zoneSetRevisionId`, `networkRevisionId`, `generator_version`, `sumo_version` or `vtype_defaults_version` changes the fingerprint.
- A request that omits the Time_Profile and one that spells out `DEFAULT_TIME_PROFILE` have equal fingerprints.
- Parsing `od_inputs_bytes` back and combining it with the manifest fields reproduces the same fingerprint.

Targets `fingerprint_inputs`, `input_fingerprint` and `od_inputs_bytes`.

**Validates: Requirements 2.4, 2.5, 3.5, 11.11**

### Property 9: The Routability_Checker never loses a trip

*For any* generated `NetGraph` (2 to 30 edges with random per-class permissions and links), any requested trips over its edges, and any routed vehicle list (a random subset of the trips, some with valid routes, some with broken links, banned edges or wrong endpoints, plus vehicles with IDs that were never requested), `check_routability` satisfies all of the following:

- `requested_trips = routed_trips + unroutable_trips`, in total and for every one of the eight classes
- `unroutable_trip_ids` is exactly the set of requested IDs without a valid route, sorted and complete
- a trip with a valid route is never counted as unroutable

Targets `check_routability`.

**Validates: Requirements 4.1, 4.4, 9.5, 14.2, 14.3, 14.4**

### Property 10: The outcome gate applies the limits exactly

*For any* `RoutabilityReport` that satisfies Property 9's sums, and any `maxUnroutableFraction` in [0, 1], `decide_outcome` returns one of three results:

- `DEMAND_EMPTY` when `routed_trips = 0`
- otherwise `DEMAND_UNROUTABLE_THRESHOLD`, with `details.totalTrips = requested_trips` and the per-class counts, when `unroutable/requested > limit` (exact rationals) or `unroutable > MAX_UNROUTABLE_TRIP_IDS`
- `None` in every other case, including a fraction exactly equal to the limit

Targets `decide_outcome`.

**Validates: Requirements 4.3, 4.4, 4.6**

### Property 11: Persistence publishes everything or nothing

*For any* sequence of 1 to 5 builds drawn from `valid_demand_cases()` (with repeats, so some share an Input_Fingerprint), with a fake `build_artifacts` that returns deterministic bytes, and any injected failure point among the five uploads, the transaction, the cleanup deletes, or a concurrent claim by another build, the in-memory store and bucket end in a state where all of the following hold:

- every `READY` Demand_Pointer has all five objects, with the checksums its manifest lists, and a claim item naming it
- no object exists under a `demandRevisionId` without a `READY` pointer, unless its cleanup delete was the injected failure and it was logged
- builds with equal fingerprints share one `demandRevisionId`, and later builds wrote no object
- no stored object is ever overwritten
- every failed persistence left a `FAILED` Demand_Pointer without `GSI1` keys and a Demand_Build `FAILED` with `DEMAND_PERSIST_FAILED`, unless the claim race was lost, in which case the Demand_Build is `READY` with the winner's ID
- no Demand_Build moved from `FAILED` or `READY` to another status

Targets `persist` and `run_build`.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 9.2, 10.5**

### Property 12: Canonical XML is independent of machine-specific content

*For any* generated SUMO-like XML tree (nested elements, attributes with XML-special characters, whitespace text), any header comment with a random date, host and absolute path, any interleaved comments and processing instructions, and any `xsi` root attributes, the following hold:

- `canonical_xml` of the decorated tree equals `canonical_xml` of the bare tree
- `canonical_xml` is idempotent: parsing its output and canonicalizing again gives the same bytes
- the output contains no comment other than the optional leading comment
- for `canonicalize_routes`, the first child of the root is the comment `SYNTHETIC_DEMAND: generated, not observed`

Targets `canonical_xml` and `canonicalize_routes`.

**Validates: Requirements 2.3, 7.4**

### Property 13: The O-format plan holds exactly the integer Slice_Allocation counts

*For any* valid request from `valid_demand_cases()` (Σ trips up to `maxDemandTrips`), parsing every `OdFile` from `plan_od_files` with the test-only parser `parse_o_matrix` gives the following:

- every amount is an integer ≥ 1
- each file's time line equals its slice bounds in `H.MM`
- the summed amounts per (origin alias, destination alias, class, slice) equal `slice_allocation` for that cell
- the per-class totals over all files equal `odTotalsByVehicleClass` computed as Σ Cell_Trip_Total of that class's cells
- `write_o_matrix` followed by `parse_o_matrix` round-trips the rows

Targets `plan_od_files`, `write_o_matrix` and the manifest's OD totals.

**Validates: Requirements 3.3, 15.1**

### Property 14: The districts file narrows Surrounding_Zones to their marked inputs

*For any* generated `ZoneIndex` and Traffic_Inputs, parsing `write_districts_taz(effective_zones(index, inputs), aliases)` with `sumolib` gives the following for each alias:

- Internal_Zones have exactly the zone set's sources and sinks
- Surrounding_Zones have, as `tazSource`, exactly the SOURCE or BOTH inputs of that zone, and, as `tazSink`, exactly the SINK or BOTH inputs
- `taz_aliases` is a bijection that is stable under input order

Targets `effective_zones`, `taz_aliases` and `write_districts_taz`.

**Validates: Requirements 13.5**

### Property 15: The vTypes file matches the versioned defaults table

*For any* non-empty subset of the seven MVP Vehicle_Classes, parsing `write_vtypes(subset)` gives exactly one `vType` per class in the subset, in `VEHICLE_CLASSES` order. Each has `id` equal to the class name, `vClass` equal to `VTYPE_DEFAULTS[c].vClass`, and `length`, `maxSpeed`, `accel`, `decel` and `sigma` that parse to the table's floats. Equal subsets give identical bytes.

Targets `write_vtypes`.

**Validates: Requirements 12.4**

## Error Handling

### Codes raised by the builder

All codes are members of `ERROR_CODES`. HTTP status and `retryable` come from `ERROR_CODE_TABLE`. The builder never overrides them (data-contracts RF-15).

| Stage | Condition | Code | Retryable | Demand_Pointer |
|---|---|---|---|---|
| schema | contract failure | `VALIDATION_ERROR`, `UNSUPPORTED_SCHEMA_VERSION` | no | none |
| schema | only `bus` cells are wrong | `OD_BUS_NOT_ALLOWED` (SD-7) | no | none |
| preconditions | zone set missing or not READY | `ZONE_SET_NOT_READY` | no | none |
| preconditions | zone set on another network | `ZONE_SET_NETWORK_MISMATCH` | no | none |
| preconditions | area not READY or on another network | `NETWORK_NOT_READY` | yes | none |
| preconditions | zone set artifact checksum or TAZ/GeoJSON mismatch | `ZONE_SET_CHECKSUM_MISMATCH` | no | none |
| preconditions | network artifact checksum | `NETWORK_CHECKSUM_MISMATCH` | no | none |
| semantics | checks 1 to 13 | the check's code | no | none |
| semantics | check 14 | `DEMAND_TRIP_CAP_EXCEEDED`, `details.totalTrips` | no | none |
| generation | Σ trips = 0 or `routedTrips` = 0 | `DEMAND_EMPTY` | no | none |
| generation | deadline reached, or `SIGTERM` | `DEMAND_BUILD_TIMEOUT` | yes | none (5.4) |
| generation | tool exit ≠ 0, or unparsable SUMO version | `DEMAND_TOOL_FAILED`, `details.tool` | no | none |
| generation | network unreadable by `sumolib` | `NETWORK_PARSE_FAILED` | no | none |
| outcome | threshold | `DEMAND_UNROUTABLE_THRESHOLD`, `details.totalTrips`, `details.byVehicleClass` | no | none |
| persistence | upload or transaction failure | `DEMAND_PERSIST_FAILED` | yes | `FAILED` (10.5) |
| any | unexpected exception, invalid manifest, bad `INPUT_KEY` | `INTERNAL_ERROR` | no | `FAILED` only if an ID was assigned |

Messages come from a fixed catalogue in `errors.py`, so the message for `DEMAND_TOOL_FAILED` names the tool and nothing else (5.5). Tool stdout, stderr and log files stay in the working directory, which is deleted. The Demand_Build `failure` holds `{ code, message, retryable, details? }`. A synchronous caller, such as the CLI, gets the same data as an `ErrorEnvelope` with `correlationId` (10.1).

### Failure paths outside the builder

- **The task crashes or is killed before writing a terminal status.** The state machine's `Catch States.ALL` invokes `demand-build-failure`, which writes `FAILED` with `DEMAND_BUILD_TIMEOUT` or `INTERNAL_ERROR` under the guard `PENDING, BUILDING` (GP-15). A builder that already wrote a terminal status makes that guarded update a no-op.
- **The container exits non-zero but the state machine reports success** (see research). The Demand_Build would stay `BUILDING`. X-02 asks infrastructure-security to add a Choice state on the container exit code that routes to the failure Lambda. Until then, an alarm on Demand_Builds that stay `BUILDING` longer than the task timeout is the backstop.
- **Cleanup fails.** The stranded objects are logged with `demand.cleanup.failed` and their keys. No pointer references them. X-03 asks the Orphan_Sweeper to cover the `demand` prefix.
- **A retry after `DEMAND_PERSIST_FAILED` or `DEMAND_BUILD_TIMEOUT`.** The client creates a new Demand_Build. Its fingerprint either finds the earlier `READY` revision through the claim item or builds again under a new ID. A failed Demand_Build is never restarted.

## Testing Strategy

PBT applies to this spec's pure core (allocation, validation, writers, canonicalization, fingerprint, routability accounting, the outcome gate, persistence ordering over fakes) and to the determinism and conservation behavior of the SUMO pipeline. AWS behavior, the Fargate task and Step Functions stay example-based, fixture-based or environment-dependent (`testing.md`).

### Property tests

- Library: Hypothesis under pytest, never reimplemented. Each property has exactly one test named `test_property_<n>_<slug>`. Its docstring carries `Feature: synthetic-demand, Property <n>: <title>` and `Validates: Requirements X.Y`.
- Budget: 100 examples per property, from the root `conftest.py` profiles (`local`, and `ci` with `derandomize=True` and `database=None`). Tests pass no `max_examples` override.
- SUMO properties need `deadline=None`, because one example takes well over Hypothesis's default 200 ms deadline. The root profiles do not set it, and per-test overrides are forbidden. X-07 asks repo-scaffold to add `deadline=None` to both root profiles.
- The SUMO properties carry `@pytest.mark.sumo`. They run in the normal `uv run pytest` and are never skipped. CI may run the marker in its own parallel job (X-07). Each needs `od2trips` and `duarouter` on `PATH`, which the `eclipse-sumo` dev dependency provides. A missing tool fails the test, never skips it.
- A shrunk counterexample is committed as a regular example test once it is fixed.

### CI runtime of the SUMO properties

| Property | Builds per example | Builds per run (100 examples) |
|---|---|---|
| 1 | 2 | 200 |
| 2 | 2 | 200 |
| 4 | 1 | 100 |
| 5 | 1 | 100 |
| 7 | 1 | 100 |
| **Total** | | **700** |

One build is at most 3 `od2trips` calls on a matrix of at most 40 trips, plus one `duarouter` call that loads the Zona Río network. The hypothesis, until measured, is that `duarouter` network loading dominates at about 0.3 to 1 s per call on a CI runner, which gives roughly 4 to 12 minutes for 700 builds. Ways to keep this down:

- **Small trip counts.** `PBT_SUMO_MAX_TRIPS` = 40 and at most 3 classes per example bound the `od2trips` work and the route file size.
- **One parsed graph.** The Zona Río `NetGraph` and the boundary candidates are built once per session (a pytest session fixture). `load_net_graph` inside `build_artifacts` accepts a pre-parsed graph through an optional argument, so only `duarouter` reloads the network.
- **No fixture copy per example.** The network is decompressed once per session to a temp file, which all examples read.
- **Isolated parallel job.** The `sumo` marker can run alongside the rest of the suite.

The first implementation PR records the measured per-build time, the total wall time of each SUMO property and the runner type. If the total exceeds 15 minutes, the response is to narrow the generator further (fewer zones, shorter windows) or to make the `sumo` job parallel. The budget stays at 100.

### Example and edge-case tests (pytest, per requirement)

Each requirement gets the `testing.md` minimum: one happy path, one invalid input asserting the documented code, and one fixture-based boundary test. These include:

- **Demand draft fixtures** (`packages/contracts/fixtures/demand-drafts/*`). The schema layer gives the `schema` expectation, and the full builder path gives the `builder` expectation, including the SD-7 promotion for `od-bus` and the SD-8 path for `slice-count-mismatch`.
- **Bounds.** `seed` −1, 0, 2,147,483,647 and 2,147,483,648. Window 3,599, 3,600, 7,200 and 10,800. Σ trips at `maxDemandTrips` and one more (5.1, with `RecordingToolRunner` asserting zero calls). Cell count at zones² × classes and one more (5.3).
- **Preconditions** on the in-memory store: `NETWORK_NOT_READY`, `ZONE_SET_NOT_READY` (absent and foreign), `ZONE_SET_NETWORK_MISMATCH`, `ZONE_SET_CHECKSUM_MISMATCH` and `NETWORK_CHECKSUM_MISMATCH`. Each asserts that no `demand/` object exists and, for 1.1, that the read log holds only `INPUT_KEY`.
- **Tools.**
  - A fake runner that blocks past the deadline gives `DEMAND_BUILD_TIMEOUT`, `retryable` true and no Demand_Pointer.
  - A real `SubprocessToolRunner` running a tiny script that sleeps confirms that the process group is killed.
  - A runner that exits 3 gives `DEMAND_TOOL_FAILED` with `details.tool`, and the message contains no tool output.
  - `TOOL_OPTIONS_SNAPSHOT` checks the argument templates against `__version__`.
- **Lane permissions.** A small hand-written network fixture under `packages/demand/src/simtj_demand/testdata/`, with a `disallow="truck trailer"` corridor and a truck-banned depart edge, gives the expected Unroutable_Trip IDs (14.2, 14.3).
- **Routability_Checker.** An unparsable network gives `NETWORK_PARSE_FAILED` (9.6). A test calls `check_route_file` and asserts the fake store and bucket are unchanged (9.4).
- **Read function.** It returns `synthetic` and `dataLabel` (7.5) and the same checksums on repeated reads (9.3). A tampered manifest gives `INTERNAL_ERROR`.
- **Logging.** All output of the suite is captured and fails on presigned-URL markers (`X-Amz-Signature`), OD values from the request fixtures, tool output markers (`Eclipse SUMO`) or any field outside the closed set (10.4). Other tests cover `demand.build.completed` with `durationMs` and `tripCount` (5.6), and correlation ID propagation and generation (10.2, 10.3).
- **Synthetic label inputs.** `synthetic: false` gives `/synthetic`, and `vTypes` gives `/vTypes` (7.3, 12.6). The CLI flags `--synthetic` and `--observed` are rejected.
- **Bicycle off and on** (12.2, SD-14).
- **Pointer size.** A maximal Demand_Pointer is below `MAX_METADATA_ITEM_BYTES` (6.6).

### Fixture tests (real SUMO)

- **Two-process rebuild** (2.6). `subprocess.run([sys.executable, "-m", "simtj_demand.cli", "build-local", …])` runs twice into two temporary directories from the fixture inputs. The test asserts equal checksums for every artifact.
- **Fixture rebuild** (8.5, 8.6). `rebuild-fixture --check` must report every checksum equal to `CHECKSUMS`. On a difference, the test fails and prints `role`, the expected value and the actual value.
- **Fixture content** (8.1 to 8.4). All six files exist. The manifest validates against the contract and names the fixture network and zone set. `od-inputs.json` holds an Internal_Zone origin, a Surrounding_Zone with Gateway_Edges, a Through_Traffic cell, and `passenger` and `truck` cells. The total size is below 1 MB.

### Integration (environment-dependent, labelled)

These tests need credentials. They have the local fixture alternatives above and do not run in the default CI job:

- one build in `dev` through `POST /demand-builds`, checking the Demand_Build `READY`, the five objects and the pointer
- a repeated request returning the same `demandRevisionId` (6.4)
- an S3 `If-None-Match` rejection of an existing key (6.3)
- a forced task kill reaching `demand-build-failure`, which records whether a non-zero exit fails `runTask.sync` (X-02)

### Static checks

- `ruff check` and `ruff format`.
- A test asserts that the pure core modules import nothing from `boto3`, `subprocess`, `os.environ`, `time` or `datetime`.
- A test asserts that `build_artifacts` and `run_build` have no parameter named after a patch set or scenario version (9.1).

### Definition of done evidence

The PR reports:

- the SUMO version of the wheel and of the image
- the measured per-build time and the total time of each SUMO property
- the fixture size
- the fixture rebuild output
- the property test seeds of the CI run

Anything not run, such as the cloud integration tests, is listed with its blocker.

## Cross-spec gaps found

| ID | Owner | Gap | Proposed resolution |
|---|---|---|---|
| X-01 | `data-contracts` | No `DemandPointer` contract (geospatial-persistence X-03 assigns it to this spec). No contract for `od-inputs.json`, which TypeScript reads through the `odInputs` artifact route. `DemandBuild.failure.details.byVehicleClass` has no fixed shape (DC-10). There is no demand draft case for SD-2. | Add `DemandPointer` as in Data Models, and `DemandOdInputs { schemaVersion, trafficInputs, odMatrix, timeProfile }`. Fix `details` as `{ totalTrips?: int, byVehicleClass?: PerClassCounts<{ requestedTrips, routedTrips, unroutableTrips }>, tool? }`. Add a `slice-not-minute-aligned` draft case. |
| X-02 | `infrastructure-security` (IR-010 amendment) | The `demand-build` task role lacks `s3:DeleteObject` on `demand` for cleanup (6.5). The task definition environment names are not fixed. The DemandBuild machine does not check the container exit code. | Add `DeleteObject` → `projects/*/demand/*` for the `demand-build` task. Set `ARTIFACT_BUCKET`, `PROJECTS_TABLE`, `LIMITS_PARAMETER_PREFIX`. Add a Choice on `$.Containers[0].ExitCode` ≠ 0 → `demand-build-failure`. `Query` on projects is no longer needed (SD-5). |
| X-03 | `geospatial-persistence` / `infrastructure-security` (IR-011) | The Orphan_Sweeper does not cover `projects/*/demand/*`, so objects left by a failed cleanup are never removed. | Sweep `demand/` objects that no Demand_Pointer references and that are older than the task timeout plus 300 s. Add `DeleteObject` on `demand` to `orphan-sweeper`. |
| X-04 | `simulation-lifecycle` (infra G-02) | The image needs the `build-demand` entrypoint → `python -m simtj_demand.task`, plus `simtj_demand` and `simtj_contracts`, and a SUMO version equal to the CI `eclipse-sumo` pin. Runs must load `vtypes.add.xml` before `routes.rou.xml` (SD-12). Candidate checks call `check_route_file`. | `simulation-agent` adds the entrypoint and the run-time load order. |
| X-05 | `data-contracts` (optional) | The fixed tool options (SD-11) are visible only through `generator.version`. | Optionally add `assumptions.toolOptions` (a bounded string list). |
| X-06 | `geospatial-persistence` | The `fixtures/zona-rio/SHA256SUMS` rule covers every file except `zones/`. `demand/` has its own `CHECKSUMS`. The Projects_Table layout lacks the `DEMANDFP#` claim item, and does not state that `FAILED` Demand_Pointers carry no `GSI1` keys. | Exclude `demand/` from `SHA256SUMS`. Add both rows to the item table (same owner, `geo-agent`). |
| X-07 | `repo-scaffold` / `infra-agent` (root manifests) | Hypothesis profiles have no `deadline=None`. There is no registered `sumo` pytest marker. `packages/demand` needs the runtime dependencies `sumolib`, `boto3` and `python-ulid` and a relock. | One serialized root-manifest PR: `deadline=None` in both profiles, a `markers = ["sumo: runs od2trips/duarouter"]` entry, and an optional parallel CI job for `-m sumo`. |
| X-08 | `2d-editor` | `validateDemandDraft` must reject slice boundaries that are not whole minutes (SD-2), or the editor will accept drafts that the builder rejects. | Adopt the X-01 draft case. |
| X-09 | Requirements text | 5.4 ("write no Demand_Pointer") and 10.5 ("record a FAILED pointer") are reconciled by SD-4. 11.9 names `/timeProfile` for a share-count mismatch (SD-8). 11.3 needs the SD-7 promotion rule. SD-2 adds a rejection rule. 7.3's "mark volumes as observed" has no field in the contract, so any such field is rejected at its own path, and `/synthetic` applies only to `synthetic`. | One-line amendments made by the orchestrator. |

## Risks and Mitigations

| ID | Risk | Mitigation |
|---|---|---|
| R-05 | `od2trips` rounds fractional amounts randomly, so trip counts drift from the OD_Matrix. | Only integer Slice_Allocation counts reach `od2trips`, with factor `1.00` and `--scale 1` (15.1). Properties 5, 6 and 13 check conservation before and after the tool. If a SUMO upgrade changes how integer amounts are expanded, Property 5 fails on the first CI run with the new wheel. |
| R-A | The SUMO properties make CI slow. | Small trip counts, one parsed graph per session, the `sumo` marker job, and measured numbers reported in the PR (see "CI runtime"). The budget is never lowered below 100. |
| R-B | The `eclipse-sumo` wheel used in CI and the SUMO build in the ARM64 image differ in version or behavior, so CI checksums do not predict production checksums. | `sumoVersion` is part of the Input_Fingerprint and the manifest. X-04 pins both to one version. The fixture rebuild test runs in the image build job too, once `simulation-agent` adds that job. |
| R-C | SUMO's routing differs between x86_64 (CI) and ARM64 (Fargate), because of floating-point edge costs, even at one version. | Checksums are compared only between builds on the same architecture. The fixture rebuild in the ARM64 image job (R-B) measures whether `CHECKSUMS` hold across architectures. If not, the fixture records the architecture it was built on, and gate G2 is claimed only for that architecture. |
| R-D | `--precision 2` rounds a departure up to the slice end, which breaks Property 5. | `--spread.uniform` keeps spacing ≥ 0.003 s under the default limits. Property 5 detects it. The fix is a higher precision and a generator version bump, never a repair inside the canonicalizer. |
| R-E | SD-2 rejects Time_Profiles that the requirements allow. | Only sub-minute boundaries are affected, and A-07's 15-minute slices are not. The Amitran fallback (SD-1) removes the rule if the user prefers it. |
| R-F | A builder crash with exit code ≠ 0 is not seen by `runTask.sync`, so a Demand_Build stays `BUILDING`. | The builder writes terminal statuses itself. X-02 adds an exit-code Choice. An alarm watches `BUILDING` age. |
| R-G | Through_Traffic between two Surrounding_Zones with gateways on the same side of a small study area is often unroutable, and that pushes builds over `maxUnroutableFraction`. | Per-class counts and IDs in `failure.details` let the Scenario Admin fix the gateway links. The threshold default (0.02) is a hypothesis that is measured on the fixture. |
| R-H | Two builds with the same fingerprint race, and the loser's uploads are stranded if its cleanup also fails. | The claim item makes publishing exclusive (SD-5, Property 11). Stranded objects are logged and swept (X-03). |
