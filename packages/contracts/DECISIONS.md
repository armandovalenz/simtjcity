# Decision register — @simtj/contracts and simtj-contracts

This file records the contract decisions made while building `data-contracts`:
the resolved cross-document ambiguities (D-04, D-05, `baseNetworkRevisionId`,
`VERSION#v000001`, the `run.stage` status pair) and the design decisions DC-1 to
DC-24. Each entry states what was chosen, the alternative that lost, and — where
it changes a shape — the compatibility class under the policy below. The glossary
"Known contract ambiguities" items point here (Requirement 19.9, 19.10).

## Compatibility policy (Requirement 18.5)

Every Contract starts at `schemaVersion` `1.0.0`. The reader rule and the bump
rule, which every "compatibility" note below refers to:

- A reader accepts a document with the **same MAJOR** and a **MINOR ≤** its own,
  if the document is otherwise valid (18.3). A **different MAJOR**, or the same
  MAJOR with a **higher MINOR**, is rejected with `UNSUPPORTED_SCHEMA_VERSION`
  (18.4).
- **MINOR bump** — allowed only for **adding an optional field or an enum member**.
- **MAJOR bump** — required for **removing, renaming or retyping a field, or
  tightening a bound** (making a looser bound stricter). Loosening a bound is a
  MINOR change; tightening it is a MAJOR change.
- Earlier valid fixtures stay under `fixtures/valid/<contract>/<version>/` and the
  current reader keeps accepting them within the same MAJOR (18.6). Every version
  change is logged in `CHANGELOG.md` with its reason (18.7).

## Resolved ambiguities

These resolve the glossary's "Known contract ambiguities" and the
`docs/DATA_MODEL.md` / `docs/CONTRACT_EXAMPLES.md` disagreements the requirements
call out. Confirmed by the user as A-15.

### D-04 — Scenario version field name on a run

**Chosen.** A run, a result manifest, and any contract that *references* a
scenario version use `scenarioVersionId`. `versionId` is used **only** as the
primary key field *inside* the `ScenarioVersion` entity itself (19.3). The S3 key
string is unchanged; only the Key_Builder parameter name follows (DC-13).

**Losing alternative.** `docs/DATA_MODEL.md` used `versionId` on `SimulationRun`;
`docs/CONTRACT_EXAMPLES.md` used `scenarioVersionId`. Keeping the bare `versionId`
on a run would read ambiguously against the key field of `ScenarioVersion` and
contradict 19.3. `docs/DATA_MODEL.md` is corrected in this PR.

**Compatibility.** Establishes the field name at `1.0.0`; no prior shipped
version to migrate.

### D-05 — Scenario version id format

**Chosen.** A scenario version id is `v` followed by **exactly 6 digits**, from
`v000001` to `v999999`. `v000000` is rejected (RF-27). A bare `v000001` names a
version only *within one scenario*, so contracts that carry one also carry the
owning `scenarioId` (for example `CreatePlanningRequest`). The DynamoDB sort key
is `VERSION#v000001`.

**Losing alternative.** `docs/DATA_MODEL.md` showed both
`SCENARIO#id/VERSION#000001` and `"versionId":"v002"` — mixed padding and an
inconsistent prefix. A short, variable-width form (`v002`) loses stable
lexical/numeric ordering and the fixed-width sort key.

**Compatibility.** Establishes the format at `1.0.0`.

### `baseNetworkRevisionId` on the patch set (Requirement 19.6)

**Chosen.** The `PatchSet` document carries `baseNetworkRevisionId`, tying the
patch set to the exact network revision its operations were authored against. The
patch set example in `docs/DATA_MODEL.md` uses `baseNetworkRevisionId` and
`schemaVersion` `1.0.0`.

**Losing alternative.** Leaving the base revision implicit (inferred from the
scenario) would let a patch set apply against a drifted network with no
mechanical check. Stable IDs are scoped to a network revision, so the patch set
must name it.

**Compatibility.** Required field at `1.0.0`; adding it later would have been a
MAJOR bump.

### `VERSION#v000001` sort key (Requirement 19.7)

**Chosen.** `scenarioVersionSortKey(versionId)` returns `VERSION#v000001` — the
`VERSION#` prefix joined to the 6-digit id. `docs/DATA_MODEL.md` changes the
scenario version sort key to this form.

**Losing alternative.** The old `VERSION#000001` (no `v`) split the id form
between the sort key and the field value, so the same version read two different
ways. One form, with the `v`, keeps the sort key equal to the id it encodes.

**Compatibility.** Key encoding fixed at `1.0.0`.

### `run.stage` status pair (Assumptions A-05)

**Chosen.** The `RunEvent` union member `run.stage` carries `fromStatus` and
`toStatus`, both run-lifecycle values, and the pair must be in the exported run
transition table or the event is rejected (RF-09, 11.4). The free-text `stage`
field is dropped from `run.progress`.

**Losing alternative.** `docs/CONTRACT_EXAMPLES.md` showed
`"stage":"SIMULATING"` on progress — a value that is not a run lifecycle state,
so it could never be validated against the transition table. Finer sub-steps
inside `RUNNING`, if ever wanted, are a later optional `subStage` enum (a MINOR
bump), not free text.

**Compatibility.** `run.stage` shape fixed at `1.0.0`. A future `subStage` enum
member on top of it would be a MINOR bump.

## Design decisions (DC-1 to DC-25)

Transcribed from `design.md` "Decisions and defaults". Each is the chosen default
followed by the losing alternative; compatibility notes are given where the
decision sets or constrains a wire shape.

### DC-1 — `packages/contracts/python` is the fifth uv workspace member

**Chosen.** Distribution `simtj-contracts`, import package `simtj_contracts`,
`src/` layout. The root `pyproject.toml` gains the member, the workspace source,
the root dependency and the `testpaths` entry in a one-commit change owned by
`infra-agent`, merging with or before this PR.

**Losing alternative.** A vendored copy per Python consumer avoids touching root
manifests but makes drift between agents certain.

### DC-2 — Builder failure codes of `synthetic-demand`

**Chosen.** `DEMAND_*` builder codes are added to `ERROR_CODES` with the statuses
in the error-code table; `DEMAND_PERSIST_FAILED` is retryable, following
`synthetic-demand` Requirement 7 criterion 5. Requirement 6 criteria 2 and 8 now
list these codes with the same statuses and retryability.

**Losing alternative.** Leaving them out blocks `synthetic-demand`, because
`DemandBuild.failure.code` only accepts `ErrorEnvelope` codes (24.28). (The A-18
recommendation that only the timeout be retryable also lost.)

**Compatibility.** Adding an enum member to the error-code set is a MINOR change.

### DC-3 — `MAX_TELEMETRY_VEHICLES` = 200

**Chosen.** 200, not 300. One telemetry vehicle serializes to about 259 bytes
with `vehicleId` at `MAX_SUMO_ID_LENGTH` (128) and full-precision doubles, so 300
would reach about 78 KB and break the 65,536-byte MQTT payload limit of 11.8; 200
fit in about 52 KB. Requirement 20 criterion 1 now says 200, and the 11.8 size
test still measures the real byte count.

**Losing alternative.** Keep 300 and add a shorter telemetry-only `vehicleId`
bound of 64 characters (about 58 KB), which contradicts 19.4.

**Compatibility.** Lowering this bound later would be a MAJOR change; raising it
(back toward 300) is a MINOR change.

### DC-4 — `StudyArea.boundary` is an Axis_Aligned_Box

**Chosen.** Exactly 5 positions (RF-11b), under D-14. A 1,000-vertex polygon
would exceed the 32 KB metadata limit of 1.9.

**Losing alternative.** A general Polygon would need the boundary moved out of
DynamoDB into S3 only.

**Compatibility.** Widening to a general polygon later is a MAJOR change (retype
of `boundary`).

### DC-5 — Study area status values

**Chosen.** `PENDING`, `PREPARING`, `VALIDATING`, `READY`, `FAILED` — the values
of the producer (`geo-agent`). `networkRevisionId` is required exactly when
`status` is `READY`; an optional `failure` object (`code`, `reasons[]`) is
required exactly when `status` is `FAILED`.

**Losing alternative.** The A-11 values (`CREATED`, `IMPORTING`,
`BUILDING_NETWORK`, …) have no producer.

**Compatibility.** Adding a status value later is a MINOR change.

### DC-6 — `ScenarioVersion.status` is a single value `READY`

**Chosen.** One value, `READY`. A version is written only after mechanical
validation, so no other state exists. `docs/CONTRACT_EXAMPLES.md` changes from
`VALIDATED`.

**Losing alternative.** `VALIDATED` matched the old example but has no consumer.

**Compatibility.** Adding a state later is a MINOR bump.

### DC-7 — `Run.createdBy` added

**Chosen.** Added as the creator UUID (`sub`). `authorize()` needs
`isRunCreator` for Scenario Runner on `run.cancel`, which the handler cannot
compute without the creator on the run.

**Losing alternative.** Storing the creator on a separate item adds a read to
every cancel.

**Compatibility.** Required field at `1.0.0`; adding it after ship would be a
MAJOR bump.

### DC-8 — `admin.limits` and `admin.fallbackFlag` grants

**Chosen.** `ALLOW` for `simtj-admin`, `DENY` for every other Role, matching
"via deploy only" in `docs/ACCESS_CONTROL.md`.

**Losing alternative.** `DENY` for every Role is stricter but makes the matrix
claim, falsely, that Admin cannot change limits.

### DC-9 — `schemaVersion` only on document contracts

**Chosen.** Only contracts written to S3 or DynamoDB, or published to MQTT, carry
`schemaVersion`. API request bodies, `ErrorEnvelope`, `AllowlistUser` and
embedded shapes do not. `DemandRequest` is stored as `inputs.json` in S3, so it
gains `schemaVersion`.

**Losing alternative.** Requiring `schemaVersion` in every browser request body
adds friction and conflicts with "exactly" in 23.26 and 24.31.

### DC-10 — `DemandBuild.failure.details`

**Chosen.** An optional strict object `{ totalTrips?, byVehicleClass?, tool? }`
for the counts and tool name that `synthetic-demand` puts "in the error details".

**Losing alternative.** Without it, `synthetic-demand` must push the counts into
`message`, which is free text.

**Compatibility.** Adding more optional detail fields later is a MINOR change.

### DC-11 — Extra network revision keys

**Chosen.** Added to the Key_Builder and `docs/DATA_MODEL.md`:
`conversion-settings.json`, `id-mapping.json`, `network-id-index.json` and
`feature-index.json` under the network revision prefix.
`NetworkRevisionManifest.idMappingS3Key` (3.7) needs the `id-mapping.json` key in
any case.

**Losing alternative.** Leaving them out makes `geo-agent` assemble keys by hand,
which Requirement 22 forbids.

### DC-12 — `candidateId` format

**Chosen.** `^[a-z0-9][a-z0-9-]{0,47}$` with no prefix, scoped to its proposal.

**Losing alternative.** A `cand-` prefix would be one more global prefix for a
local key.

**Compatibility.** Format fixed at `1.0.0`.

### DC-13 — Key_Builder parameter name for a scenario version

**Chosen.** `scenarioVersionId`, following D-04. `docs/DATA_MODEL.md`
placeholders change from `{versionId}` to `{scenarioVersionId}`. The S3 key
string itself does not change.

**Losing alternative.** Keeping `{versionId}` in the layout would contradict 19.3.

### DC-14 — Order of checks in `checkReportAgainstComparison`

**Chosen.** `comparisonId`, then `comparisonKind`, then `comparable`, then
findings in report order. The first failing check is returned, so a report
written for a different comparison is reported as a wrong ID, not as a list of
mismatched numbers (15.5, 15.8).

**Losing alternative.** Checking `comparisonKind` last would report value
mismatches for a report written against a different comparison kind, hiding the
real cause.

### DC-15 — What `outcome` is compared against

**Chosen.** The stored `delta`, by exact sign, with `-0` equal to `0` in both
languages (13.9). `outcome` is not derived from a recomputed `candidate -
baseline`, because RF-06 already ties `delta` to that difference within a
tolerance. A tolerance band around 0 is excluded by 13.9.

**Losing alternative.** Deriving the sign from `candidate - baseline` could
disagree with `delta` for values inside the RF-06 tolerance, giving two "true"
outcomes for one entry.

### DC-16 — Named derived constants for arithmetic bounds

**Chosen.** `MAX_COMPARISON_PARTICIPANTS` = `MAX_COMPARISON_RUNS + 1` (5) for
`provenance`, `demandTotals` and `evidenceRunIds`, and `MAX_CURSOR_LENGTH`
(2,048) for `nextCursor`. Requirement 20 criterion 2 forbids inline numeric
bounds, and the schema walk needs a constant name on every `maxItems` and
`maxLength`.

**Losing alternative.** Reusing `MAX_ARN_LENGTH` for the cursor would share one
name between two unrelated limits.

### DC-17 — Timestamp to Epoch_Seconds conversion

**Chosen.** Integer civil-date arithmetic (days-from-civil) over the fields the
`UtcTimestamp` pattern captures, written once in TS and once in Python, with no
`Date`, `datetime` or clock. Epoch seconds are `floor(epochMillis / 1000)`
(26.11). Chronology (26.10) compares epoch milliseconds, not strings, because
`…:00.500Z` sorts before `…:00Z` as text. A date the pattern allows but the
calendar does not (R-07) maps to the same number in both languages.

**Losing alternative.** `Date.parse` and `datetime.fromisoformat` disagree on
such dates (Python raises, JavaScript does not), which would break the 26.19
parity property.

### DC-18 — Absent `Project.deleting` has no schema default

**Chosen.** The field is optional in Zod and Pydantic with no `.default(false)`,
so a stored project without it round-trips without it (1.6, 17.5). Readers call
`isProjectDeleting(project)` / `is_project_deleting(project)`, which return true
only for `deleting === true`.

**Losing alternative.** A schema default would insert `deleting: false` on parse
and break the byte-exact round trip of every stored `Project`.

### DC-19 — DynamoDB key functions live in the Key_Builder

**Chosen.** Same module and argument validation as the S3 builders, different
return type: `projectDeletionRecordKey` returns `{ PK, SK }` and
`projectItemsPartitionValue` returns a string. Both are in the `keys.jsonl.gz`
parity corpus and Property 26, but not in `parseKey` or Property 28 (22.6
inverts S3 keys only). The package exports no GSI or attribute name; those stay
with `infrastructure-security` (A-26).

**Losing alternative.** A separate `dynamo-keys.ts` module would split the 22.4
argument checks across two places.

### DC-20 — Paths when several deletion-record rules fail together

**Chosen.** Each criterion reports on its own, with at most one issue each: RF-33
emits up to three issues (26.7–26.9) and RF-34 up to two (26.10, 26.11). Paths
compare as sets, so two issues at `/finishedAt` count as one path, and both the
26.18 accept/reject parity and the 26.19 path-set parity hold for any combination
the generator draws.

**Losing alternative.** Stopping at the first failing rule would make the
reported path depend on check order, which both languages would then have to copy
exactly.

### DC-21 — String_Length counts Unicode code points

**Chosen.** No new length validator on either side. String_Length is defined only
for Well_Formed_Strings; a string with an unpaired surrogate is rejected before
any length bound applies (DC-24). For Well_Formed_Strings the pinned Zod 4.6.7
`$ZodCheckMinLength` / `$ZodCheckMaxLength` count code points
(`util.codePointLength`), Pydantic `min_length` / `max_length` count Python `str`
code points, and JSON Schema `minLength` / `maxLength` count code points by
definition — the three already agree, so the generated schemas are used as-is and
the adapters map native errors to `TOO_SHORT` / `TOO_LONG`. Regression is guarded
by Properties 57 and 58, the two 20.11 `ErrorEnvelope.message` fixtures and one
Zod unit example test (300 🚦 accepted by `max(500)`, 500 ASCII + 🚦 rejected).

**Losing alternative.** Counting UTF-16 code units in both languages — the
earlier form of decision 1A — rested on a wrong task 4.3 report and would have
needed a custom Python check plus a refinement on every bounded Zod string.

### DC-22 — Generator config and the list-to-tuple before-validator

**Chosen.** Approved as built. `ContractModel` keeps a `mode="before"` validator
that turns a JSON array into a `tuple` only where the field annotation contains
`tuple[...]`; it changes only the container, and a value of the wrong length or
shape passes through unchanged so Pydantic reports its usual error. The
`datamodel-code-generator` 0.87.0 flags and their reasons are recorded in
`python/pyproject.toml`. R-02 is confirmed for 0.87.0: it honours `discriminator`
and `generate.ts` fails if a bundle union comes out without `Field(discriminator=…)`.
**Addendum (too-short tuples):** `to_contract_issues` collapses Pydantic's per-index
`missing` errors on a tuple into one `TOO_FEW_ITEMS` at the tuple's path, matching
Zod's single `too_small`; too-long tuples already agree as `TOO_MANY_ITEMS`.

**Losing alternative.** Validating only through `model_validate_json` accepts
arrays for tuples but bypasses `load_json` and its JS number semantics (R-11).
Emitting `list[...]` loses the fixed length that `prefixItems` states.

### DC-23 — Bound fixtures too large to commit become recipes

**Chosen.** When a serialized bound fixture exceeds `MAX_COMMITTED_FIXTURE_BYTES`
(262,144 bytes), the generator commits `bound-<CONSTANT>.recipe.json` plus the
normal `.expected.json` instead of the document. The recipe is materialized
deterministically by both fixture runners from a shared growth-rule registry,
checked against its SHA-256, then asserted like any other invalid fixture.
`MAX_COMMITTED_FIXTURE_BYTES` is a tooling constant, not a Contract_Constant, so
it is not in `BOUNDS`, `constants.py` or `py/constants.json`.

**Losing alternative.** Committing the full documents (a
`MAX_FRAMES_PER_TRAJECTORY_CHUNK` + 1 chunk is several MB) breaks the R-08 corpus
budget and makes fixture diffs unreadable; generating them at test time with no
committed recipe leaves `check:generated` nothing to compare and lets the two
languages build different documents unnoticed.

### DC-24 — Contract strings are Well_Formed_Strings

**Chosen.** Every Contract string field rejects an unpaired surrogate at the
field's path with field code `INVALID_TYPE` and no other issue there, at any
length, in both languages. In TS a `contractString()` helper in
`primitives/bounded.ts` applies `s.isWellFormed()` as the first, aborting check,
and every string primitive starts from it; a source check fails if any module
outside `primitives/bounded.ts` calls Zod's `string()`. Closed-value strings
(`z.literal`, `z.enum`, discriminator tags) and object keys are handled by one
shared `FIELD_CODE_RULES` row and the Python adapter's `string_unicode` mapping.
In Python, pydantic-core reports `string_unicode` for every constrained `str` and
`Literal`; `generate.ts` fails (`GEN-STR`) if `models.py` contains a bare `str`.
`toErrorEnvelope` / `to_error_envelope` replace unpaired surrogates in `message`
and `fieldErrors[].path` with U+FFFD so an envelope always passes its own schema.
A known, accepted residual: when a non-well-formed key shares an object with other
defects, Zod reports every issue while Python reports only the key issue — both
reject with `VALIDATION_ERROR`, only the path sets differ, and generators never
draw that combination outside the paired example tests.

**Losing alternative.** Accepting lone surrogates in Zod (counting each as 1 code
point), the earlier form of 20.10, lets a document pass the TS boundary that
Python, the fingerprint (`canonicalize` / `rfc8785` both throw on a lone
surrogate) and UTF-8 storage cannot handle. Stripping or replacing them on parse
would break the byte-exact round trip (1.6, 17.5).

### DC-25 — geospatial-persistence gaps X-01 to X-06

`geospatial-persistence` listed six gaps in its design ("Cross-spec gaps found").
All six are closed in one contracts change, before 1.0.0 ships, so no document
`schemaVersion` moves. The shapes follow that design's "Data Models" section.

**X-01.** `ZONE_TOO_MANY_EDGES`, `OUTSIDE_FIXTURE_BOUNDARY` and `AREA_TOO_LARGE`
join `FIELD_ERROR_CODES` (15 to 18 codes), each with a fixed message and
`retryable: false`. They are field codes under `VALIDATION_ERROR`, not top-level
codes.

**X-02.** `Scenario` gains required `networkRevisionId` and `createdBy` (a
Cognito `sub`, an audit field only; access is by membership).

**X-03.** New request bodies `CreateStudyAreaRequest` (`boundary` is a general
`Polygon`, so a non-rectangle is reported at `/boundary`, not
`/boundary/coordinates/0`), `CreateScenarioRequest`, `CreateMembershipRequest`
and `ApproveCandidateRequest` (exactly `{ expectedHeadVersionId }`). New views
`FixtureBoundaryResponse`, `DemandPointerView` (`synthetic: true` and
`dataLabel: SYNTHETIC_DEMAND` are literals) and `PresignedArtifact`. New document
`ZoneSetPointer` (`status` is the single value `READY`). New `PageQuery`,
`ZoneSetQuery` and `PageResponse` plus the `pageResponseSchema(item)` factory.
`limit` is bounded by `MAX_PAGE_LIMIT` (100); a route with a lower ceiling (50 for
projects, 60 for allowlist users) applies it in the handler. Query strings arrive
as text, so converting `limit=20` to the number 20 is the HTTP pipeline's job.
`DemandPointer` (the stored item) was not defined here; only its view was. It was
added later by DC-27 (synthetic-demand gap X-01).

`CreateMembershipRequest` is **RF-36**: both keys are optional in the shape and
exactly one must be present. Neither present gives `INVARIANT_VIOLATED` at
`/userSub` and `/email`; both present gives one at `/email`.

**X-04.** `MAX_REQUEST_BODY_BYTES` = 2,097,152, a Contract_Constant that bounds
no schema field (like `MIN_SIGNAL_CYCLE_SECONDS`). Measured with the max-size
builders in `src/api/api-contracts.test.ts` (Node 24, UTF-8 JSON bytes): a
`CreateZoneSetRequest` of 40 zones with 1,000 full-precision positions each and
no gateway edges is 1,622,382 bytes (77% of the ceiling); a
`CreateDemandBuildRequest` with 12,800 OD cells is 1,348,982 bytes (64%). Adding
2,000 twelve-character gateway edge IDs to every zone gives 2,742,431 bytes, which
does not fit, and a test pins that. The ceiling therefore covers the sizing basis
of the design but not every body the field bounds would allow; an oversize body
gets `PAYLOAD_TOO_LARGE` (413) before it is parsed.

**X-05.** `AllowlistUser.userStatus` is required and is one of the Cognito
`UserStatusType` values (`USER_STATUSES`). `ROLE_CONFLICT` (409, not retryable)
was already in `ERROR_CODES`.

**X-06.** New documents `ConversionSettings`, `IdMapping` and `FeatureIndex`.
`IdMapping` edges and junctions are discriminated on `provenance`: `INHERITED`
needs at least one OSM id, `GENERATED` needs a `reason`. `RoadsFeatureCollection`
stays owned by `@simtj/geospatial` (GP-25).

New Contract_Constants (all †, starting values): `MAX_REQUEST_BODY_BYTES`,
`MAX_STUDY_AREA_KM2` (10), `MAX_PRESIGNED_URL_LENGTH` (4,096), `MAX_PAGE_LIMIT`
(100), `MAX_NETCONVERT_OPTIONS` (2 x `MAX_ARTIFACTS`), `MAX_TRANSIT_ROUTE_TYPES`
(1), `MAX_EDGE_SHARE` (1), `MAX_OSM_IDS_PER_FEATURE` (1,000),
`MAX_POLYLINE_POSITIONS` (1,000), `MAX_GRID_AXIS_CELLS` (2,000),
`MAX_FEATURE_INDEX_CELLS` (100,000) and `MAX_FEATURES_PER_CELL` (1,000).

**Not enforced by `FeatureIndex`.** Bbox ordering (`min < max`), cell index ranges
and cell order are not contract rules. Each would need a matching Python
refinement to keep TS/Python parity, and the Pydantic tuple type does not enforce
`BboxWgs84`'s ordering today either. The reader treats an out-of-range index as
an invalid index. Likewise `ConversionSettings` does not enforce that
`transitRouteHeadwaySources` and `excludedTransitRoutes` are sorted; sorting is a
producer rule that keeps the bytes deterministic.

**Fixture criteria.** The `criteria` numbers in the new invalid fixtures refer to
the requirements of `geospatial-persistence`, not to Requirements 2 to 15 of this
spec, because these contracts are specified there. A criterion number is not a
unique key across the two specs. The coverage test only requires the Req 2 to 15
list to be covered, so a coincidence cannot hide a gap.

**Losing alternatives.** A union of two strict objects for
`CreateMembershipRequest` (the design sketch `{ userSub } | { email }`) gives one
root `INVALID_TYPE` in Zod but one issue per branch in Pydantic, so the path sets
differ between languages. A required `userStatus` default of `UNKNOWN` would hide
a producer that forgot the field.

### DC-26 — `StudyArea.failure` bounds are sized to fit one metadata item

Each field of `StudyArea.failure` was bounded, but the item as a whole was not:
50 reasons x 500 characters x 100 ids of 128 characters exceeds
`MAX_METADATA_ITEM_BYTES` (32,768), so a FAILED study area could be valid yet
unwritable (found by the `services/api` item-size test). Decision: tighten the
per-field caps so the worst case provably fits. TypeScript and Python agree
because both are generated from the one constant table.

| Constant | Before | After |
|---|---|---|
| `MAX_FAILURE_REASONS` | 50 | 5 |
| `MAX_REASON_IDS` | 100 | 16 |
| `MAX_FAILURE_REASON_LENGTH` (new; replaces `MAX_TEXT_ITEM_LENGTH` for `reason`) | 500 | 100 |

Worst case, measured in `sizes-and-lifecycle.test.ts`: reason text, name and S3 key
made of control characters (6 bytes each once JSON-escaped), every id 128 quote
characters (2 bytes each escaped), and a 64-character code: **31,147 bytes** of
32,768. No `schemaVersion` moves: 1.0.0 is unreleased (after release, a bound
tightening is MAJOR). **Losing alternative:** a serialized-size refinement; it
needs a byte count both languages reproduce exactly (escaping rules differ),
whereas per-field caps are checked identically.

### DC-27 — synthetic-demand gap X-01: `DemandPointer`, `DemandOdInputs`, `PerClassCounts`

Closes the contract half of `synthetic-demand` X-01.

- **`DemandPointer`** (new document, `schemaVersion` 1.0.0). Fields as in the
  `synthetic-demand` design: `demandRevisionId`, `projectId`, `networkRevisionId`,
  `zoneSetRevisionId`, `demandBuildId`, `inputFingerprint`, `status`
  (`READY` | `FAILED`), `synthetic: true`, `dataLabel: SYNTHETIC_DEMAND`,
  `correlationId`, `createdAt`. `manifestS3Key` and `manifestChecksum` are present
  exactly when `READY`; `failure { code }` exactly when `FAILED`. Violations are
  `INVARIANT_VIOLATED` at each field's own path (same family as RF-22). Index keys
  (`PK`, `SK`, `GSI1*`, `ProjectItemsPK`) are not part of the contract and are
  stripped before parsing. `DemandPointerView` is a separate view and is unchanged.
  Item size is pinned by a test against `MAX_METADATA_ITEM_BYTES`.
- **`DemandOdInputs`** (new document, 1.0.0): `schemaVersion`, `trafficInputs`,
  `odMatrix`, `timeProfile`. It reuses `TrafficInput`, `OdCell` and `TimeProfile`
  and the same draft refinements (RF-19, RF-20, RF-21, at the same paths as
  `DemandRequest`). `timeProfile` is **required** (the file records the applied
  profile). It adds `schemaVersion` to the `{trafficInputs, odMatrix, timeProfile}`
  object the design sketches for `od_inputs_bytes`, because every stored document
  carries one (DC-9); `synthetic-demand` must emit it.
- **`PerClassCounts`** is registered as an embedded Contract. It already existed
  as a schema (DC-10) and is unchanged. **Note for `synthetic-demand`:** the design
  text for X-01 sketches `details.byVehicleClass` as per-class
  `{ requestedTrips, routedTrips, unroutableTrips }`; the contract keeps DC-10's
  per-class integer counts, because changing it would retype a published field
  (MAJOR). The full per-class breakdown lives in the manifest `routability`
  (`PerClassRoutability`). If the builder needs the richer shape in `details`, that
  is a separate contracts PR.
- **Out of scope here:** the demand draft cases `od-bus`, `od-bus-mixed` and
  `slice-not-minute-aligned` already exist in `fixtures/demand-drafts/`.
- No `schemaVersion` of an existing contract moves; adding contracts is not a
  change to a published version. The Python top level now re-exports `parse_contract`,
  `load_json` and the demand constants. `canonical_json` is deliberately **not**
  re-exported there: a function of that name would shadow the
  `simtj_contracts.canonical_json` submodule attribute; use
  `from simtj_contracts.canonical_json import canonical_json`.

## Known follow-up / documented debt (owned elsewhere)

These are not decisions of this spec; they are deliberate, owned gaps recorded so
they cannot grow silently or be forgotten. Each is enforced by
`src/fixtures-coverage.test.ts`, which asserts the set of uncovered items equals
exactly this list — a new gap fails the suite, and closing one forces the list to
shrink. Each needs its own serialized contract-change PR by the owning family.

- **Rejection criteria 2.2, 2.3, 2.4, 2.6, 7.5** — no `.expected.json` tags these
  yet. 2.2–2.4/2.6 are geo-primitive position/polygon/bbox rejections owned by
  the geo-primitive family; 7.5 is owned by its contract family. Tracked in
  `UNTAGGED_REJECTION_CRITERIA`.
- **Refinements RF-11c, RF-27** — no invalid fixture tags the BboxWgs84
  `min < max` rule or the `VersionId` not-`v000000` rule. Owned by the
  geo-primitive and scenario-version families. Tracked in `UNTAGGED_REFINEMENTS`.
  (RF-11 and RF-11b were paid down by DC-25 fixtures.)
- **`EvaluationFinding` has no standalone valid fixture** — its only valid
  instances live inside the `EvaluationReport` fixtures. Owned by the AI
  evaluation contract family. Tracked in `CONTRACTS_WITHOUT_VALID_FIXTURE`.

### DC-28 — Demand draft fixtures: a Surrounding_Zone's role comes only from `trafficInputs`

**Chosen.** Under D-14 (`synthetic-demand` design 13.5, semantics checks 12 and
13) a SURROUNDING zone is a source or sink only through marked Traffic_Inputs;
its zone-set `sourceEdgeIds` / `sinkEdgeIds` do not count. The shared draft
fixtures had `trafficInputs: []` and relied on those lists, so the Demand_Builder
reported `ZONE_HAS_NO_SOURCE` for `valid` and `zone-has-no-sink`. The fixtures
were wrong, not the spec. Changed (zone sets and `expected.json` untouched):

- `valid/request.json`: `trafficInputs` = `gw-1` SOURCE and `gw-2` SINK, both for
  `zone-otay` (it is origin and destination in the OD matrix).
- `zone-has-no-sink/request.json`: `gw-1` SOURCE for `zone-otay` only, so the
  failure is the INTERNAL `zone-dst` having no sink.
- `zone-has-no-source/request.json`: `gw-2` SINK for `zone-otay`, so the failure
  is only the INTERNAL `zone-src` having no source (already passing; made
  explicit and symmetric).

**Losing alternative.** Letting the builder fall back to a SURROUNDING zone's
zone-set lists would contradict D-14 and 13.5.

**Compatibility.** Fixture-only; no schema change, no `schemaVersion` move. The
fixtures are read identically by TypeScript and Python.

### DC-29 — web-shell-auth gaps G-1 and G-2: page contracts and the `PRECOMPUTED` label

`web-shell-auth` listed contract gaps in its design (gap table, "Consumed
contracts"). A check of the registry found `CreateMembershipRequest`
(`src/api/requests.ts`, RF-36) and `ROLE_CONFLICT` (409, non-retryable, in
`ERROR_CODES`) already present, so they are not touched. What was missing:

**G-1.** `ProjectPage` and `AllowlistUserPage` are registered `view` contracts,
built with `pageResponseSchema(ProjectSchema)` and
`pageResponseSchema(AllowlistUserSchema)`: exactly `items` (0 to
`MAX_PAGE_LIMIT`) and `nextCursor` (a `CursorSchema` string or `null`). The routes
apply their own ceilings (50 projects, 60 users) in the handler, as DC-25 says, so
the contract bound stays `MAX_PAGE_LIMIT`. `GET …/members` keeps using
`ProjectMemberListResponse` (bound `MAX_MEMBERS_PAGE`). Neither page has
`schemaVersion` (DC-9). In Python, `ProjectPage` is the generated model and
`AllowlistUserPage` re-applies RF-26 to each item, reported at
`/items/{k}/email`. **Losing alternative:** registering the generic
`PageResponse`; an envelope that accepts any item defeats the strict-object rule
(DC-9, see `src/api/page.ts`).

**G-2.** `PRECOMPUTED = 'PRECOMPUTED'` joins `SIMULATED` and `SYNTHETIC_DEMAND` in
`constants/labels.ts`, with the same constant in `_generated/constants.py`,
`py/constants.json` and the parity test. It is **not** added to `DATA_LABELS`:
that set is what every `ResultManifest` and `ComparisonResult` must carry
(Requirement 10.10), and only seeded fallback runs carry `PRECOMPUTED`. Adding it
would reject every ordinary run. Whether a seeded run record's `labels` field
admits it is the Fallback_Seeder's contract, to be decided with
infrastructure-security when that record is specified.

**Compatibility.** Additive: new names and one new constant, no field changed, no
`schemaVersion` moves.

**G-3 (`AMBIGUOUS_EMAIL`).** `web-shell-auth` 18.14 and `geospatial-persistence`
22.8 name `AMBIGUOUS_EMAIL` as a `fieldErrors` code on `/email` under a top-level
`VALIDATION_ERROR` (HTTP 400) when `POST /projects/{projectId}/members` finds more
than one user for the email. It joins `FIELD_ERROR_CODES` (18 to 19 codes), so it
enters `FIELD_ERROR_ENTRY_CODES`, with `retryable: false` and the fixed message
"More than one user has this email."; it is not a top-level `ERROR_CODE`. The UI
copy of 18.14 is the Members_Page's own. `services/api` currently emits `DUPLICATE`
in its place (`AMBIGUOUS_EMAIL_FIELD_CODE`); it should switch to the real code.
Additive: the `ErrorEnvelope` field-code enum gains one member, no `schemaVersion`
moves.
### DC-30 — simulation-lifecycle gaps X-01, A-03, A-13
Closes the contract half of `simulation-lifecycle` X-01, A-03 and A-13. All changes
are additive or land before 1.0.0 ships (the DC-26 precedent), so no `schemaVersion`
moves.
- **New documents** (1.0.0): `RunInputManifest`, `CandidateIdMap`, `UnroutableTrips`,
  `RunnerFailureReport`. **New view:** `RunResultsView`. Shapes follow the design's
  Data Models table. Decisions inside them:
  - `RunInputManifest.artifacts` has the seven roles `network`, `networkManifest`,
    `roads`, `patchSet`, `demandManifest`, `vtypes`, `routes`, each exactly once, with
    a unique `s3Key` (RF-28 family: `INVARIANT_VIOLATED` at `/artifacts`, `DUPLICATE`
    at `/artifacts/{k}/s3Key`). Each entry is `{ role, s3Key, checksum }`.
  - `maxUnroutableFraction` is a decimal **string** in [0, 1] with at most six
    fraction digits (`^(0(\.[0-9]{1,6})?|1(\.0{1,6})?)$`), so Python compares it with
    `Fraction` and TypeScript never rounds it.
  - `RunnerFailureReport.exitCode` is one of 2, 3, 4, 5, 6. The design says 2..6; 6
    (upload failure) is included because a report can still be written for it.
  - `CandidateIdMap.changes` is bounded by `MAX_INDEX_EDGES`; `UnroutableTrips` ids by
    `MAX_TRIP_COUNT`, both as the design states.
- **`ResultManifest`** requires the new fields. `routability` reuses the demand
  `RoutabilityCounts` and `PerClassRoutability` shapes (so `byVehicleClass` has one key
  per `VehicleClass` and no `bus`), but has **no `unroutableTripIds`**: the ids live in
  `UnroutableTrips`, so the manifest stays small. The RF-25 balance rules apply, minus
  the `tripCount` rule, which the run manifest does not have. `unroutableTripsKey` is
  the only new optional field. The new fields are required for every status, not only
  SUCCEEDED, because the runner writes a manifest only after it has the figures.
- **`Run`**: `measurements`, `resultManifestChecksum` and `cancelRequestedAt` are
  optional. `measurements.costIsEstimate` is the literal `true`, and
  `estimatedCostUsd` may be absent when prices were unavailable (17.2).
- **`CreateRunRequest.telemetry`** is an optional boolean; absent means off.
- **`RUN_STATUS_RANK`** is the realtime-mqtt Lifecycle_Rank: 0 to 5 in forward order,
  6 for the three terminal states. It is generated into Python so both sides share one
  table. **Constants** `DEFAULT_RUN_SEED` 42, `DEFAULT_RUN_DURATION_SECONDS` 3,600,
  `DEFAULT_TRAJECTORY_SAMPLE_SECONDS` 1 and `TRANSIT_BUS_LENGTH_METERS` 12 are
  hypotheses until measured (A-04). New bounds: `MAX_RUN_RUNTIME_SECONDS` (86,400) for
  every wall-clock figure and `MAX_RESULT_URLS` (`MAX_TRAJECTORY_KEYS` + 1).
- **`runOutputKey` / `run_output_key`** builds `projects/{projectId}/runs/{runId}/outputs/{name}`.
  `name` follows the `runInputKey` rule and additionally rejects `manifest.json`,
  `metrics.json` and any `trajectories-*`, which have their own builders, so every
  object has one key and `parseKey` stays unambiguous (a new `runOutput` kind).
- **Python nested refinements.** The generated `RunResultsView` embeds generated copies
  of `Run` and `ResultManifest`, so its subclass re-runs RF-07, RF-08 and the routability
  balance with `/run` and `/manifest` prefixes, matching the TypeScript paths.
- **Not changed:** `simtj_demand.routability` and the `BaseTransitRoute` import in the
  runner's Python prerequisite test belong to other packages (see the report to the
  parent agent).

### DC-31 — scenario-comparison CR-03 to CR-07 and CR-13, 3d-playback A-01 and A-16, realtime-mqtt X-17
Closes the contract half of those requests in one additive change. Nothing moves a
`schemaVersion`: the changes land before 1.0.0 ships (the DC-26 precedent).
- **CR-04 — a non-finite or unbounded `deltaPercent` is declared, not clamped.** The
  comparison engine can compute `delta / baseline * 100` as `Infinity` or as a number far
  past any sensible display for a near-zero baseline (a `meanStopCount` baseline of
  1e-12). Zod numbers reject `Infinity`, and JSON cannot carry it, so the contract
  represents the case explicitly:
  - `deltaPercent` stays `number | null`, now bounded to ±`MAX_DELTA_PERCENT` (1e15, the
    design's alternative to an unbounded number; `MAX_METRIC_VALUE` does not apply).
  - A delta gains the optional `deltaPercentReason`: `ZERO_BASELINE` (baseline 0) or
    `OUT_OF_RANGE` (baseline non-zero, percentage non-finite or beyond the bound).
  - RF-06 is extended. Baseline 0 means `deltaPercent` is null (reason, if present, is
    `ZERO_BASELINE`). A non-zero baseline with a null percent must carry `OUT_OF_RANGE`,
    and only when the true percentage really is not representable (else
    `INVARIANT_VIOLATED` at `/deltas/{k}/deltaPercent`). A number never carries a reason
    (`INVARIANT_VIOLATED` at `/deltas/{k}/deltaPercentReason`). A null percent with a
    non-zero baseline and no reason stays invalid, as before.
  - The reason is optional so a producer that predates it (baseline 0, no reason) stays
    valid. A consumer must show "not available" for a null percent, never 0 or a cap.
  - Tightening the maximum is acceptable only because 1.0.0 is unreleased; after release
    it would be a MAJOR change.
- **CR-03, CR-06.** `CreateComparisonRequest` is strict, with `comparisonRunIds` 1 to
  `MAX_COMPARISON_RUNS` and optional `requireComparable` and `comparisonKind`. It has no
  cross-field refinement: that the baseline is not a candidate and that candidates are
  unique are checked by the service and by `ComparisonResult` RF-05, as the design says.
  `ComparisonSummary` and `ComparisonListResponse` follow the design; the page field is
  `nextToken` (bounded by `MAX_CURSOR_LENGTH`, 2,048), not `nextCursor`.
- **CR-05.** `LIMITATION_CODES` is the design name. The previously exported
  `COMPARISON_LIMITATION_CODES` stays as a deprecated alias (same frozen array), so no
  consumer breaks. `DEMAND_COMPARABILITY_FIELDS` follows the glossary order and adds
  `interventionsChecksum`. `COMPARISON_ALGORITHM_VERSION` is `'1'`. `MAX_COMPARISON_LIST_PAGE`
  and `MAX_LINEAGE_DEPTH` are 50. All are generated into Python.
- **CR-07.** The four field codes are `RUN_PROJECT_MISMATCH`, `RUN_NOT_SUCCEEDED`,
  `DEMAND_REVISION_NOT_DIFFERENT` and `COMPARABILITY_MISMATCH` (the test's name, not the
  `COMPARISON_MISMATCH` of the first request). All non-retryable.
- **CR-13.** `PROJECT_ITEMS_PK_ATTRIBUTE` is `'ProjectItemsPK'`, the attribute every
  project-owned item already carries in `services/api` and the partition key of the
  ProjectItemsIndex. `projectItemsPartitionValue`, `Project.deleting`,
  `EvaluationReportSummary` and `EvaluationReportList` already existed.
  `CreateEvaluationRequest`, `EvaluationRequestView` and the Finding `outcome` belong to
  `ai-evaluation-agent` X-02 and are not part of this change.
- **A-01 / X-02.** `EdgeMetrics` is `{ schemaVersion, networkRevisionId, items }`;
  an item is the design's four fields, all non-negative, `occupancyPercent` at most
  `MAX_OCCUPANCY_PERCENT` (100), `meanSpeedMps` at most `MAX_SPEED_MPS`, `items` at most
  `MAX_INDEX_EDGES`, with unique `edgeId` (`DUPLICATE`). The design names no `runId`, so
  none is declared: the S3 location under the run's outputs ties the document to a run.
  `ResultManifest` and `RunResultsView` are **not** changed; listing and presigning it
  needs SUMO `edgeData` output that does not exist yet, and is `simulation-agent` work.
- **A-16 / X-07.** `RunId` is a plain `string` type alias (every ID in this package is a
  plain string). `bboxWgs84Arbitrary` is exported from `@simtj/contracts/testing`;
  `trajectoryChunkArbitrary` and `telemetrySampleArbitrary` already existed.
- **X-17.** The Python root re-exports `MAX_MQTT_PAYLOAD_BYTES`, `MAX_TELEMETRY_VEHICLES`,
  `MAX_SUMO_ID_LENGTH`, `SERVICE_REGION_BBOX_WGS84`, `to_wire`, `to_error_envelope` and
  `ContractIssues`. `canonical_json` stays the submodule (imported at the root so it is an
  attribute); no function of that name is exported.

### DC-32 — 3d-playback X-01 and X-02: `trajectoryChunks`, `edgeMetricsKey`

Closes the contract half of the two requests in `3d-playback/design.md`. Both fields are
**optional**, so every manifest written before this change (the `fixtures/outputs/baseline-fake`
manifest, the runner's current `build_result_manifest`) still parses. No `schemaVersion` moves:
the change lands before 1.0.0 ships and adds only optional fields (the DC-26 and DC-31
precedent).

- **X-01 — `ResultManifest.trajectoryChunks`.** The design's shape, kept exactly:
  `[{ chunkIndex, startSimTimeSeconds, endSimTimeSeconds }]` (the names `TrajectoryChunk`
  itself uses). `trajectoryKeys` stays. There is no `key` in an entry: the entry at position
  `k` describes `trajectoryKeys[k]`, and its `chunkIndex` is `k + 1`, the index
  `runTrajectoryKey` embeds. Optional rather than required because a required field would
  reject every existing manifest and the fake baseline; the finalizer can enforce presence
  once the runner writes it. Refinements, TS and Python (`check_trajectory_chunks`), only when
  the field is present, in this order: exactly one entry per trajectory key
  (`INVARIANT_VIOLATED` at `/trajectoryChunks`); `chunkIndex` equals position + 1
  (`.../chunkIndex`); `start < end` (`.../endSimTimeSeconds`); `end <= durationSeconds`
  (`OUT_OF_RANGE`, `.../endSimTimeSeconds`); ordered and non-overlapping, `start >=` the
  previous `end` (`.../startSimTimeSeconds`). Touching windows are allowed, as the runner's
  windows are contiguous. Values outside their own numeric bound are left to the base bound
  (R-01). Bounded by `MAX_TRAJECTORY_KEYS`, `MAX_TRAJECTORY_CHUNK_INDEX`, `MAX_SIM_TIME_SECONDS`.
- **X-02 — `ResultManifest.edgeMetricsKey`.** Optional S3 key of the `EdgeMetrics` document
  (DC-31) under the run's `outputs/` prefix. The existing `runOutputKey({ name:
  'edge-metrics.json' })` builds it; no new key-builder entry or output role is needed (the
  name is not reserved). On a SUCCEEDED manifest a present `edgeMetricsKey` must have an
  `artifactChecksums` entry (`INVARIANT_VIOLATED` at `/artifactChecksums`), the same rule as
  the metrics and trajectory keys. A run without `edgeData` output simply omits it.
- **`RunResultsView`.** The design says presigned in `RunResultsView`, "unchanged": the
  edge metrics file is one more `urls` entry (its `s3Key` equals `edgeMetricsKey`), so the
  shape does not change. `MAX_RESULT_URLS` rises from 10,000 to 10,001
  (`MAX_TRAJECTORY_KEYS + 2`: metrics, every chunk, edge metrics). Loosening a maximum is
  compatible.
- **Follow-ups (not done here).** `services/simulation`: `verifyRunOutputs` should verify
  `edgeMetricsKey` parses as `EdgeMetrics` with the run's `networkRevisionId`, and presign it in
  the results handler; it may require `trajectoryChunks` once the runner writes it.
  `containers/sumo-runner`: `build_result_manifest` writes `trajectoryChunks` from
  `chunk_frames` and `edgeMetricsKey` from SUMO `edgeData`; the last chunk's
  `endSimTimeSeconds` is `max(last timestep + sample, durationSeconds)` in the runner design,
  which can exceed `durationSeconds`, so it must clamp to `durationSeconds` or this contract's
  `OUT_OF_RANGE` rule rejects the manifest. `fixtures/outputs/baseline-fake` needs no change.

### DC-33 — AI request contracts, evaluation report additions, page contracts (scenario-comparison CR-13 and G-08, ai-evaluation-agent X-02, ai-planning-agent data model)

Closes the contract half of the requests that block the comparison Report_Panel
(`apps/web/src/features/comparison`, `KNOWN_BLOCKERS`), the evaluation product agent and
the planning product agent. Everything is additive: new contracts, and new **optional**
fields on `EvaluationReport`, `EvaluationFinding`, `PlanningProposal` and
`PlanningCandidate`. No `schemaVersion` moves (the DC-26 and DC-31 precedent: 1.0.0 is
unreleased and the change only adds optional fields). `ResultManifest` and `Run` are not
touched.

- **G-09 — the page field is `nextCursor`, the query key is `cursor`.** The two candidate
  names were `nextCursor` (every list route since DC-25, `pageResponseSchema`, and the
  `GET /scenarios/{scenarioId}/runs` handler that already answers `nextCursor`) and
  `nextToken` (the scenario-comparison requirement 13.2 and `ComparisonListResponse`,
  DC-31). `RunPage` and `ScenarioPage` use `nextCursor`, so one pager works for every list
  route and no handler needs a second envelope. `ComparisonListResponse` keeps `nextToken`
  as DC-31 shipped it; renaming it is a breaking change owned by `comparison-agent` and
  `services/comparison`, listed as follow-up. A page that sends `nextToken` fails with
  `REQUIRED` at `/nextCursor` and `UNDECLARED_PROPERTY` at `/nextToken`, so the two names
  cannot be mixed up silently.
- **G-08 — `RunPage` and `ScenarioPage`.** `pageResponseSchema(RunSchema)` and
  `pageResponseSchema(ScenarioSchema)`: `{ items, nextCursor }`, items bounded by
  `MAX_PAGE_LIMIT`, the cursor `null` on the last page. Each item keeps its own
  refinements (RF-07 for a `Run`, reported at `/items/{k}/...`, in TypeScript and
  Python). Registered as unversioned views.
- **CR-13 / X-02 — request contracts.** `CreateEvaluationRequest` (strict; exactly one of
  `comparisonId` or the pair `baselineRunId` + `comparisonRunIds` [1..`MAX_COMPARISON_RUNS`];
  required `locale`; optional `goal`). Both forms, or neither, is `INVARIANT_VIOLATED` at
  `/comparisonId` as the design says. **Half a pair is reported at the missing half**
  (`/comparisonRunIds` or `/baselineRunId`) instead: Property 1 of the package deletes a
  property and requires the error at that property's pointer, and the design's single
  `/comparisonId` path would break it. `EvaluationRequestAccepted` is
  `{ requestId, status, correlationId }`. `EvaluationRequestView` carries the fields of the
  design, with status couplings (`report` exactly when `SUCCEEDED`, `failure` exactly when
  `FAILED`, `insufficientRuns` + `message` + `suggestedAction` exactly when
  `INSUFFICIENT_DATA`; `INVARIANT_VIOLATED` at the field). The nested report and failure
  keep their own refinements, reported under `/report` and `/failure`. `usage` is
  `{ attempts, inputTokens, outputTokens, agentLatencyMs }`, bounded by new constants.
  `insufficientRuns` holds 1..`MAX_INSUFFICIENT_RUNS` entries of
  `{ runId, reason, status?, metric? }`; `reason` is one of `INSUFFICIENT_RUN_REASONS`.
  **`MAX_INSUFFICIENT_RUNS` is 1 + 6 per comparison run (25)**: the design table says
  `1 + MAX_COMPARISON_RUNS x 6` while its size property says 21; the contract takes the
  looser table value so no valid agent output is rejected. `status` and `metric` on an
  entry are not tied to the reason (the design leaves their coupling open).
- **`EvaluationRequestStatus`** is the constant `EVALUATION_REQUEST_STATUSES`
  (`QUEUED`, `RUNNING`, `SUCCEEDED`, `INSUFFICIENT_DATA`, `FAILED`), `INSUFFICIENT_RUN_REASONS`,
  `EVALUATION_SUGGESTED_ACTIONS` (`RERUN`). Not the run lifecycle.
- **Request IDs reuse `req-`** (`ID_SCHEMAS.req`) for both agents. The evaluation design
  already withdrew `evreq-`; the planning design asked for `plnreq-`, which is **not**
  added: `docs/DATA_MODEL.md` lists one `req-` AI request prefix, and a second prefix would
  need its own ID-schema row and parity work with no reader that needs it. Planning keeps
  `plnreq-` open as a follow-up only if `planning-agent` shows a need.
- **`EvaluationReport` additions (all optional).** Per finding: `outcome`
  (`IMPROVED | REGRESSED | UNCHANGED`); when present it must follow the exact sign of
  `delta` and `BETTER_DIRECTION[metric]` (`-0` counts as 0), `INVARIANT_VIOLATED` at
  `/findings/{k}/outcome`. Per report: `numericDeltasRef` (must equal `comparisonId`),
  `goal` (nullable), `locale`, `scenarioVersionIds`, `comparabilityNotes`
  (<= `MAX_MISMATCHES`), `caveats` (1..`MAX_CAVEATS` = 10), `recommendation`, `modelId`,
  `promptVersion`, `toolSetVersion` (<= `MAX_AI_VERSION_STRING_LENGTH` = 128). Text bound:
  `MAX_REPORT_TEXT_LENGTH` = 1,000. They are optional so every earlier report parses; the
  evaluation worker's guard is what requires the ones a report must carry (caveats,
  recommendation, locale), and it must not treat absence as success.
  **`scenarioVersionIds` is an array, not a map.** The design says
  `{ [runId]: ScenarioVersionId }`, but the contract generator has no dynamic-key objects
  (every object is strict). It is `[{ runId, scenarioVersionId }]`, 2..`MAX_COMPARISON_PARTICIPANTS`,
  and must name the baseline and every comparison run exactly once (`DUPLICATE` /
  `INVARIANT_VIOLATED` at `/scenarioVersionIds/{k}/runId`, `INVARIANT_VIOLATED` at
  `/scenarioVersionIds`). Same information, same key set.
- **`checkReportAgainstComparison` compares `outcome`** when the finding carries one
  (`VALUE_MISMATCH` at `/findings/{k}/outcome`), in TypeScript and Python
  (`check_report_against_comparison` already existed in Python; X-03 of the evaluation
  design is closed on the contract side). A finding without an outcome is not compared on it.
- **Planning.** `CreatePlanningRequest` already existed. Added: `PlanningRequestAccepted`,
  `PlanningRequestView` (`proposal` exactly when `SUCCEEDED`, `failure` exactly when
  `FAILED`; the nested proposal keeps RF-14, RF-01 to RF-03, reported under `/proposal`),
  `PLANNING_REQUEST_STATUSES`, `GOAL_METRIC` (the shared goal-to-metric map), optional
  `PlanningProposal.locale`, and optional candidate `risks` (<= `MAX_RISKS` = 10, each
  <= `MAX_RATIONALE_LENGTH`) and `expectedDirection { metric, direction }` with
  `EXPECTED_DIRECTIONS` (`DECREASE | INCREASE | UNCERTAIN`): a direction only, never a number,
  because an unsimulated proposal has no measured effect. **Not added** (not well specified):
  `PlanningRequestView.rejectionCounts` (the design gives `{ reason: int }` but no reason
  vocabulary, and the generator has no dynamic-key objects), `PLANNING_FAILURE_CATEGORIES` and
  `EVALUATION_FAILURE_CATEGORIES` (log-only vocabularies, no shape depends on them), the
  banned-wording fixture, `evaluationReportKey` (the key builder is a separate request) and
  `AI_OUTPUT_INVALID`.
- **Fixtures.** `fixtures/evaluation/` (`index.json`, `valid/`, `invalid/`) holds the
  per-status `EvaluationRequestView` suite and the request, planning and report cases the
  product agents and the Report_Panel consume; `index.json` lists every file with its
  contract, and for invalid files the exact paths and field codes. Both languages walk it
  (`ai-requests.test.ts`, `test_ai_requests.py`). The standard `valid/` and `invalid/`
  suites carry the same cases for the runners that walk those directories.
- **Known parity gap found, not fixed here.** A *missing* required enum is `INVALID_ENUM`
  in TypeScript and `REQUIRED` in Python. A fixture for it cannot pass both runners, so the
  evaluation suite uses an unknown value (`fr-FR`) instead. The adapters belong to the
  validation family.
- **Follow-ups (owned elsewhere, not done here).** `comparison-agent`: delete the five
  `KNOWN_BLOCKERS` rows, build `report-panel/endpoints.ts` and `request-body.ts`, the
  production `RunSource` on `RunPage`/`ScenarioPage`, and decide whether to rename
  `ComparisonListResponse.nextToken` (breaking). `evaluation-agent`: `check_report_against_comparison`
  is ready; guard required fields. `geo-agent` / `simulation-agent`: answer `ScenarioPage`
  from the scenarios route and keep `RunPage` on `GET /scenarios/{scenarioId}/runs`.
  `planning-agent`: decide whether `plnreq-` is needed and request `rejectionCounts`
  vocabulary.

### DC-34 — Contracts wave 6: product-agent prerequisites (ai-planning-agent A-06, A-14, G-12; ai-evaluation-agent A-02, X-02, X-08)

Closes the contract-side items that `test_contract_prerequisites.py` of both product agents
named. No `schemaVersion` moves (the DC-26, DC-31 and DC-33 precedent).

- **`evaluationReportKey` / `evaluation_report_key`** (A-02) is in the Key_Builder in both
  languages: `projects/{projectId}/ai/evaluations/{reportId}/report.json`, `projectId` with
  `prj-`, `reportId` with `rep-`. It is covered by the argument-rejection property, the
  TS/Python parity corpus and `keys-evaluation-report.test.ts`. **It is deliberately not an
  `S3KeyKind` yet.** A kind needs a readers/writers row in the infrastructure key-ownership map
  (`infrastructure/cdk/test/properties/p12-key-builder-coverage.test.ts` is exhaustive over
  `S3KeyKind`), and that row is an IAM decision for `infra-agent`; adding the kind here broke
  `pnpm typecheck` in `infrastructure/cdk` and the only way to fix it from this package would have
  been to guess the owners. So `parseKey` does not recognise the key and the round-trip property
  does not cover it. Follow-up for `infra-agent`: promote it to an `S3KeyKind`
  (`KEY_TEMPLATES.evaluationReport`, from `EVALUATION_REPORT_KEY_TEMPLATE`) in the same PR as its
  ownership row, with `evaluation-worker` as writer. `evaluations` is not a `req-` ID, so the
  key cannot be read as `aiResult`. `docs/DATA_MODEL.md` (not a `packages/contracts` path) still
  lists only `ai/{requestId}/result.json`; its owner should add the line.
- **`PLANNING_FAILURE_CATEGORIES` and `EVALUATION_FAILURE_CATEGORIES`** (A-06, A-02) are
  constants in `constants/ai-requests.ts`, generated to Python and re-exported from
  `simtj_contracts`. The values are the design lists in design order. They reverse the
  DC-33 "not added" decision; the reason is that both agents now carry a hand-copied tuple
  with a note to replace it. They stay a vocabulary: no wire shape embeds a category, so no
  schema, Pydantic model or fixture depends on them. The log-only members
  (`STRANDED_ARTIFACT`; for evaluation also `DUPLICATE_EVENT` and `PROJECT_DELETING`) are in
  the list so a log line can be validated against one set.
- **`rejectionCounts` stays not added.** `PlanningRequestView.rejectionCounts` needs a
  `{ reason: int }` map, and the generator has no dynamic-key objects (DC-33). The alternative,
  an array `[{ reason, count }]`, would need a shared reason vocabulary, and the contract has none:
  the planning and evaluation guards each define their own reason set in code. The planning
  worker already logs its rejection reasons. It can be added later as an optional field of
  `PlanningRequestView` with a named reason constant, in one contracts PR, when a reader needs
  it; adding an optional field is not a breaking change.
- **`req-` stays the one AI request prefix.** `plnreq-` is **not** added. Same reason as DC-33
  (`docs/DATA_MODEL.md` has one `req-` prefix, a second one needs its own ID-schema row and
  parity work), and the planning agent's `contract_refs.PLANNING_REQUEST_ID_PATTERN` already
  maps to `ID_PATTERNS["req"]`. The planning and evaluation request items live in different
  DynamoDB item types, so the shared prefix does not collide. This closes the open question
  DC-33 left to `planning-agent`.
- **`simtj_contracts.strategies`** (A-02, data-contracts 25) is a Hypothesis module for tests.
  It is not imported by the package `__init__`, so runtime code never needs `hypothesis`. It
  yields **wire documents** (camelCase dicts that `parse_contract` accepts), not model
  instances: `ids(prefix)`, `sumo_ids()`, `version_ids()`, `operations()`, `patch_sets()`,
  `network_id_indexes()`, `planning_proposals()`, `runs()`, `result_manifests()` and
  `comparison_results(comparable=None, kind=None)`. `test_strategies.py` parses every
  generated document with the real Contract, at the default budget. `runs()` covers
  `CREATED`, `RUNNING`, `SUCCEEDED` and `FAILED`; `result_manifests()` yields `SUCCEEDED`
  manifests only.
- **`fixtures/wording/banned-wording.json`** (A-14, X-08) is `{ "en-US": [...], "es-MX": [...] }`
  with no private keys, so both agents' loaders compare it with `==`. It holds the eight
  phrases per locale of the planning requirements and the evaluation packaged copy.
  **Known divergence, not fixed here:** `apps/web/src/shared/i18n/banned-wording.ts` also has
  `will cut` in `en-US`. The fixture does not, because `simtj_evaluation_agent`'s packaged copy
  must equal it and sits outside this package. The fix is one phrase in the fixture, one in
  the evaluation packaged copy and a web test that reads the fixture, in one coordinated
  change; until then the web list is stricter than the agents'.
- **`fixtures/network/ed1-twin-pairs.json`** (G-12, ED-1) holds a `NetworkIdIndex`, the edges'
  junctions and `expected` canonical edge, twin and base direction for each edge. It covers a
  pair, a pair with a `#` suffix, a lone edge, a lone `-E` edge, a `-E` that is not a twin
  (same direction), and `X`, `-X`, `--X`. Both languages re-derive `expected` from the rule in
  `shared-fixtures.test.ts` and `test_shared_fixtures.py`. It was not run through
  `buildNetworkContext` (`packages/contracts` cannot import `scenario-engine`); the
  `map-editor-agent` and `planning-agent` tests that consume it do that.
- **`report-outcome-wrong.json`** (X-03) already existed from DC-33 at
  `fixtures/evaluation/invalid/report-outcome-wrong.json`; nothing to add.

### DC-35 — A missing required enum is `REQUIRED` in both languages

The DC-33 "known parity gap": a missing required enum was `INVALID_ENUM` in TypeScript and
`REQUIRED` in Python. **Decision: `REQUIRED`.** An absent key is the same defect whatever the
field's type, and Zod reports an absent key with `reportInput: true` as an issue whose input
is `undefined`, which the adapter can tell from an unknown value. An unknown value stays
`INVALID_ENUM`. A missing or unknown **discriminator** stays `INVALID_ENUM` at
`<element>/type` in both languages (4.7). Changes: `mapIssue` in `errors/adapter.ts`; the one
existing TypeScript test that asserted the old code (`IdMapping` `GENERATED` without
`reason`) now expects `REQUIRED`, which the Python twin already did. New fixtures
`create-planning-request/missing-locale` and `missing-goal` (and the same two under
`fixtures/evaluation/invalid/`, listed in `index.json`) pass both runners, which the gap had
prevented. **Behavior change for a consumer** that matched on `INVALID_ENUM` for a missing
enum; none was found in this repository.

### DC-36 — 2d-editor G-03: five field codes, five view contracts

- **`FIELD_ERROR_CODES`** gains `SIGNAL_CYCLE_OUT_OF_RANGE`, `TRANSIT_ROUTE_UNROUTABLE`,
  `TOPOLOGY_DEAD_END`, `INVALID_OPERATION_TARGET` and `TRIPS_MAY_REROUTE`, all
  `retryable: false`, each with a fixed message (user wording: "road segment",
  "intersection"). `INVALID_OPERATION_TARGET` is **not** a top-level `ERROR_CODES` member and
  is not added there. Severity (`ERROR` or `WARNING`) is the editor's, not the contract's.
- **`CreateScenarioResponse`** `{ scenario: Scenario, version: ScenarioVersion }`,
  **`ZoneSetWithManifest`** `{ pointer: ZoneSetPointer, manifest: ZoneSetManifest }`,
  **`StudyAreaPage`**, **`ZoneSetPage`** and **`DemandRevisionPage`**
  (`{ items, nextCursor }` over `StudyArea`, `ZoneSetPointer` and `DemandPointerView`) follow
  the geospatial-persistence design table. None has `schemaVersion` (DC-9); they are `view`
  kind and registered last so earlier corpora keep their seeds. Nested documents keep
  their own refinements, reported under `/items/{k}`, `/version` and `/manifest`, in both
  languages. The contract does not tie `scenario.headVersionId` to `version.versionId`: the
  route guarantees it (`v000001`), and a cross-document rule would not hold for a stored
  scenario read later.
- **Schema walk.** `CreateScenarioResponse.version` embeds a `ScenarioVersion`, whose primary
  key is `versionId`, and the walk rejected `versionId` outside the `ScenarioVersion` `$defs`
  entry (19.3). The embed is titled `ScenarioVersion` (`.meta({ title })`) and the walk accepts
  `versionId` in an object with that title. An untitled object or one with another title is
  still rejected; the walk's own tests assert both.
- **Editor sentinels flipped.** `apps/web/src/features/editor/contract-prerequisites.test.ts`
  asserted the absence of these names and codes; this PR turns them into presence tests, the
  step that file's own comment asked for. That file is outside `packages/contracts`;
  `map-editor-agent` still has to declare the endpoints in `endpoints.ts` (`PENDING_ENDPOINTS`
  keeps its rows, including the two artifact routes, which need no contract).
### DC-37 — Contracts wave 7: `evaluationReport` is an `S3KeyKind`
- **`evaluationReport`** joins `S3KeyKind` and `KEY_TEMPLATES`
  (`projects/{projectId}/ai/evaluations/{reportId}/report.json`). `parseKey` returns
  `{ kind: 'evaluationReport', args: { projectId, reportId } }`; the round-trip property and the
  key-kind table cover it, and `EVALUATION_REPORT_KEY_TEMPLATE` stays exported as an alias of
  `KEY_TEMPLATES.evaluationReport`. `evaluationReportKey` is unchanged (DC-34), so the TS/Python
  parity corpus is unchanged. `evaluations` is not a `req-` ID, so the key never parses as `aiResult`.
- **Readers and writers are not contract metadata.** They live in
  `infrastructure/cdk/test/properties/p12-key-builder-coverage.test.ts`, which is `infra-agent`'s;
  this package carries none. **`infra-agent` must**, in `p12-key-builder-coverage.test.ts`: add
  `evaluationReport: EVALUATION_REPORT_OWNERSHIP` to `OWNERSHIP` (line 215, the typecheck error
  TS2741) and `evaluationReport: fc.record({ projectId: projectIdArbitrary, reportId: reportIdArbitrary }).map(evaluationReportKey)`
  to `KEY_ARBS` (line 477, TS2741), add `evaluationReport: ['evaluation-worker']` to
  `SELF_CLEANUP_DELETER`, then drop the special-cased "evaluation report key" describe block (the
  generic loops now cover it). In `lib/s3-prefixes.test.ts` the kind-group table (`ai: ['aiResult']`)
  needs `'evaluationReport'` added, and `lib/s3-prefixes.ts` can derive `EVALUATION_REPORT_TEMPLATE`
  from `KEY_TEMPLATES`. Until that PR lands `pnpm --filter infrastructure typecheck` reports the
  two TS2741 errors above (verified); the kind was requested, so this is the DC-34 trade made
  deliberately and not a surprise.
### DC-38 — Public Python constants
`simtj_contracts` re-exports from `_generated.constants` every `MAX_*` and `MIN_*` bound,
`PLANNING_*`, `ID_PATTERNS`, `PERMISSIONS`, `PERMISSION_MATRIX`, `PERMISSION_KIND`, `ROLES`,
`ROLE_RANK`, `D02_METRICS` and `CURRENT_SCHEMA_VERSION`, all in `__all__`. They are the same
objects (`test_public_constants.py`). `services/agents/planning` `contract_refs.py` can import
from `simtj_contracts` and drop the `_generated` import (planning-agent).
### DC-39 — Idempotency request-hash parity fixture; banned wording; AI error vocabulary
- **`fixtures/idempotency/request-hash.json`**: nine cases (`name`, `routeKey`, `pathParams`,
  `bodyBase64` as the raw bytes, `expectedRequestHash`) covering unsorted params, empty body,
  significant whitespace, non-ASCII and non-UTF-8 bodies, UTF-16 versus code-point parameter
  order (U+FF5E against U+1F600) and escaped characters. The formula is that of
  `services/api/src/idempotency/gate.ts`; both `shared-fixtures` suites recompute every hash.
  **planning-agent:** a test in `api/idempotency.py`'s package must assert
  `request_hash(routeKey, pathParams, b64decode(bodyBase64)) == expectedRequestHash` per case.
- **Banned wording:** `will cut` is added to `en-US` in `fixtures/wording/banned-wording.json`,
  so it equals the web `BANNED_WORDING` (`apps/web/src/shared/i18n/banned-wording.ts`, which
  already has it). The packaged-copy equality tests are **not** in this package.
  **evaluation-agent:** overwrite `services/agents/evaluation/src/simtj_evaluation_agent/guard/banned-wording.json`
  with the fixture bytes (`cp`), so its equality test passes; **planning-agent:** its package
  copies the fixture at build (`build.py`), so only the test-double list in
  `testing/guard_support.py` needs `will cut` added.
- **`AI_OUTPUT_INVALID` (A-09): not added.** Both specs make it optional ("decide in the contracts
  PR"). A new `ERROR_CODES` member is not additive for consumers: `apps/web/src/shared/i18n/catalog-check.ts`
  iterates `ERROR_CODES` and requires a catalog message per code, so it would break
  `web-shell-agent`'s suite for a change both product agents already handle with
  `INTERNAL_ERROR`. Revisit when a user-visible message for it is specified.
- **`INVOKE_FAILED`: not added.** It is in no spec; only planning's `REQUESTS.md` asks. It would be
  additive to the constant, but `PLANNING_FAILURE_CATEGORIES` is asserted equal to planning's own
  `FailureCategory` literal (`worker/test_policy.py`), so adding it needs planning-agent's change in
  the same step. Say so and it is a one-line constant plus fixtures.

### DC-40 — Winner_Wording_List fixture (integrated-e2e R-EV-2)
- **`fixtures/wording/winner-wording.json`**: the ranking phrases forbidden when a comparison is
  not comparable, in the same shape as `banned-wording.json` (`{"en-US": [...], "es-MX": [...]}`,
  six phrases each, as defined in `ai-evaluation-agent` requirements). Values equal
  `WINNER_WORDING` in `services/agents/evaluation/.../guard/wording.py`. Both `shared-fixtures`
  suites assert the exact lists. No schema or constant is added; no `schemaVersion` moves.
- **evaluation-agent:** optional; package the fixture like `banned-wording.json` and assert equality
  with `WINNER_WORDING`. **integration-owner:** loads this file in `tests/e2e` wording helpers.
- No other contracts-owned request (R-CON-*) exists in the integrated-e2e spec.
### DC-41 — `NetworkGeometry`: the network as SUMO understands it (requirement 28)
`roads.geojson` is one LineString per edge, clipped at the junction polygon, with no lanes, junction
shapes or internal lanes (`/tmp/simtj-netdiag/REPORT.md`, 1.2). The 2D editor must show the network as
SUMO sees it, so a new per-revision artifact `network-geometry.json` carries it. Additive: a new
contract, a new `S3KeyKind`, a new optional manifest role. No `schemaVersion` moves (the DC-25, DC-33
precedent: 1.0.0 is unreleased).
- **Shape.** `schemaVersion`, `networkRevisionId`, `sumoVersion`, `generatedFrom` (`sha256:` of
  `network.net.xml`), `counts {edges, lanes, connections, junctions}`, `bboxWgs84`, `lanes[]`,
  `connections[]`, `junctions[]` (fields in `src/network/network-geometry.ts`). WGS84
  `[longitude, latitude]`, 7 decimals, ids are `SumoIdSchema` (1 to 128 characters). Not carried: SUMO x/y.
- **Added beyond the request.** `connections[].junctionId` (the via lane id `:<junction>_…` does not
  reliably encode the junction when SUMO joins junctions into clusters) and `junctions[].position`
  (always present, see below).
- **Junction `shape`: `Polygon | null`, plus `position`.** SUMO emits open rings of 2 or more points;
  the producer closes a ring of at least 3 distinct vertices and writes it. A shape with fewer (no area)
  is `null`, and the reader draws `position`. A Point fallback inside a union would give readers two
  shapes to handle for one concept, so the Point is `position`. Measured: 526 junctions, shapes of 2 to
  30 vertices.
- **`allow`: a closed enum of 33 canonical SUMO vClasses** (`SUMO_VEHICLE_CLASSES`), not the 8
  `VEHICLE_CLASSES` of demand (those exclude `pedestrian`, `bus`, `tram`, the `rail*` classes and others a
  lane really allows). The deprecated aliases (`public_emergency`,
  `public_authority`, `public_army`, `public_transport`, `transport`, `lightrail`, `cityrail`,
  `rail_slow`) are not members. **Gotcha for the producer:** sumolib `lane.getPermissions()` returns
  those aliases (measured: all 917 car lanes list 28 names, 8 of them deprecated). Resolve `allow` from the
  `allow` / `disallow` lane attributes of the net.xml (netconvert 1.28 writes only canonical names,
  including `rail_fast`) or filter the aliases out.
- **`junctions[].type`** is the 12 SUMO node types of a non-internal junction; `internal` (151 in the real
  net, type `internal`) and `district` are rejected, so internal nodes are not listed. `direction` is
  `s l r t L R`. `state` is SUMO's `LinkState` (`M m = s w Z - O o G g r u Y y`); the real net uses `M`,
  `m`, `=`, `O` and `o`.
- **Connections.** One per turn movement, drawn along the internal lane. `id` is unique; producers use
  `viaLaneId`. `tlsId` and `tlsLinkIndex` are both set or both `null` (`INVARIANT_VIOLATED` at `tlsId`);
  `signalized` equals `tlsId !== null` (`INVARIANT_VIOLATED` at `signalized`); ids of lanes,
  connections and junctions are unique (`DUPLICATE`). Python twin: `refinements.check_network_geometry`.
- **Not enforced (the FeatureIndex precedent, DC-25):** `laneId === edgeId_index`, `counts` equal to the
  array lengths, connection `fromLaneId`/`toLaneId`/`junctionId` resolving inside the document, the
  7-decimal rounding and `MAX_NETWORK_GEOMETRY_BYTES`. Each needs a cross-array check that the
  one-defect bound-fixture generator cannot grow, or has no JSON Schema form. The producer guarantees
  them; readers treat the arrays as authoritative and check the byte ceiling before `JSON.parse`.
- **Bounds, from the measured real dev network** (net-01m7png2vjecj53f7n9jnfjv2m, netconvert 1.28, all
  edge types, before the planned vclass filter): 1,590 lanes of normal edges, 3,118 connections, 526
  junctions, 2,014,220 bytes of compact JSON (a prototype with sumolib and pyproj, host: this
  development machine). Constants: `MAX_NETWORK_GEOMETRY_LANES` 20,000 (12.6x),
  `MAX_NETWORK_GEOMETRY_CONNECTIONS` 40,000 (12.8x), `MAX_NETWORK_GEOMETRY_JUNCTIONS` 10,000 (19x),
  `MAX_NETWORK_GEOMETRY_BYTES` 33,554,432 (32 MiB, 16x), `MAX_LANES_PER_EDGE` 32,
  `MAX_LANE_WIDTH_METERS` 100, `MAX_LANE_LENGTH_METERS` 100,000 (the real net has a 10.85 km edge),
  `MAX_SUMO_VCLASSES` 33, `MAX_TLS_LINK_INDEX` 1,023. All starting values under A-09 (loosening is MINOR).
  The 4 km² study-area cap keeps real networks near the measured size, so the document stays **one
  artifact**; there is no split. If a future cap exceeds 32 MiB, split by chunked artifacts in a MAJOR
  contract change, not by raising the bound silently. The recorded 2.0 MB is a measurement of this one
  network, not a guarantee for other areas.
- **Key and manifest.** `networkGeometry` joins `S3KeyKind` and `KEY_TEMPLATES`
  (`projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/network-geometry.json`);
  `networkGeometryKey` / `network_geometry_key`; `parseKey` round-trips. `networkGeometry` joins
  `NETWORK_ARTIFACT_ROLES` (optional: the manifest does not require any role, so existing manifests stay
  valid).
- **Dependents must change.**
  - **geo-agent** (`packages/geospatial/prep`, `services/api`): write `network-geometry.json` for each
    new network revision with `networkGeometryKey`, checksum it, and list it in the manifest
    `artifacts` with role `networkGeometry`. Build it from the net.xml, read with
    `withInternal=True`: lanes of normal edges, one connection per `<connection>` with its `via` lane
    shape, non-internal junctions with closed polygons. Project every point with the recorded projection
    and round to 7 decimals. Resolve `allow` from the attributes (see the gotcha above). Expose it
    through the network-artifact presign route (`PresignedArtifact.role` is any camelCase name,
    so `networkGeometry` is already accepted; the route's own role allowlist is geo-agent's) and apply the vclass filter
    before building so counts match `roads.geojson`.
  - **infra-agent** (`infrastructure/cdk`): add `networkGeometry` to the artifact role allowlist and to
    the writer and reader IAM of the prep worker and the presign Lambda. `p12-key-builder-coverage.test.ts`
    needs the new kind in `OWNERSHIP`, `KEY_ARBS` and the key-kind group tables (the DC-37 pattern;
    `pnpm --filter infrastructure typecheck` reports TS2741 until then) and `lib/s3-prefixes.ts` the new
    template.
  - **map-editor-agent** (`apps/web/src/features/editor`): fetch the artifact, check its size against
    `MAX_NETWORK_GEOMETRY_BYTES` before parsing, validate with `parseContract('NetworkGeometry', …)`, draw
    lanes (width, `allow`), junction polygons (or `position` when `shape` is `null`) and connections
    along `shape`, and mark `tlsId !== null` connections as signal controlled.

### DC-42 — Network quality gates, extract rules and measured quality (settings 1.3.0)
geo-agent's settings 1.3.0 added quality gates and extract rules, and measures the built network, but
the strict `ConversionSettings` and `NetworkRevisionManifest` had no field for them. Additive and
optional, so every existing revision stays valid; no `schemaVersion` moves (the DC-25, DC-41
precedent: 1.0.0 is unreleased).
- **`ConversionSettings.qualityGates?`** (all fields optional; absent = that gate is off, matching
  geo's `None`): `maxVehicleComponents` int 1..`MAX_QUALITY_COMPONENTS` (1,000; geo default 1),
  `maxDeadEndShare`, `minNameCoverage`, `maxServiceEdgeShare` each in [0, `MAX_EDGE_SHARE`] (geo
  defaults 0.15, 0.5, 0.1), `maxExtentToBoxDiagonalRatio` in (0, `MAX_QUALITY_RATIO`] (1,000; geo
  default 3.0, measured 1.06 on the dev network, 7.52 before).
- **`ConversionSettings.extractRules?`**: `clipWaysToBufferPlusNodes` (boolean, required inside the
  block), `excludedServiceValues[]` (`service=*` values of `highway=service` ways that are not
  extracted; geo default `parking_aisle`, `driveway`; up to `MAX_ARTIFACTS`), `roadGapBoundMeters?` in
  [0, `MAX_ROAD_GAP_METERS`] (1,000; geo default 60, measured max gap 40.25 m; absent = SUMO shape
  drawn as is).
- **`NetworkRevisionManifest.quality?`**: `vehicleComponents` int, `deadEndShare`,
  `serviceEdgeShare` shares in [0, 1], `nameCoverageStudy?` share (absent when no vehicle edge is in
  the study area, geo's `None`), `nameCoverageAll?` share (geo does not compute it yet, so optional),
  `extentRatio` in [0, `MAX_QUALITY_RATIO`], `edges` int ≤ `MAX_INDEX_EDGES`, `lengthKm` in
  [0, `MAX_NETWORK_LENGTH_KM`] (100,000; a 4 km² area is orders of magnitude below). Metrics are the
  `QualityMetrics` numbers the gates judged, so a reader sees why a revision passed.
- **Bounds** are starting values under A-09 (loosening is MINOR).
- **Dependents.** geo-agent writes the blocks from `ConversionSettings` and `QualityMetrics`
  (`lengthKm` and `nameCoverageAll` need computing; `lengthKm` is required inside `quality`).
  No other consumer changes.

### DC-43 — Default synthetic demand contracts (D-15, requirement 29)
D-15 gives every READY network revision a system-built default zone set and default demand revision.
`synthetic-demand` A-15 asked for the contract side. Additive and backward compatible: no
`schemaVersion` moves and every document written before D-15 parses unchanged (DC-25, DC-41, DC-42
precedent: 1.0.0 is unreleased).
- **`origin` is optional, absent means `USER`.** `ZoneSetManifest`, `ZoneSetPointer`, `DemandBuild`,
  `DemandPointer`, `DemandPointerView` and `DemandRevisionManifest` gain `origin` (`DEFAULT` | `USER`)
  and `assumptionsVersion`. A required `origin` would invalidate every stored item and fixture, which
  A-15 rules out. Readers treat an absent `origin` as `USER`; writers that create a `USER` document
  may omit it or write `USER`. `CreateZoneSetRequest` and `CreateDemandBuildRequest` are strict and
  still reject `origin`, `assumptionsVersion` and `createdBy`, so a user cannot claim a default.
- **`assumptionsVersion`** matches `^default-demand-[0-9]+\.[0-9]+\.[0-9]+$` (at most
  `MAX_VERSION_STRING_LENGTH`). The pattern, not the constant, is the contract: a later version
  `default-demand-1.1.0` is valid, because the assumptions table changes without a contracts release.
  `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` is `default-demand-1.0.0`, the version the product owner approved
  as written on 2026-11-18. Any change to any assumption value needs a new version string (D-15).
  Zone set carriers carry `assumptionsVersion` too (A-15 names only `origin` for them). Without it a
  reader could not tell which assumptions produced a default zone set, and the "at most one default per
  network revision and version" invariant of geospatial-persistence Requirement 30 criterion 14 could
  not be checked from the zone set items.
- **RF-37, the coupling.** `DEFAULT` requires `assumptionsVersion`; on a carrier with `createdBy` it
  also requires the system actor. A document that is not `DEFAULT` has neither. A missing field is
  reported at its own path, a surplus one once at `/origin`, so deleting any single field of a valid
  document names the deleted pointer (the Property 1 rule).
- **The system actor is a reserved id, not a union.** `createdBy` stays a UUID on the zone set manifest,
  the zone set pointer and the demand build. The system actor is `SYSTEM_ACTOR_ID`, the nil UUID
  `00000000-0000-0000-0000-000000000000`. Rejected alternative: a discriminated
  `{kind: 'SYSTEM', reason: 'DEFAULT_DEMAND'}` like `ScenarioVersion.createdBy`. It would change the type
  of existing fields, break every stored item and every consumer that reads `createdBy` as a UUID
  (audit views, the project deletion cascade), and a stored UUID cannot be told from a user `sub` by
  type anyway. The nil UUID is never a Cognito `sub`, passes `UuidSchema` and needs no migration. The
  cost is that "system" is a convention on a value, so RF-37 makes it mechanical: only a `DEFAULT`
  document may hold it, and a `DEFAULT` document may hold nothing else. `createdBy` stays an audit field
  and grants nothing. The `zones.manage` bypass of geospatial-persistence Requirement 30 criterion 8 is
  the API's check on the caller, and no caller has this identity.
- **`DemandRevisionManifest.assumptions.defaultProfile`** (RF-38) carries every value of the assumptions
  table a build used: `ratePerLaneVehiclesPerHour` (`primary`, `secondary`, `tertiary`, `other`),
  `gatewayEdgeCapVehiclesPerHour`, `vehicleClassSplit` (`passenger`, `truck`, sum 1 within
  `SLICE_SHARE_SUM_TOLERANCE`), `throughTrafficShare`, `intrazonalShare`, `tripBudget`, plus what the
  build computed: `gatewayEdgeCount` (edges supplied), `excludedGatewayEdges` (a count),
  `gatewayCapacities` (one `{edgeId, capacityVehiclesPerHour}` per used edge, so used plus excluded
  equals supplied) and `budgetScale` (1 when unscaled, else in (0, 1)). The time profile and `seed` of
  the table are the manifest's own `assumptions.timeProfile` and `seed`; repeating them could let two
  copies disagree. Present exactly when `origin` is `DEFAULT`. Bounds reuse
  `MAX_VEHICLES_PER_HOUR_PER_CELL` (a rate or capacity is a vehicles-per-hour value), `MAX_TRAFFIC_INPUTS`
  (one Traffic_Input per used Gateway_Edge, so at most 200) and `MAX_SLICE_SHARE`, so no new bound.
- **`DefaultDemandInputs`** (RF-39) is the stored inputs object of a `DEFAULT` demand build, written at
  the existing `demand-builds/{demandBuildId}/inputs.json` key (no new key kind, so the infra key
  coverage test is unchanged). It holds the Default_Zone_Set_Builder's gateway list and no volume.
  Directions are `IN`, `OUT`, `BOTH` (the zone builder's vocabulary), which the demand builder maps to
  SOURCE, SINK, BOTH. A repeated edge or a gateway in the internal zone is rejected.
- **`StudyArea.defaultDemand`** is the optional `DefaultDemand` view (RF-40), the same object that
  `POST .../default-demand` returns. `status` is `PENDING` | `BUILDING` | `READY` | `FAILED`;
  `zoneSetRevisionId` and `demandRevisionId` are required when READY and optional otherwise ("once
  known"); `failure` is `{code, retryable}`, present exactly when FAILED, with `retryable` from the code
  table. It is valid only while the study area is READY, matching the trigger in Requirement 30
  criterion 1; a study area that became READY before D-15 has none (A-41). A FAILED default never changes
  the study area `status`.
- **Error codes.** `DEFAULT_DEMAND_NO_GATEWAYS` (422, not retryable: the network has no usable gateway,
  a retry gives the same result) and `DEFAULT_ZONE_SET_INVALID` (500, not retryable: the builder's own
  output failed the validator, a defect). The other failures named by Requirement 30 criterion 11
  (`DEMAND_UNROUTABLE_THRESHOLD`, `DEMAND_BUILD_TIMEOUT`, `SERVICE_UNAVAILABLE`) already exist.
  `NETWORK_NOT_READY` and `FORBIDDEN` exist too.
- **Constants and key.** `DEFAULT_DEMAND_ASSUMPTIONS_VERSION`, `DEFAULT_DEMAND_SEED` (42),
  `DEMAND_ORIGINS`, `DEFAULT_DEMAND_STATUSES`, `GATEWAY_DIRECTIONS`, `SYSTEM_ACTOR_ID`,
  `ASSUMPTIONS_VERSION_PATTERN`, in TS and (generated) Python. `defaultDemandIdempotencyKey` /
  `default_demand_idempotency_key` build `default-demand:{networkRevisionId}:{assumptionsVersion}`. It
  lives beside the `DefaultDemand` Contract, not in `storage/keys.ts`, because it is not an S3 key or a
  DynamoDB key; the key-builder parity corpus and the infra `p12` coverage test do not see it. It is an
  internal deduplication key and does not match the client `Idempotency-Key` pattern (`:` and `.`).
  Shared fixture `fixtures/idempotency/default-demand-key.json`.
- **Input_Fingerprint is not a contract field.** A-15 item 2 asks that `origin` and `assumptionsVersion`
  enter the Demand_Request fingerprint and that `USER` leaves every existing fingerprint unchanged. The
  fingerprint is a SHA-256 computed inside `packages/demand` and stored as the opaque
  `inputFingerprint` checksum, so the contract change is only the stored fields above; the hashing rule is
  synthetic-demand's.
- **Dependents must change.**
  - **synthetic-demand / geo-agent** (`packages/demand`, `packages/geospatial`, `services/api`): write
    `origin: 'DEFAULT'`, `assumptionsVersion`, `createdBy: SYSTEM_ACTOR_ID` and the `defaultProfile` as
    specified; write `DefaultDemandInputs` at the build inputs key; set `StudyArea.defaultDemand` and
    return it from `POST .../default-demand` (HTTP 202 or 200). `fieldErrors` codes are unchanged.
    `docs/DATA_MODEL.md` and `docs/CONTRACT_EXAMPLES.md` (outside this package) should name the new
    fields.
  - **infra-agent** (`infrastructure/cdk`): none for keys. The two new error codes are in the
    `ERROR_CODES` list, so any exhaustive map over it needs them.
  - **web-shell-agent / map-editor-agent** (`apps/web`): the Message_Catalog needs entries for
    `DEFAULT_DEMAND_NO_GATEWAYS` and `DEFAULT_ZONE_SET_INVALID` in en-US and es-MX (the web catalog
    parity test enumerates `ERROR_CODES`). Read an absent `origin` as `USER`.

### DC-44 — 3d-sumo-scene Requirements 5 and 14.2: `SignalStateChunk`, manifest signal fields, `default-demand-1.1.0`
Closes the contract half of `.kiro/specs/3d-sumo-scene` tasks 1.1 to 1.4 (X-02). Everything is new or
optional, so every existing document and fixture stays valid and no existing `schemaVersion` moves
(the DC-32 precedent). `SignalStateChunk` is a new document contract at `1.0.0`.

- **`SignalStateChunk`** (`src/run/signal-state-chunk.ts`). The design shape, kept exactly:
  `schemaVersion`, `runId`, `networkRevisionId`, `chunkIndex`, `startSeconds`, `endSeconds`,
  `signals[]` of `{ tlsId, linkCount, initial, changes[] of { t, state } }`. A state is
  `initial` until the first change; the state at time `t` is the last change with `change.t <= t`.
  Refinements, TS and Python (`check_signal_state_chunk`), in field order, one issue per defect, a
  value outside its own base bound left to that bound (R-01): `endSeconds > startSeconds`
  (`INVARIANT_VIOLATED` at `/endSeconds`); `tlsId` unique (`DUPLICATE` at the later
  `/signals/{i}/tlsId`); `initial` and each change `state` have `linkCount` characters
  (`INVARIANT_VIOLATED` at `.../initial` and `.../changes/{c}/state`); a change `state` differs from the
  state before it (same path and code); each `t` is in `(startSeconds, endSeconds]` (`OUT_OF_RANGE` at
  `.../changes/{c}/t`) and strictly increasing (`INVARIANT_VIOLATED`, same path).
- **Deviation from Requirement 5.3: `INVALID_FORMAT`, not `INVALID_VALUE`.** A state character outside
  `CONNECTION_STATES` fails the state pattern `^[Mm=swZ\-OoGgruYy]+$` (built from `CONNECTION_STATES`)
  with the generic `INVALID_FORMAT`. `INVALID_VALUE` is not in `FIELD_ERROR_ENTRY_CODES`, and adding a code
  would change the closed vocabulary that every consumer enumerates, for no behavioral gain.
  `CONNECTION_STATES` is now also a Python constant (`simtj_contracts._generated.constants`), so the
  strategy and any consumer share one alphabet.
- **`MAX_TLS_LINK_COUNT` (new, derived).** `MAX_TLS_LINK_INDEX + 1` = 1,024, the bound of `linkCount` and of a
  state string's length. The design wrote `MAX_TLS_LINK_INDEX_PLUS_ONE`; a bound used as a maximum must be
  a named `BOUNDS` entry, and this is the same value.
- **Signal constants (A-04), hypotheses until measured.** `src/constants/signals.ts` (no imports, so
  `bounds.ts` can import it): `SIGNAL_CHUNK_SECONDS` 600 and `DEFAULT_SIGNAL_HEAD_LIMIT` 4,096 (exported
  to Python by `python-constants.ts`, parity-tested; they bound no field), and `MAX_SIGNAL_STATE_KEYS` 100,
  `MAX_SIGNALS_PER_CHUNK` 2,000, `MAX_SIGNAL_CHANGES_PER_CHUNK` 20,000 and `MAX_SIGNAL_CHUNK_BYTES`
  8,388,608 (8 MiB), all four in `BOUNDS`. Reasoning, not measurement: `MAX_RUN_DURATION_SECONDS /
  SIGNAL_CHUNK_SECONDS` is 12 chunks, so 100 leaves room for a 10x smaller chunk period;
  the Zona Río dev network has 526 junctions (DC-41) and a signalized subset, so 2,000 per chunk is
  about 4x the whole junction count; 20,000 changes is one change every 30 ms of a 600 s chunk and far
  above a 90 s cycle; `MAX_SIGNAL_CHUNK_BYTES` is a reader and producer ceiling that no schema can
  enforce, like `MAX_NETWORK_GEOMETRY_BYTES`. **The final values wait for the measured size of the Zona
  Río fixture signal output (X-03); none of these is a measured number.** `MAX_SIGNAL_CHANGES_PER_CHUNK`
  caps each Signal_Change_List's `changes`, as the design places it; the whole chunk is bounded by
  `MAX_SIGNALS_PER_CHUNK` times that and by `MAX_SIGNAL_CHUNK_BYTES`.
- **`ResultManifest` additions (all optional).** `signalStateKeys`, `signalStateChunks` (items titled
  `SignalStateChunkRange`, so the generated Pydantic class does not collide with the document) and
  `inputSummary` (`InputSummary`: `transitRouteCount` 0 to `MAX_OPERATIONS_PER_PATCH_SET`,
  `signalizedJunctionCount` 0 to `MAX_NETWORK_GEOMETRY_JUNCTIONS`). **Absent versus empty:** an
  absent `signalStateKeys` means signal states were not recorded for the run (a run from before
  `3d-sumo-scene`, or a Runner that does not export them); an empty `signalStateKeys: []` means they
  were exported and the network has no signalized junction. A reader shows "no signals recorded" for the
  first and draws no signal heads, without a notice, for the second. Refinements (`refineSignalStates`,
  `check_signal_state_keys`): unique keys (`DUPLICATE` at `/signalStateKeys/{k}`); `signalStateChunks`
  needs a key list and one entry per key (`INVARIANT_VIOLATED` at `/signalStateChunks`); `chunkIndex` is
  position + 1; `start < end`; `end <= durationSeconds` (`OUT_OF_RANGE`); ordered and non-overlapping
  (touching is allowed). On a SUCCEEDED manifest every signal key needs an `artifactChecksums` entry
  (`INVARIANT_VIOLATED` at `/artifactChecksums`, the metrics, trajectory and edge-metrics rule).
- **`artifactChecksums` bound.** It was `MAX_TRAJECTORY_KEYS` (9,999) and could not hold the trajectory
  and signal checksums together. New derived `MAX_ARTIFACT_CHECKSUMS` = `MAX_RESULT_URLS`, one entry per
  presignable key. Loosening a maximum is compatible. It also gives `artifactChecksums` its own bound
  fixture (`bound-MAX_ARTIFACT_CHECKSUMS`), which the old shared bound never produced.
- **`RunResultsView`.** Shape unchanged. Every `signalStateKeys` entry is one more `urls` entry (its
  `s3Key` equals the key). `MAX_RESULT_URLS` rises from 10,001 to 10,101 (`MAX_TRAJECTORY_KEYS +
  MAX_SIGNAL_STATE_KEYS + 2`: every trajectory chunk, every signal chunk, metrics, edge metrics).
  There is no schema rule tying `urls` to the manifest, as before; `services/simulation` builds the list.
- **Key_Builder `signalStateChunkKey` / `signal_state_chunk_key`.** Takes `{ projectId, runId,
  chunkIndex }`, not `(runId, chunkIndex)` as the task text says, because every key lives under
  `projects/{projectId}/runs/{runId}/outputs/`, like `runTrajectoryKey`. Result:
  `.../outputs/signal-states-{NNNN}.json.gz`, `chunkIndex` 1 to 9,999 and 4 digits (the key range is
  wider than the 100 the schema allows, as for trajectories). `parseKey` inverts it (kind
  `runSignalState`). `runOutputKey` now also rejects the names `signal-states-NNNN.json.gz`, so one key
  has one builder; no earlier valid name is a signal state name.
- **Default demand `1.1.0`: named, not yet the default.** `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` stays
  `default-demand-1.0.0`, and the new `DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT` is `default-demand-1.1.0`
  (TS and Python). Task 1.3 asked for the switch, but this repository's producers read the constant
  and have no `1.1.0` table: `packages/demand` labels its single `1.0.0` table with the constant,
  `services/api` stamps new builds with it, and `packages/geospatial` writes it into the committed
  default-zones fixture. Switching it first would label `1.0.0` volumes as `1.1.0` (a mislabeled
  hypothesis) and break `packages/demand` (`test_default_assumptions.py::test_table_hash_is_pinned_to_its_version`,
  `test_default_fixture_rebuild.py::test_default_fixture_rebuilds_with_identical_checksums`),
  `packages/geospatial` (`zona-rio-default-zones.test.ts` "regenerates the committed files
  byte-for-byte") and `tests/e2e/default-demand/default-demand.spec.ts` (four literal `1.0.0`
  expectations). `ASSUMPTIONS_VERSION_PATTERN` already accepts both versions, so every `1.0.0`
  document stays valid and a `1.1.0` document is valid today (new fixture
  `valid/default-demand-inputs/1.0.0/example-assumptions-1.1.0.json`). **Follow-up, one line:** when
  `3d-sumo-scene` task 5 (`packages/demand` `1.1.0` table, 87/5/8) and its dependents land, a
  contracts-only PR sets `DEFAULT_DEMAND_ASSUMPTIONS_VERSION = DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT`
  (and drops the `_NEXT` constant or keeps it as an alias), moving the pinned hash, the rebuilt fixture
  and the e2e literals in the same sequence.
- **Growth rule `append-signal-changes`** (`src/tools/growth-rules.ts`, `simtj_contracts/fixtures.py`, a
  committed vector in `fixtures/growth-rules/vectors.json`). The 20,001-change bound fixture is a
  recipe, and no earlier rule keeps `t` strictly increasing and every state different from the one
  before, so one rule was added to both registries in this PR (the DC-23 rule).
- **Arbitraries.** `signalStateChunkArbitrary` and the Hypothesis strategy `signal_state_chunks()`;
  `resultManifestWithChunksArbitrary` and `result_manifests()` now draw the signal fields (absent,
  `[]`, one or two aligned chunks) and an optional `inputSummary`.
- **Dependents.** `containers/sumo-runner` writes the chunks, `signalStateKeys`, `signalStateChunks` and
  `inputSummary`; `services/simulation` validates and presigns them; `packages/demand` and
  `services/api` take the `1.1.0` table (tasks 3 to 6 of `3d-sumo-scene`); `docs/DATA_MODEL.md` and
  `docs/CONTRACT_EXAMPLES.md` (outside this package, no agent owner) should name the new fields.

#### DC-44 addendum — `DefaultProfile` motorcycle share and rate (geo-agent blocker, 3d-sumo-scene task 5.3)
The `default-demand-1.1.0` table (87/5/8) has a motorcycle share, but `DefaultProfile.vehicleClassSplit`
was strict `{passenger, truck}`, so a `1.1.0` `DemandRevisionManifest` could not be written. Widened
additively; every existing document and fixture stays valid and no `schemaVersion` moves.
- **`vehicleClassSplit.motorcycle`** (optional share in `[0, 1]`). Absent counts as 0. The RF-38 sum
  check is now `passenger + truck + (motorcycle ?? 0) = 1` within `SLICE_SHARE_SUM_TOLERANCE` (TS
  `DefaultProfileSchema`, Python `check_default_profile(motorcycle_share=...)`). Still no other class (`bus`
  stays `UNDECLARED_PROPERTY`).
- **`motorcycleVehiclesPerHour`** (optional, `0..MAX_VEHICLES_PER_HOUR_PER_CELL`, an integer like the other
  rates).
- **Version tie, on the manifest.** The profile does not carry the version, so the check sits in the
  `DemandRevisionManifest` refinement (RF-38): a motorcycle share or rate with an `assumptionsVersion`
  below `default-demand-1.1.0` is `INVARIANT_VIOLATED` at the motorcycle field's own path
  (`/assumptions/defaultProfile/vehicleClassSplit/motorcycle` or `.../motorcycleVehiclesPerHour`). Versions
  compare numerically (`1.10.0` > `1.9.0`). Skipped when the version is absent (`refineOrigin` already
  reports that). TS `assumptionsVersionAtLeast110`, Python `assumptions_version_at_least_1_1_0` and
  `check_default_profile_motorcycle_version`. A `1.1.0` manifest without motorcycle fields is still valid.
- **Fixtures.** Valid `demand-revision-manifest/1.0.0/default-assumptions-1.1.0-motorcycle.json`. Invalid
  `profile-motorcycle-share-on-1-0-0`, `profile-motorcycle-rate-on-1-0-0`,
  `profile-split-with-motorcycle-not-one`, `profile-motorcycle-rate-negative`.
- `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` is unchanged (`default-demand-1.0.0`).

### DC-45 — Live telemetry carries every vehicle (ADR-013): `part`/`partCount`, `vehicleType`, per-part cap

**Chosen.** The per-sample vehicle cap of DC-3 (200) is removed as a product
limit. One telemetry sample taken at one simulation time may be split into
`partCount` parts. Every part is its own `run.telemetry` event carrying the same
`simTimeSeconds`. Parts of one sample do **not** share the event `sequence`:
`isNewerEvent` (11.9) accepts an event only when its `sequence` is strictly
greater than the last one seen, so parts with an equal `sequence` would be
dropped as stale. Each part gets the next `sequence`; the parts of one sample are
consecutive, carry equal `simTimeSeconds`, and numbers `part` 1..`partCount`. A
consumer starts a new sample when it sees `part` 1 and treats the sample as
complete when it has seen `partCount` parts. New and changed names:

- `TelemetrySample.part` (int, 1..`MAX_TELEMETRY_PARTS`) and
  `TelemetrySample.partCount` (int, 1..`MAX_TELEMETRY_PARTS`), both required.
  RF-41: `part` ≤ `partCount`, one `INVARIANT_VIOLATED` at `/part` (nested as
  `/sample/part` on a `run.telemetry` event). The Python twin is
  `check_telemetry_sample` and the refined `TelemetrySample` / `RunTelemetryEvent`.
- `TelemetryVehicle.vehicleType`, optional, the open pattern
  `^[a-z][a-z0-9_]{0,31}$` of `TrajectoryChunk` (`VehicleTypeSchema`), so the
  browser can draw a type icon and falls back to a generic marker for an unknown
  or absent type.
- `MAX_TELEMETRY_VEHICLES` is **removed** (not aliased). An alias would have to
  keep 200 or silently change meaning; a removal makes every consumer fail to
  compile or import, which is the signal we want.
- `MAX_TELEMETRY_VEHICLES_PER_PART` = **260**, `MAX_TELEMETRY_PARTS` = **80**
  (safety ceiling: 80 × 260 = 20,800 vehicles ≥ 20,000).
- `MAX_MQTT_PAYLOAD_BYTES` 65,536 → **131,072**, the AWS IoT Core hard limit per
  message. Raising a bound is MINOR. DC-3 chose 65,536 only to fit 200 vehicles.

**Arithmetic (worst case, UTF-8 JSON).** The bound is derived from the widest
value each field can serialize to, not from typical data:

| Field | Worst case | Bytes |
|---|---|---|
| `{"vehicleId":"` | fixed | 14 |
| `vehicleId` | 128 × `"` (valid per `[!-.0-~]`), each JSON-escaped to `\"` | 256 |
| `","position":[` | fixed | 14 |
| longitude, latitude | `-1.2345678901234567e-100` (24 chars each) + `,` | 49 |
| `],"speedMps":` | fixed | 13 |
| `speedMps` | `1.2345678901234567e-100` | 23 |
| `,"headingDeg":` | fixed | 14 |
| `headingDeg` | same form | 23 |
| `,"vehicleType":"` | fixed | 16 |
| `vehicleType` | 32 chars | 32 |
| `"}` | fixed | 2 |
| **one vehicle** | | **456** |

One part: envelope and sample header (ids at `MAX_ID_SUFFIX_LENGTH` 48,
`sequence` 2^53−1, `part`/`partCount` 80) = 389 bytes, plus 260 × 456 plus 259
commas = **119,208 bytes** (measured in `sizes-and-lifecycle.test.ts`, which
builds that exact document, parses it through the contract and asserts
≤ 120,000). That leaves about 11.9 KB under 131,072. 261 vehicles would also fit
(119,665); 262 would not (120,122), so 260 is a round value under the ~120 KB
budget, not an edge.

**Consequence the producer must know.** 260 is the *schema* ceiling for a
pathological part. Typical vehicles are about 150 bytes (short ids, 6-decimal
numbers), so a producer that fills a part by serialized bytes fits roughly 800
per part and sends far fewer messages than `ceil(n / 260)`. The contract only
guarantees that any part with ≤ 260 vehicles fits; it does not require the
runner to send exactly 260. A producer that splits by bytes must still never
exceed 260 per part and 80 parts per sample, and must report a sample that would
exceed 80 parts as a failure rather than truncate silently.

**Compatibility.** Not a `schemaVersion` bump (1.0.0 is unreleased, see the
CHANGELOG). Required `part`/`partCount` make a message from a runner built
before DC-45 fail validation in a consumer built after it, and the reverse
direction fails on the unknown keys (`strictObject`). Telemetry is transient (not
persisted, one run at a time), so runner, realtime service and web are released
together. `vehicleType` is optional, so an old document with no type still
parses. A single-part sample is `part: 1, partCount: 1`.

**Losing alternatives.** (1) Make `part`/`partCount` optional with an implied 1/1
default: rejected because it makes "absent" and "1 of 1" two spellings of one
state and weakens the `part ≤ partCount` check. (2) Keep `MAX_TELEMETRY_VEHICLES`
as a deprecated alias at 200: rejected, see above. (3) Pack telemetry in a
compact array form to fit more per message: rejected here, it changes the whole
telemetry shape and is a separate measurable optimization once real payload
bytes exist.

### DC-44 follow-up — `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` is `default-demand-1.1.0`
The user approved activating the `1.1.0` table (87/5/8 passenger/motorcycle/truck, a synthetic hypothesis).
`DEFAULT_DEMAND_ASSUMPTIONS_VERSION` now equals `DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT` (`default-demand-1.1.0`)
in TS and Python; `_NEXT` stays as an alias so no importer breaks. `ASSUMPTIONS_VERSION_PATTERN` is unchanged,
so every `default-demand-1.0.0` document and fixture stays valid, and no fixture needed a new value (the
committed contract fixtures carry literal versions, not the constant). Dependents that must move in the same
sequence: `packages/demand` (pinned table hash, rebuilt fixture, strict xfail), `packages/geospatial`
(`zona-rio-default-zones` fixture regeneration), `tests/e2e/default-demand` literals, and `apps/web` editor
fixtures. Note: rebuilding on a clean checkout rewrites `fixtures/parity/py/*ProjectDeletionRecord*` gzip
files even without this change, so they were left as committed.

### DC-46 — Sidewalk geometry: `SidewalksFeatureCollection` and manifest role `sidewalks` (sidewalk-geometry proposal C-1)

Source: `docs/proposals/sidewalk-geometry.md`, approved by the human, who decided that
**contracts owns the sidewalks shape** (the proposal's open question; `geospatial` owns the
roads shape, gap X-06, so this is a deliberate difference). Scope is the contract only.
Producers (`geo-agent` G-2, G-3) and the consumer (`3d-agent` P-1) come later.

**Chosen.**
- **Manifest.** `NetworkArtifactRole` gains a tenth member, `sidewalks`, after `networkGeometry` (DC-41), and
  `NetworkRevisionManifest` moves from `1.0.0` to `1.1.0`. The reader pattern accepts
  `1.0.x` and `1.1.x`, so a manifest written before this change still parses. A manifest with
  no `sidewalks` entry means the revision has no sidewalk data; a reader falls back and does
  not treat it as an error. A `1.2.0` manifest is rejected with `UNSUPPORTED_SCHEMA_VERSION`.
  `CURRENT_SCHEMA_VERSION` takes the raised value from one override table in
  `primitives/schema-version.ts`.
- **Key.** `networkSidewalksKey` (Python `network_sidewalks_key`) builds
  `projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/sidewalks.geojson`, and
  `parseKey` returns kind `networkSidewalks`. `docs/DATA_MODEL.md` lists it.
- **Document.** `SidewalksFeatureCollection` (kebab dir `sidewalks-feature-collection`), a
  document contract at `1.0.0`: `{ type: "FeatureCollection", schemaVersion, networkRevisionId,
  visualOnly, dataLabel, features }`.
  - `visualOnly` is the literal `true`. `false` is rejected at `/visualOnly`.
  - **`dataLabel` (the proposal's "to confirm") is the literal `DECORATIVE_SIDEWALKS`**, as the
    proposal suggested. A UI shows it beside the geometry. The losing candidate was a free
    enum; one literal leaves no way to label sidewalk geometry as observed.
  - `features` is bounded by `MAX_SIDEWALK_FEATURES` = `2 * MAX_INDEX_EDGES +
    MAX_INDEX_JUNCTIONS` = 150,000: at most one line per side per edge, plus one feature per
    junction for crossings. **`MAX_ROADS_FEATURES` is not in contracts** (it lives in
    `packages/geospatial`, 105,000), so the new constant stands on its own in `bounds.ts` next
    to the other X-06 geometry bounds. It is an upper bound, not a measurement.
  - Feature shapes, with the proposal's names:
    - `source` is `DERIVED_OFFSET`, `OSM_SIDEWALK_TAG`, `OSM_FOOTWAY` (lines) or `OSM_NODE`
      (crossings only).
    - Hosted line (`DERIVED_OFFSET`, `OSM_SIDEWALK_TAG`): id `sw:<hostEdgeId>:<L|R>`, LineString,
      requires `side` (`LEFT`|`RIGHT`), `hostEdgeId`, `osmWayIds` and `offsetMeters`; optional
      `highwayClass`.
    - Footway (`OSM_FOOTWAY`): id `fw:<osmWayId>:<seq>`, LineString, requires `osmWayIds` with at
      least one entry; no `side`, `hostEdgeId` or `offsetMeters`; optional `highwayClass`.
    - Crossing (`OSM_NODE`): id `cr:<osmNodeId>`, Point, requires `osmNodeId`; optional
      `crossing` (the OSM tag value, any lowercase word, so an unknown value never fails a
      build). A crossing cannot have a derived source: inventing a crossing is fabrication.
  - Coordinates are WGS84 `[longitude, latitude]` (the shared `PositionSchema`); a swapped
    position fails `OUT_OF_RANGE` at that position. A LineString has at least 2 positions.
- **Deviation from the proposal, recorded.** The proposal said `offsetMeters` is "present only
  for DERIVED_OFFSET". `OSM_SIDEWALK_TAG` also says its position is derived by offset, so the
  contract requires `offsetMeters` for both hosted sources and forbids it on `OSM_FOOTWAY`.

**Why a flat `properties` and a refinement, not a union of shapes.** A plain Zod union reports
a bound failure inside a member at the feature path (`/features/0 INVALID_TYPE`) and Pydantic
reports it under a member name, so TypeScript and Python disagreed and the bound fixture
generator rejected it. A discriminator must be a top-level key of each member, and the proposal
puts `kind` and `source` inside `properties`. So `properties` is one strict object with the
source-dependent fields optional, `geometry` is a union discriminated on `type` (a real
top-level key), and one refinement, `checkSidewalksFeature` (TS) and `check_sidewalks_feature`
(Python), enforces the per-source table: `kind` agrees with `source`, then geometry type, then
ID prefix, then each governed property is required, optional or foreign. Issues use `REQUIRED`,
`TOO_FEW_ITEMS` and `INVARIANT_VIOLATED`, at the same paths in both languages.

**Not enforced by the contract** (the reader in `@simtj/geospatial`, G-3, checks them):
that an `sw:` ID embeds the feature's own `hostEdgeId` and `side`, that feature IDs are
unique, and that `hostEdgeId` resolves in the revision's `NetworkIdIndex`. A `sidewalks` role
inside a manifest whose `schemaVersion` is `1.0.x` is also not rejected.

**Known parity gap, reused.** A *missing* required literal is `INVALID_ENUM` in TypeScript and
`REQUIRED` in Python (the gap recorded in DC-33). There is no fixture for a missing
`visualOnly`; the wrong-value fixtures cover both languages.

**Fixtures and tests.** `fixtures/valid/sidewalks-feature-collection/1.0.0/` (`mixed`, `empty`),
`fixtures/valid/network-revision-manifest/1.1.0/with-sidewalks.json` (the `1.0.0/full.json`
stays as the old-manifest case), `fixtures/invalid/sidewalks-feature-collection/` (hand-written
cases plus the generated bound cases) and `unknown-artifact-role` for the manifest. Properties
S-1 to S-5 are in `src/network/sidewalks.property.test.ts` (fast-check) and
`test_sidewalks_property.py` (hypothesis, over the TS-written corpus).

**Compatibility.** `NetworkRevisionManifest` `1.0.0` to `1.1.0` is MINOR (new optional enum
member). A reader built before this change rejects a manifest that lists `sidewalks` as
`INVALID_ENUM` on the role, so producers must not write the role until consumers are rebuilt
against this contract. `SidewalksFeatureCollection` is new at `1.0.0`. No existing contract
changed shape, and no existing checksum changed.

### DC-47 — Citywide transit catalog S3 keys (`catalogVersion`, three display keys)
Additive. Adds the first S3 keys that are not project-scoped, for the read-only "transit
routes" map layer. No `schemaVersion` moves and no existing key changes.
- **Version id.** `catalogVersion` matches `TRANSIT_CATALOG_VERSION_PATTERN`
  (`^transit-catalog-[0-9a-f]{12}$`, `src/constants/transit-catalog.ts`, mirrored to Python
  through the generated constants). It is a content-hash prefix: no `latest`, no date. It is a
  new template segment kind (`catalogVersion`), not an `ID_PATTERNS` prefix, because it is
  not a generated `prefix-<slug>` id.
- **Keys.** `transit/catalogs/{catalogVersion}/manifest.json` (`transitCatalogManifest`),
  `.../display/routes.geojson` (`transitCatalogRoutesDisplay`) and
  `.../display/terminals.geojson` (`transitCatalogTerminalsDisplay`). Display files only, fixed
  names. Builders: `transitCatalogManifestKey`, `transitCatalogRoutesDisplayKey`,
  `transitCatalogTerminalsDisplayKey` and the kind-driven `transitCatalogKey(kind, { catalogVersion })`
  (Python: `transit_catalog_*_key(catalog_version=...)`). All derive from `KEY_TEMPLATES`, so
  `parseKey` inverts them. `parseKey` stays unambiguous because every project template starts
  with `projects/` and every catalog template with `transit/catalogs/`, and the segment
  pattern rejects anything but the hash form.
- **Why global keys.** The catalog is one citywide dataset shared by every project. Copying it
  under `projects/{projectId}/` would duplicate third-party data per project and make a
  catalog update a per-project migration. The version is content-addressed and immutable, so a
  project can cite one exactly. It is third-party data (Ruta 664, no stated license) plus
  ODbL-derived data, kept only in the private artifact bucket and served by presigned URL.
- **Why display GeoJSON is separate from the catalog's `routes.json`.** `routes.json` is the
  catalog's analytical record. The display files are simplified, bounded renderings for the map
  layer. Keeping them as separate fixed-name keys lets the web app load only what it draws,
  and lets the display format change without touching the catalog's record.
- **Access is role-only.** Any authenticated role may read these keys, like
  `GET /fixture-boundary`. There is no project membership check because the data belongs to no
  project. The license status is recorded in the catalog manifest, not enforced per request.
- **`PresignedArtifact`: no change.** `role` is a free `ARTIFACT_ROLE_PATTERN` string
  (`^[a-z][A-Za-z0-9]{0,63}$`), not an enum, so `transitRoutes` and `transitTerminals` already
  validate. The role names are a convention for the API handler and the web client.
- **Parity corpus not regenerated.** The committed `keys.jsonl.gz` is unchanged, so the
  Python parity test does not cover the new builders. Property 59 to 61 (TS and Python) cover them
  instead. Adding them to the corpus is a follow-up.

### DC-48 — Transit stop catalog: original route lines, synthetic stops, catalog provenance
Additive. Lets the 85 Ruta 664 catalog routes (DC-47) become real BASE transit routes of a
network revision, built from their original drawn coordinates, with stops held in a separate
catalog. `geo-agent` injects them into `roads.geojson` during study-area preparation; this
decision fixes only the shared shapes.

- **Keys.** `transit/catalogs/{catalogVersion}/original/routes.geojson`
  (`transitCatalogOriginalRoutes`), `transit/stop-catalogs/{stopCatalogVersion}/manifest.json`
  (`transitStopCatalogManifest`) and `.../stops.geojson` (`transitStopCatalogStops`). Builders
  `transitCatalogOriginalRoutesKey`, `transitStopCatalogManifestKey`,
  `transitStopCatalogStopsKey`, kind-driven `transitStopCatalogKey`; Python
  `transit_catalog_original_routes_key`, `transit_stop_catalog_manifest_key`,
  `transit_stop_catalog_stops_key`. All derive from `KEY_TEMPLATES`, so `parseKey` inverts
  them. The stop catalog has its own prefix (`transit/stop-catalogs/`) and its own version
  segment kind, so a stop catalog key never parses as a route catalog key.
- **Version id.** `TRANSIT_STOP_CATALOG_VERSION_PATTERN` = `^transit-stops-[0-9a-f]{12}$`, a
  content-hash prefix like DC-47. No `latest`, no date.
- **Separate catalog.** The route catalog says where a route is drawn. The stop catalog says
  where this tool put stops (every `spacingMeters`, 100 to 2000, along the original line).
  The source has no stop list, so every stop is an assumption: `dataLabel: SYNTHETIC_STOPS`
  (product.md rule 1). The stop catalog manifest carries `routeCatalogVersion`, so a stop
  catalog is always traceable to the exact route catalog, plus the source attribution and the
  license status (`drawnRoutes`, `osmDerived`, `redistribution`) of the third-party drawn map.
- **`TransitStopCatalogStops`.** Point features, WGS84 `[longitude, latitude]`. `stopId` is
  `cstop-<routeKey>-<nnn>` (`CATALOG_STOP_ID_PATTERN`; letters, digits, `_`, `-`, so it is SUMO
  id safe). Not enforced by the contract: that `stopId` embeds its own `routeId` and
  `sequence`, that `distanceAlongMeters` rises with `sequence`, that exactly the first and last
  stop of a route are `terminal`, and that manifest `counts` equal the features. The producer
  and reader check those.
- **`ConversionSettings` 1.1.0.** Optional `transitCatalog { catalogVersion, stopCatalogVersion,
  spacingMeters }`. Headway source `CATALOG_DEFAULT` (the catalog has no headway, so
  `defaultHeadwayMinutes` applies; an assumption like `DEFAULT`). A base `routeId` may be
  `catalog-route-<catalogRouteId>` as well as `osm-route-<relationId>`
  (`BASE_ROUTE_ID_PATTERN`). Catalog routes dropped at preparation go in a new optional list
  `excludedCatalogRoutes [{ catalogRouteId, reason }]` with reasons `CATALOG_ROUTE_UNROUTABLE`,
  `CATALOG_ROUTE_TOO_FEW_STOPS`, `CATALOG_ROUTE_TOO_MANY_STOPS`, `CATALOG_STOP_UNSNAPPABLE`.
  A separate list rather than widening `excludedTransitRoutes`, because that list is keyed by a
  numeric `osmRelationId` and its reason enum is OSM-specific; widening either would change
  the type of an existing field. The `routeId` patterns accepted in `transitRouteHeadwaySources`
  widen (a MINOR change).
- **`IdMapping` 1.1.0.** A transit stop may carry `catalogRef { stopCatalogVersion, stopId }`.
  Rule (RF, `checkIdMappingStops` / `check_id_mapping_stops`): at schemaVersion 1.1.0 or later a
  stop with empty `osmRefs` must have a `catalogRef`, reported as `REQUIRED` at
  `/transitStops/{k}/catalogRef`. 1.0.x documents are exempt: 1.0.x writers emitted
  `osmRefs: []` for stops whose id is not an OSM id, and tightening that would make stored
  documents unreadable. A stop with a `catalogRef` may have empty or non-empty `osmRefs`.
- **Compatibility.** Both bumps are MINOR. A reader built before this change rejects the new
  enum member and the new fields (`UNDECLARED_PROPERTY`, `INVALID_ENUM`), so producers must not
  write them until consumers are rebuilt against this contract. No existing key, field or
  checksum changed. All 1.0.0 `ConversionSettings` and `IdMapping` fixtures still parse.
- **Bounds.** `MIN_STOP_SPACING_METERS` 100, `MAX_STOP_SPACING_METERS` 2000,
  `MAX_STOP_CATALOG_ROUTES` 1000, `MAX_STOP_CATALOG_STOPS` 20000,
  `MAX_STOP_CATALOG_STOP_ID_LENGTH` 77, `MAX_CATALOG_ROUTE_ID_LENGTH` 64,
  `MAX_CATALOG_LINE_METERS` 200000.
- **Properties.** 62 and 63 (keys), 64 (stop catalog documents), 65 (`IdMapping` rule), in TS
  and Python.
### DC-49 — AI Helper chat and memory contracts (ai-planning-agent extension)
The AI Helper is a chat extension of the **existing** planning product agent: no third agent,
no new service, no new ADR. Slice 1 is read-only (explain SUMO terms and the current 2D map
setup, highlight public transit routes in the editor). Signal synchronization proposals and
demand zone criteria updates are later slices. Everything here is additive: eight new
contracts and sixteen new constants, no existing contract changes, no `schemaVersion` moves.
(Numbered DC-49: DC-35 to DC-48 were taken on main while this branch was open.)

- **Contracts.** `HelperChatRequest` (request), `HelperChatResponse` (view),
  `HelperChatContext` (embedded), `HelperMemoryRecord` (embedded),
  `HelperMemoryListRequest` (request), `HelperMemoryListResponse` (view),
  `HelperMemoryClearRequest` (request), `HelperMemoryClearResponse` (view). Source:
  `src/ai/helper-chat.ts` and `src/constants/helper-chat.ts`. None carries `schemaVersion`
  (DC-9). Intended routes: `POST /projects/{projectId}/ai/helper/chat`,
  `GET …/ai/helper/memory`, `POST …/ai/helper/memory/clear`; the routes belong to
  `geo-agent` / `planning-agent`, the contracts do not fix them.
- **Request scope.** `projectId` is required; `areaId`, `scenarioVersionId` and
  `networkRevisionId` are optional, because a user can ask a SUMO question with no map open.
  `sessionId` is client-generated, 16 to 128 characters of `[A-Za-z0-9_-]` (the
  idempotency-key pattern, its own constants). `message` is 1 to `MAX_HELPER_MESSAGE_LENGTH`
  (2,000). `locale` reuses `PlanningLocale` (`en-US`, `es-MX`), required, no default.
- **Idempotency and correlation (tech.md).** A chat turn can write memory and a clear deletes
  it, so both requests carry a required `idempotencyKey`. `correlationId` is server-assigned,
  as on every other AI request: a request that sets it is `UNDECLARED_PROPERTY`. The response
  carries it. The caller is the authenticated identity: `userId` or `userSub` in a body is
  rejected, so memory cannot be read or cleared for another user by naming them.
- **Selection and network revision (RF new).** A selected edge or junction is meaningless
  without its network revision (tech.md: stable IDs are scoped to a network revision), so
  `networkRevisionId` is required whenever `selectedEdgeIds` or `selectedJunctionIds` is not
  empty, `INVARIANT_VIOLATED` at `/networkRevisionId`. A transit-route-only selection does not
  need one. Python twin: `check_helper_chat_request`.
- **Bounds (all †).** Each context list, and the routes of one highlight action, hold at most
  `MAX_HELPER_ID_LIST` = 50. `citations` ≤ `MAX_HELPER_CITATIONS` = 20, `uiActions` ≤
  `MAX_HELPER_UI_ACTIONS` = 5, `reply` ≤ `MAX_NARRATIVE_LENGTH` (8,000, reused), memory `text`
  ≤ `MAX_HELPER_MEMORY_TEXT_LENGTH` = 1,000, memory ID ≤ `MAX_HELPER_MEMORY_ID_LENGTH` = 128,
  a memory page ≤ `MAX_HELPER_MEMORY_PAGE` = 50. `activeTool` is a closed set
  (`SELECT`, `DIRECTION`, `SIGNAL`, `TRANSIT`). **Assumption:** the editor has no tool
  vocabulary today; these four follow its three edit kinds plus selection. `activeTool` is
  optional and widening the set is MINOR.
- **`uiActions` is a discriminated union on `type`, closed.** Slice 1 has
  `highlightTransitRoutes { routeIds: 1..MAX_HELPER_ID_LIST }`. An unknown `type` is
  `INVALID_ENUM` at `/uiActions/{k}/type` in both languages, so a client never runs an action
  it does not understand. A UI action only changes what the editor draws; it carries no
  operation and no patch set. Later slices add members (MINOR) and any change to a scenario
  still goes through the planning approval and mechanical validation gates.
- **Citations.** A discriminated union on `type`: `edge { edgeId }`, `junction { junctionId }`,
  `transitRoute { routeId }`, each with a required `networkRevisionId` and a `source` of
  `NETWORK_REVISION`, `PATCH_SET` or `TRANSIT_CATALOG`. **Memory is not a source**, so a
  reply cannot cite a remembered fact as map or network evidence. IDs are `SumoId`
  (`routeId` as on the transit operations). The inline members are titled
  (`HelperEdgeCitation`, …) so the Pydantic classes have readable names.
- **Memory is context, never a metric.** `HelperMemoryRecord` is `{ memoryId, kind, text,
  createdAt }`, strict, with `kind` one of `summary`, `semantic`, `preference`. It has no
  numeric field and no user field, and a metric or an email key is `UNDECLARED_PROPERTY`.
  The list response carries `contextOnly: true` (a literal) and `disclosure: "AI"`.
  `memoryId` is an opaque string, not a `mem-` ID: the memory store assigns it, and a new ID
  prefix would need parity work with no reader that needs it. `text` is free text the Helper
  wrote, bounded; the contract cannot detect personal data inside it, so the memory writer
  must not store raw user messages or PII (ai-agents.md: logs and prompts are not kept).
- **Clear is explicit.** `scope` is `ALL` or `SELECTED`; `recordIds` (1..50) is present
  exactly when `scope` is `SELECTED`, `INVARIANT_VIOLATED` at `/recordIds` otherwise, so a
  missing or empty list never means "everything". Python twin:
  `check_helper_memory_clear_request`. `HelperMemoryClearResponse.deletedCount` is a safe
  integer ≥ 0.
- **Reply shape.** `HelperChatResponse` is `{ sessionId, reply, citations, uiActions,
  disclosure: "AI", correlationId, usage? }`. `usage` reuses `AiUsage`. It has no metric or
  patch-set field: the Helper explains, it does not estimate (ai-agents.md: never invent a
  number).
- **Fixtures.** `fixtures/valid/helper-*/unversioned/` and `fixtures/invalid/helper-*/`,
  walked by both languages. Hand-written invalid fixtures are tagged criterion `20.3` because
  the Helper has no requirements document yet; retag when `ai-planning-agent` adds one.
  **Known parity gap, unchanged:** a missing required enum or literal is `INVALID_ENUM` in
  TypeScript and `REQUIRED` in Python (DC-33), so there is no fixture for a missing
  `scope`, `disclosure` or `contextOnly`.
- **Tests.** `src/ai/helper-chat.test.ts` (examples, fixture boundary, Properties H1 to H6)
  and `python/src/simtj_contracts/test_helper_chat.py` (examples, Properties H2 and H3).
  The properties are numbered H1 to H6 until the Helper has a spec with `Property N` numbers.
- **Follow-ups (owned elsewhere, not done here).** `planning-agent`: implement the chat tool
  surface (read-only network, patch-set and transit-catalog tools; memory behind the caller's
  identity) and validate model output against `HelperChatResponse`. `geo-agent` /
  `infra-agent`: routes, authorization (a new permission row in the access matrix, which is
  a separate contracts PR) and AgentCore Memory wiring. `map-editor-agent`: consume
  `highlightTransitRoutes`. The access matrix has no `ai:helper` permission yet; this PR
  does not add one.

### DC-50 — `helper.use` permission for the AI Helper (chat, memory list, memory clear)

- **Decision.** The access matrix gains a 23rd permission, `helper.use`, a Write_Permission
  (clearing memory mutates state). Grants follow `proposal.request` and `evaluation.request`:
  `simtj-admin` and `simtj-scenario-admin` `ALLOW`; `simtj-scenario-runner` and `simtj-player`
  `DENY`. Reason: AI request permissions are withheld from Runner and Player to bound Bedrock
  cost (`docs/ACCESS_CONTROL.md`).
- **One permission, three routes.** Helper chat, memory list and memory clear (DC-49) all
  require `helper.use`. There is no separate `helper.memory.*` permission: a caller who may
  chat may read and clear its own memory, and a caller who may not chat has no memory.
  Memory stays behind the caller's identity (DC-49); the permission does not widen it.
- **Placement.** Inserted after `evaluation.view` in `PERMISSIONS`. The order is not
  load-bearing for authorization, but the generated Python tuple and the parity fixture
  `fixtures/parity/py/constants.json` follow it.
- **Doc.** `docs/ACCESS_CONTROL.md` gains the `helper.use` row; `access.test.ts` and
  `test_authz.py` parse that table cell by cell, so doc and matrix cannot drift.
- **Follow-ups (owned elsewhere).** `geo-agent` / `infra-agent`: route authorization for the
  three Helper routes calls `authorize(role, 'helper.use', ...)`. `web-shell-agent` /
  `map-editor-agent`: any exhaustive `Record<Permission, ...>` in `apps/web` needs the new
  key (see the PR description for the files that fail typecheck, if any).

### DC-51 — AI Helper reads scenario configuration (scenario, version, demand, zone set, runs, metrics)
Additive extension of DC-49 so the Helper can explain a scenario's configuration and cite
what it read. No new contract, no `schemaVersion` move.

- **Request.** `HelperChatRequest` gains optional `scenarioId` (the `scn-` ID schema).
  A scenario version ID is scoped to its scenario, so `scenarioId` is present whenever
  `scenarioVersionId` is: `INVARIANT_VIOLATED` at `/scenarioId`, in the TS `.superRefine` and
  in the Python twin `check_helper_chat_request` (new keyword parameters
  `has_scenario_version_id`, `has_scenario_id`, default `False`). A `scenarioId` alone is
  valid. **Compatibility.** A client that sent `scenarioVersionId` without `scenarioId` is now
  rejected; this is the one tightening, requested explicitly. The seed
  `valid/helper-chat-request/unversioned/map-setup-with-selection.json` and the bound seed
  gained `scenarioId`.
- **Vocabulary.** `HELPER_CITATION_SOURCES` gains `SCENARIO`, `SCENARIO_VERSION`,
  `DEMAND_REVISION`, `ZONE_SET`, `RUN`, `RESULT_MANIFEST`. `HELPER_CITATION_TYPES` gains
  `scenario`, `scenarioVersion`, `demandRevision`, `zoneSet`, `run`, `metric`. Existing values
  and order are kept (new ones appended). **Memory is still not a source or a type.**
- **Citation shapes** (all strict, all carry `networkRevisionId` and `source` like the
  existing three, except where stated):
  `scenario { scenarioId: scn- }`,
  `scenarioVersion { scenarioId: scn-, scenarioVersionId: v000001 form }`,
  `demandRevision { demandRevisionId: demand- }`,
  `zoneSet { zoneSetRevisionId: zones- }`,
  `run { runId: run- }`,
  `metric { metric: one of D02_METRICS, runId: run-, source: 'RESULT_MANIFEST' }`.
  Each id field uses the id schema of its type, so a wrong prefix or a malformed version ID is
  `INVALID_FORMAT`. `v000000` is `INVARIANT_VIOLATED` in TypeScript only: the Python models
  do not enforce RF-27 (the gap tracked in DC-27), so there is no invalid fixture for it. A `scenarioVersion` citation carries `scenarioId` because
  a version ID is meaningless without it. `source` is otherwise not tied to `type` (a
  `scenarioVersion` may come from `SCENARIO_VERSION` or `PATCH_SET`); only `metric` is pinned.
- **Truthfulness (product.md rules 1, 2, 5).** A metric citation can only have
  `source: 'RESULT_MANIFEST'`, so a number cannot be cited from memory, a patch set or a
  narrative; any other source is `INVALID_ENUM` at `/citations/{k}/source`. The metric name is
  a D-02 metric and it is bound to a run ID. Demand cited as `demandRevision` is **synthetic**:
  a reply that describes it must say so, and must not present it as observed traffic. A run's
  numbers are simulated output. The contract cannot check reply prose; the planning agent's
  grounding rules apply.
- **Python path normalizer.** The `metric` member's tag (`type: "metric"`) equals its field
  name `metric`, so Pydantic's loc `('citations', 0, 'metric', 'runId')` was read as a path
  through the `metric` field. `_normalize_loc` now drops a segment that equals the element's
  `type` value when it names a scalar and another segment follows; a scalar has no sub-path,
  so the segment can only be the union tag. Fixtures `citation-metric-*` pin the TS paths.
- **Arbitraries and tests.** `helperChatRequestArbitrary` emits `scenarioId` whenever it emits
  a version; `helperCitationArbitrary` covers the six new types (metric pinned to
  `RESULT_MANIFEST`). Examples in `src/ai/helper-chat.test.ts`; fixtures under
  `fixtures/valid/helper-chat-*` and `fixtures/invalid/helper-chat-*`, tag `20.3` as in DC-49.
- **Follow-ups (owned elsewhere).** `planning-agent`: read-only tools for scenario, version
  and patch set summary, demand revision, zone set, runs and result manifests; cite per the
  shapes above. `geo-agent` / `infra-agent`: route authorization for those reads.
### DC-52 — AI Helper understands the replay being watched (run and playback context)
Additive extension of DC-49 and DC-51 so the Helper can answer about the 2D or 3D replay of a
finished run, not only the editor. No new contract and no `schemaVersion` move (request
views carry none, DC-9).
- **Request.** `HelperChatRequest` gains optional `runId` (the `run-` ID schema). A run belongs
  to a scenario, so `scenarioId` is present whenever `runId` is: `INVARIANT_VIOLATED` at
  `/scenarioId`, the same rule as DC-51 (one issue even when `scenarioVersionId` is also
  present). `scenarioVersionId` is not required with `runId`.
- **Context.** `HelperChatContext` gains optional `playback` (`HelperPlaybackContext`, strict):
  `mode` (`REPLAY` | `LIVE`), `view` (`2D` | `3D`), `simTimeSeconds` (finite number in
  `[0, MAX_RUN_DURATION_SECONDS]`), `durationSeconds` (integer in `[MIN_RUN_DURATION_SECONDS,
  MAX_RUN_DURATION_SECONDS]`, as on a run), `playbackRate` (finite number in `[MIN_HELPER_PLAYBACK_RATE, MAX_HELPER_PLAYBACK_RATE]` = 0.25 to 16),
  `paused` (boolean), `layers` (at most `MAX_HELPER_PLAYBACK_LAYERS` = 5 of `congestion`,
  `lanes`, `arrows`, `signals`, `pedestrians`) and optional `followedVehicleId` (a SUMO ID).
  `playback` requires `runId`: `INVARIANT_VIOLATED` at `/runId`. There is no free text and no
  other number. The check order is `/networkRevisionId`, `/scenarioId`, `/runId`, in TS and in
  the Python twin `check_helper_chat_request` (new keyword parameters `has_run_id`,
  `has_playback`, default `False`).
- **Vocabulary.** The contracts had no LIVE/REPLAY constant (only the playback app's local
  type), so `HELPER_PLAYBACK_MODES` is new. The rate is a range, not a set: the
  playback app offers 0.25, 0.5, 1, 2, 4, 8 and 16 (`PLAYBACK_SPEEDS` in `@simtj/playback`), but a
  set of fractional literals generates a Pydantic type that accepts any float (`Literal[1, 2, 4, 8, 16]
  | float`), so the range is the only form both languages enforce alike. Layer names follow the playback
  feature: the congestion overlay, the three scene switches `lanes`, `arrows`, `signals`
  (`DEFAULT_SWITCHES` in `SceneControls.tsx`) and the pedestrian layer. The suggested name
  `directionArrows` was not used because the feature calls the switch `arrows`.
- **No timeline citation.** `RunMetrics` is five scalars (D-02), `EdgeMetrics` is one
  aggregate per edge, and trajectory chunks are per-vehicle frames. No artifact holds a
  per-time-step aggregate such as stopped vehicles or mean speed. A `timeline` citation would
  point at a number no result manifest contains, so it is not added. Until a run artifact
  defines such a series (a contracts PR plus `simulation-agent` output), the Helper can name
  the moment (`simTimeSeconds`) and the view, and can cite whole-run D-02 metrics, but cannot
  cite "at this moment" aggregates. Anything it says about the current instant is not backed
  by a citation and must not be stated as a number.
- **Truthfulness.** `mode` is passed so the reply can say LIVE or REPLAY (product rule 3).
  The output is simulated, and the demand behind it synthetic; the planning agent's grounding
  rules apply to replay answers as to the others.
- **Compatibility.** Fully additive: a client that sends neither field is unaffected.
- **Arbitraries, tests, fixtures.** `helperPlaybackContextArbitrary`; request arbitrary emits
  `runId` and `scenarioId` whenever `playback` is present. Examples in
  `src/ai/helper-chat.test.ts` and `test_helper_chat.py`; fixtures `valid/helper-chat-request/
  unversioned/replay-*.json`, `run-without-playback.json`, `valid/helper-chat-context/
  unversioned/replay-live.json` and `invalid/helper-chat-request/{run-*,playback-*}`.
- **Follow-ups (owned elsewhere).** `web-shell-agent` / `3d-agent`: send `runId`, `scenarioId`
  and `playback` from the replay page. `planning-agent`: ground replay answers in the run
  and its manifest.

### DC-53 — AI Helper knows the selected signals and where the user is looking (map focus)
Additive extension of DC-49 and DC-52 so the Helper can answer about the traffic signals the
user selected and the part of the map in view, in the editor and in the 2D or 3D replay. No new
contract and no `schemaVersion` move (request and view shapes carry none, DC-9).
- **Signals.** `HelperChatContext` gains `selectedSignalIds`: at most `MAX_HELPER_ID_LIST` (50)
  SUMO traffic-light (`tlLogic`) IDs, each a `SumoIdSchema`. No dedicated `TlsIdSchema` exists and a
  tlLogic ID is a SUMO ID, so none was added. It is **optional with no default**, so a client that
  predates it, and a stored context, parse and round-trip unchanged. The three existing arrays stay
  required.
- **Focus.** `HelperChatContext` gains optional `focus` (`HelperMapFocus`, strict):
  `center` (the repo's `PositionSchema`, WGS84 `[longitude, latitude]`, longitude -180 to 180,
  latitude -90 to 90), `zoom` (finite number 0 to `MAX_HELPER_FOCUS_ZOOM` = 24), optional
  `bearing` (0 to `MAX_HELPER_FOCUS_BEARING` = 360 degrees), optional `pitch` (0 to
  `MAX_HELPER_FOCUS_PITCH` = 85 degrees) and optional `bounds` (`HelperFocusBoundsSchema`).
  There is no free text and no other field.
- **Bounds.** `[west, south, east, north]`, each in longitude or latitude range, with `west < east`,
  `south < north` and `east - west` and `north - south` both at most
  `MAX_HELPER_FOCUS_SPAN_DEGREES` = 0.2. A violation is one `INVARIANT_VIOLATED` at
  `/context/focus/bounds` (`/focus/bounds` on a bare context). The existing `BboxWgs84Schema` was not
  reused: it has no coordinate range and no span cap. Python enforces the rule in
  `check_helper_focus_bounds` and in the `HelperChatContext` and `HelperChatRequest` validators; a
  bounds value that already fails a range check reports only the range issue in Python, while TS
  also reports the ordering or span issue when both apply.
- **Revision.** `networkRevisionId` is present whenever `selectedEdgeIds`, `selectedJunctionIds`
  or `selectedSignalIds` is not empty, or `context.focus` is present: `INVARIANT_VIOLATED` at
  `/networkRevisionId`. The rule extends DC-49 in place (TS `superRefine`; Python
  `check_helper_chat_request`, new keyword parameters `has_selected_signal` and `has_focus`, default
  `False`). A focus names a revision because it is the view of that network, not of the basemap.
- **Citation.** `HelperCitation` gains `trafficSignal` (`signalId`, `networkRevisionId`, `source`);
  `source` is `NETWORK_REVISION` or `PATCH_SET` only (`HELPER_SIGNAL_CITATION_SOURCES`), so a signal
  cannot be cited from a run, the transit catalog or memory. `HELPER_CITATION_TYPES` gains
  `trafficSignal`, placed after `junction`.
- **Constants.** `MAX_HELPER_FOCUS_ZOOM`, `MAX_HELPER_FOCUS_BEARING`, `MAX_HELPER_FOCUS_PITCH` and
  `MAX_HELPER_FOCUS_SPAN_DEGREES` are new †-bounds, exported in TS and Python.
- **Compatibility.** A client that sends neither field is unaffected. A strict old parser rejects a
  new `selectedSignalIds` or `focus` as undeclared, so deploy consumers before producers.
- **Arbitraries, tests, fixtures.** `helperMapFocusArbitrary`; the context arbitrary emits both new
  fields and the request arbitrary adds `networkRevisionId` whenever either is present. Examples in
  `src/ai/helper-chat.test.ts` and `test_helper_chat.py`; fixtures
  `valid/helper-chat-context/unversioned/{signals-and-focus,focus-center-only}.json`,
  `valid/helper-chat-request/unversioned/signal-and-focus.json` (idempotency key
  `idem-helper-focus-context`), `valid/helper-chat-response/unversioned/reply-with-traffic-signal-citation.json`,
  `invalid/helper-chat-request/{signal-selected-without-network-revision,focus-without-network-revision,
  focus-bounds-reversed,focus-bounds-too-wide,focus-zoom-too-high,focus-free-text}` and
  `invalid/helper-chat-response/citation-traffic-signal-from-run`. The generated `bound-*`
  fixtures gain the new bounds, with readable seeds in `bound-fixture-seeds.ts`.
- **Follow-ups (owned elsewhere).** `web-shell-agent`, `map-editor-agent`, `3d-agent`: send
  `selectedSignalIds`, `focus` and `networkRevisionId` from the editor and replay pages.
  `planning-agent`: ground signal answers in the network revision and cite `trafficSignal`.

### DC-54 — `helper.use` granted to every role (supersedes the role part of DC-50)
- **Decision.** `simtj-scenario-runner` and `simtj-player` now `ALLOW` `helper.use`; every
  role can use the AI Helper (Spín). User decision. `evaluation.request`, `proposal.request`
  and `proposal.approve` are unchanged.
- **Reason.** Helper cost is bounded by the chat route throttle (1 rps, burst 3) and the
  per-turn tool and token caps, so withholding it by role is no longer needed. DC-50's
  permission, one-permission-three-routes rule and placement stand; only its Runner and
  Player `DENY` is superseded.
- **Doc and tests.** `docs/ACCESS_CONTROL.md` row is `Y | Y | Y | Y`; the exhaustive TS and
  Python access tests and the authorize property test follow it.
- **Amendment (2026-11-28): Requirement 23.23 and Property 33.** The 3D Player is denied every
  Write_Permission except `helper.use`, whose only write is clearing the caller's own Helper
  memory. The exception list is the exported `PLAYER_WRITE_EXCEPTIONS` (`['helper.use']`); a test
  pins it so it cannot grow silently.
### DC-55 — AI Helper scenario edit proposals (ai-planning-agent Requirement 17, tasks 15.1 to 15.3)
Contract delta so the Helper can return one validated proposal that the user accepts or rejects
in the chat. It adds no service and no write path: a scenario version still comes only from the
Approval_Endpoint. Records `ai-planning-agent` A-24 (and A-26, A-28, A-29) and the DC-49
follow-up that `uiActions` gains a member in a MINOR change.
- **Two action members, two schemas.** The browser receives `reviewScenarioProposal`
  (`HelperChatResponse`). The product agent returns `proposeScenarioEdit`
  (`HelperAgentChatResponse`), which has no `proposalId`, `candidateId`, `scenarioId`,
  `sourceScenarioVersionId` or `networkRevisionId`: the Helper_API takes those from the request it
  already validated and from the IDs it mints, never from model output. Each schema rejects the
  other's member at `/uiActions/{i}/type`, so a model cannot forge a stored proposal and a browser
  never receives a draft. `HelperUiActionSchema` stays a discriminated union, so an unknown `type`
  still fails loudly (DC-49, criterion 55).
- **Literal flags (17.18).** A review action carries `requiresUserApproval: true`, `validated: true`
  and `simulated: false` as literals and has no metric field. The card reads them and never infers.
- **Bounds.** 1 to `MAX_HELPER_PROPOSAL_OPERATIONS` (20, at most `MAX_OPERATIONS_PER_PATCH_SET`)
  operations of the existing `OperationSchema` union; `computedChange` has at most 20 entries.
  `rationale`, `assumptions` and `risks` reuse the `PlanningCandidate` schemas, so the bounds cannot
  drift. At most one proposal action per reply (17.5, 17.11).
- **`HelperComputedChange`.** `field` is `phaseDurationSeconds`, `cycleSeconds` or `headwayMinutes`;
  `before` and `delta` are nullable when the network holds no prior value. Numbers are finite and
  unbounded above, as for `ComparisonResult` deltas. Not enforced: `delta = after - before`, because
  the spec asks for the shape only and the tool computes the numbers (17.21). A consumer that needs
  the identity checks it.
- **`PlanningProposal` (A-24), version `1.1.0`.** New optional `origin`; `goal` becomes optional.
  RF-14b: `goal` is present exactly when `origin` is absent or `PLANNING_REQUEST`; a `HELPER_CHAT`
  proposal has exactly one candidate with `validated: true`. `INVARIANT_VIOLATED` at `/goal` or
  `/candidates`; Python `check_planning_proposal` takes `origin`, `has_goal` and
  `candidate_validated`. Rejected: filling `goal` with the nearest of the five goals, which would
  present a guess as the user's stated goal.
- **Backward compatibility.** An absent `origin` means `PLANNING_REQUEST`, so every stored 1.0.0
  proposal (no `origin`, with `goal`) parses and passes RF-14b unchanged; the reader accepts 1.0.x
  and 1.1.x. The schema does not tie `origin` to `schemaVersion` 1.1.0, so a 1.0.x document that
  carries `origin` also parses. A reader built before this change rejects a stored `origin`, so
  readers deploy before the Helper_API writes a Helper proposal. `HelperChatResponse` is a view with
  no `schemaVersion`; the spec's "MINOR bump of `HelperChatResponse`" is therefore recorded in the
  changelog and here, not as a version number (DC-9).
- **Type narrowing.** `PlanningProposal.goal` is now optional in TS and Python. The consumers are
  listed in the PR (task 15.3) and are not edited here.
- **Decision records (A-26).** `RejectCandidateRequest` is the empty strict object (the IDs come
  from the path, the caller from the identity). `CandidateDecision` is the 200 body of the reject
  endpoint and the Decision_Record view: `proposalId`, `candidateId`, `decision`
  (`ACCEPTED` or `REJECTED`), `decidedAt`, `correlationId`. New error code `PROPOSAL_DECIDED`
  (409, not retryable) for approve-after-reject and reject-after-accept.
- **Failure keys (A-28).** `HELPER_PROPOSAL_FAILURES` holds the keys of the Helper_API fixed
  messages, not error codes: `PROPOSAL_NOT_ALLOWED`, `PROPOSAL_STALE`, `PROPOSAL_INVALID`,
  `PROPOSAL_UNAVAILABLE` and `PROPOSAL_RATE_LIMITED` (HTTP 200, no card).
- **`MAX_HELPER_TOOL_CALLS` (A-29).** Not a contract constant: it lives with the Helper flow in
  `services/agents/planning`, so the change from 6 to 8 is `planning-agent`'s (task 16.2).
- **Tests and fixtures.** `src/ai/helper-proposal.test.ts` (Properties P1 to P5) and
  `test_helper_proposals.py`. Valid fixtures for each new contract, the 1.1.0 Helper proposal
  without `goal`, and invalid cases: second review action, draft in the public reply, review action
  in the agent reply, two drafts, flag literals, no operations, a metric field, a Helper proposal
  with two candidates, with a goal, with an unvalidated candidate, a planning proposal without a
  goal, and an unknown origin. The property in `undeclared-missing-fields.property.test.ts` skips
  the vacuous deletion case of `RejectCandidateRequest` and expects `/goal` when `origin`
  `HELPER_CHAT` is deleted, because removing it turns the document into a planning-request proposal.
- **Follow-ups (owned elsewhere).** `planning-agent` (tasks 16, 19): return `HelperAgentChatResponse`
  and narrow `goal`. `geo-agent` (task 17): validate, persist and replace the draft, and add the
  reject endpoint. `map-editor-agent` and `web-shell-agent` (tasks 18, 20): the card, and narrowing
  `goal` in the proposal panel. `docs/DATA_MODEL.md` and `docs/CONTRACT_EXAMPLES.md` are outside
  this package; their owners add the Helper proposal shapes.
### DC-56 — Patch set operations `ADD_TRAFFIC_SIGNAL` and `REMOVE_TRAFFIC_SIGNAL`
The 2D editor can add and remove traffic signals. Until now a patch set could only change phase
durations (`SET_SIGNAL_PHASE`) on a junction that already had a signal.
- **Scope.** MVP scope widens from signal phase timing only to add and remove a signal. Moving a
  signal is explicitly out of scope. `product.md` lists "traffic-signal phase timing" under MVP;
  that line needs a human-approved update outside this package.
- **Shapes.** Two strict operations, each `opId`, `type` and `junctionId` (`SumoIdSchema`), and
  nothing else. `OPERATION_TYPES` and the discriminated union grow from five to seven members.
  `PatchSet` moves to `schemaVersion` `1.1.0` (see Versioning below). A strict older parser
  rejects the new types, so deploy consumers before producers.
- **ADD semantics.** The junction takes SUMO's default tlLogic program for that junction. Phases
  are edited afterward with `SET_SIGNAL_PHASE`. The junction must have no signal in the base
  network revision. That rule needs the network, so scenario-engine enforces it; the schema does
  not.
- **REMOVE semantics.** The operation deletes the junction's tlLogic. Any pending
  `SET_SIGNAL_PHASE` operation for that junction becomes invalid. scenario-engine rejects it,
  naming the junction.
- **Target key.** Both new operations have the key `signalProgram` + `junctionId`, so RF-02 rejects
  an ADD and a REMOVE (or two of either) for one junction in a patch set with
  `CONFLICTING_OPERATIONS`. The key is distinct from the `signal` + `junctionId` + `phaseId` key of
  `SET_SIGNAL_PHASE`, so the schema does not relate the two. As a consequence,
  `mergeCandidateOperations` does not drop source `SET_SIGNAL_PHASE` operations when a candidate
  carries a REMOVE for that junction. The scenario-engine rule above is the only guard.
- **Reference checker.** `ADD_TRAFFIC_SIGNAL`: `junctionId` must be in `junctionIds`.
  `REMOVE_TRAFFIC_SIGNAL`: `junctionId` must be in `signalizedJunctionIds`. The checker resolves
  against the base revision only, so an ADD followed by `SET_SIGNAL_PHASE` for the same junction
  in one patch set reports `UNKNOWN_REFERENCE` on the `SET_SIGNAL_PHASE`. Consumers must resolve
  that case against the effective network, not the base index.
- **TS and Python.** `operationTargetKey` / `operation_target_key`, the reference checker and the
  Pydantic models cover both operations. The shared `operationArbitrary` and the Python
  `operations` strategy generate them.
- **Fixtures.** `valid/patch-set/1.1.0/traffic-signal-operations.json`;
  `invalid/patch-set/{conflicting-traffic-signal,add-traffic-signal-missing-junction-id,
  remove-traffic-signal-extra-field}`. The parity corpora are regenerated.
- **Versioning.** The package rules (Compatibility policy above) allow a MINOR bump for adding an
  enum member, and DC-55 set the precedent by moving `PlanningProposal` to `1.1.0` for an additive
  change. Two new members of the operation `type` enum are such a change, so `PatchSet` is `1.1.0`
  (`SCHEMA_VERSION_OVERRIDES`, `CHANGELOG.md`). 1.0.x patch sets still parse. The earlier draft of
  this decision kept `1.0.0` on the grounds that the contract was unreleased; main no longer treats
  it that way. The schema does not tie the new types to `schemaVersion` 1.1.0 (the DC-55 `origin`
  precedent), so a 1.0.x document that carries them also parses. Because `PlanningProposal` and
  the Helper actions embed `OperationSchema`, they accept the new types too without a version
  move of their own. A producer that writes `ADD_TRAFFIC_SIGNAL` or `REMOVE_TRAFFIC_SIGNAL` should
  stamp the patch set `1.1.0`.
- **Interaction with DC-55 (Helper proposals).** `HelperProposeScenarioEditAction` and
  `HelperReviewScenarioProposalAction` reuse `OperationSchema`, so Spín can now return the two new
  types. Nothing breaks: `HELPER_COMPUTED_CHANGE_FIELDS` (`phaseDurationSeconds`, `cycleSeconds`,
  `headwayMinutes`) and `computedChange` are independent of the operation list and the contract does
  not relate them, so a proposal with ADD or REMOVE simply has no matching `computedChange` entry
  (the field is optional). Support in the product agent (tool surface, prompt, computed-change
  tool, validation against the effective network) is a separate follow-up owned by
  `planning-agent`. Recommendation, not applied: until that follow-up lands, exclude the two types
  from the helper action schemas by narrowing the operations union there to a constant such as
  `HELPER_PROPOSABLE_OPERATION_TYPES = OPERATION_TYPES minus the two`. This is reversible by
  deleting the constant, but it narrows the accepted set and adds a Python mirror and fixtures, so
  it is left for a human decision. `PlanningProposal` candidates are not affected by this
  recommendation.
- **`mergeCandidateOperations`.** It drops a source operation only when a candidate operation has
  the same target key. A candidate `REMOVE_TRAFFIC_SIGNAL` (key `signalProgram` + `junctionId`)
  never matches a source `SET_SIGNAL_PHASE` (key `signal` + `junctionId` + `phaseId`), so the merged
  patch set can hold both. Merge semantics are unchanged. The only guard is scenario-engine
  validation, which must reject a `SET_SIGNAL_PHASE` for a junction that a `REMOVE_TRAFFIC_SIGNAL`
  in the same patch set removes, naming the junction. Neither the schema, RF-02 nor the reference
  checker catches it.
- **Follow-ups (owned elsewhere).** `map-editor-agent` (scenario-engine: apply, undo, validate
  both operations and the REMOVE-invalidates-SET_SIGNAL_PHASE rule); `simulation-agent` (SUMO
  runner: generate a default tlLogic, delete a tlLogic, reroute as needed); `planning-agent`
  (prompt and tool surface may propose the new operations; the candidate must resolve in the
  stated `networkRevisionId`).

### DC-57 — Spín agent delegation and recommendations (spin-agent-delegation, tasks 1.1 to 1.4, 4a.1)

- **Versions.** `PlanningProposal` 1.2.0 (candidate `targets`), `EvaluationReport` 1.1.0
  (`recommendationTargets`) and the new document Contract `Recommendation` 1.0.0, all additive MINOR
  under the package rules. The Helper chat views have no `schemaVersion` (DC-9).
- **`recommendationTargets` beside `recommendation`.** `EvaluationReport.recommendation` is a string,
  and retyping it would be MAJOR. The places go in a sibling optional array, which also keeps the
  `Next step to test: ` prefix check on the text unchanged.
- **`displayName` is optional.** The requirement says an unnamed feature shows its ID and "unnamed
  road segment" and never an invented name. A required name would force one. The Helper_API still
  checks a present `displayName` against the network data and that the text mentions it.
- **`crossStreets` only on `ROAD_SEGMENT`.** An intersection is already named by the streets that
  meet there, so cross streets would repeat it. `INVARIANT_VIOLATED` at `/crossStreets`.
- **Planning delegation field is `goal`.** The design sketch says `goalMetric`. The planning request
  contract takes a `PlanningGoal` (`CreatePlanningRequest.goal`), and `GOAL_METRIC` maps it to the
  metric, so the action uses `goal` and the API passes it through unchanged. The agent sends no
  scenario, area or locale: the API takes them from the validated chat request.
- **Evaluation inputs reuse the one-of rule.** `checkEvaluationInputs` is extracted from
  `CreateEvaluationRequest` and used by `delegateToEvaluation` and the evaluation `delegation`, so
  the rule has one definition.
- **One delegation per turn in the schema.** The agent schema allows at most one of
  `delegateToPlanning` and `delegateToEvaluation` per reply, and the public schema at most one
  `showDelegation`. This is requirement 9 made mechanical.
- **Memory kind only.** The memory entry stays a `HelperMemoryRecord` (`kind` plus bounded text).
  `DELEGATION_RECOMMENDATION` is the new kind. The durable `Recommendation` record is the authority
  (requirements 19 to 21), so the entry needs no structured payload in the contract.
- **Size.** The caps (4 recommendations of 600 characters, 4 targets of at most 100-character names
  and 2 cross streets) keep a worst-case record, counting 3 bytes per non-ASCII character, under
  `MAX_METADATA_ITEM_BYTES`. A test asserts it. There is no S3 overflow.
- **`recommendationId` on `delegateToPlanning` (added with task 4a.4).** Creating a scenario from a
  stored recommendation must not trust text the model writes, so the action names the record and
  the Helper_API builds the planning note from the stored text. Without the field the API could not
  tell a recommendation-based plan from any other and could not reject a stale source. Additive
  MINOR. It reuses the optional `recommendationId` that `HelperDelegation` already carries, so the
  card payload of a plan started from a recommendation points at its source record. An evaluation
  delegation has no such field: it reads runs.
- **Not in this change.** The three recommendation routes and their request and view schemas
  (task 4a.1a), the DynamoDB key design (4a.1b) and the `UNRESOLVED_TARGET` guard reason in the
  evaluation agent (3a.2) follow in their own tasks.
- **`sourceRequestId` on the proposal (task 4a.4).** Requirement 17 asks for the source request id
  on the new version. `ScenarioVersion.createdBy` already names the approved `proposalId`, so the
  smallest change is one optional `PlanningProposal.sourceRequestId`, set by the server from the
  stored `Recommendation` record, plus the same optional field on `CreatePlanningRequest` so the
  Helper_API can pass it. `ScenarioVersion` stays unchanged, so no stored version or fixture
  changes. The field joins `PlanningProposal` `1.2.0`, which is not released, so there is no
  further version bump. The version change note and `origin` do not exist on `ScenarioVersion`, so
  nothing existing could carry the id.

### DC-58 — AI Helper knows the selected zones and trip lines (Desire_Lines) (#308)
Additive extension of DC-49 and DC-53. The 2D editor can now select zones and trip lines from
the map (#311), and Spín should receive them as structured context instead of a name in the
prompt text. No new contract and no `schemaVersion` move (request and view shapes carry none,
DC-9). DC-57 is taken by the open spin-agent-delegation PR (#287), so this is DC-58.
- **Zones.** `HelperChatContext` gains `selectedZoneIds`: at most `MAX_HELPER_ID_LIST` (50)
  zone IDs, each a `SumoIdSchema` (zone IDs are SUMO-native, as `zoneId` on a zone feature, a
  Traffic_Input and an OD_Cell). Internal and surrounding zones are both allowed; the kind is
  read from the zone set, not sent.
- **Trip lines.** `HelperChatContext` gains `selectedDesireLines`: at most `MAX_HELPER_ID_LIST`
  (50) `HelperDesireLine` objects `{ originZoneId, destinationZoneId }`, each a `SumoIdSchema`,
  strict. The name follows the 2d-editor glossary term Desire_Line (UI copy "trip line",
  glossary exception 1); the two field names are the OD_Cell ones. No contract had a desire-line
  or OD-pair shape: `OdCell` also carries `vehicleClass` and `vehiclesPerHour`, and a
  Desire_Line sums over the selected vehicle classes, so it is a zone pair, not an OD_Key. The
  web's `desireLineId` (URI-encoded `origin\u0000destination`) is an internal display key and is
  not on the wire: a string item is `INVALID_TYPE`. A pair whose two IDs are equal is one
  `INVARIANT_VIOLATED` at `/context/selectedDesireLines/{i}` (`/selectedDesireLines/{i}` on a
  bare context), because same-zone volume is never drawn (2d-editor 23.9) and so cannot be
  selected. The pair carries no volume, vehicle class or name; the Helper reads those from the
  demand revision and zone set.
- **Optionality.** Both lists are **optional with no default**. Absent means exactly what it
  meant before DC-58, and an empty list is equivalent to absent. No existing field changed, no
  key became required, nothing was renamed. `selectedEdgeIds`, `selectedJunctionIds` and
  `selectedTransitRouteIds` stay required; `selectedSignalIds` stays optional.
- **Zone set.** `HelperChatRequest` gains optional `zoneSetRevisionId` (`ID_SCHEMAS.zones`,
  `zones-…`): the editor's Active_Zone_Set. It is present whenever `selectedZoneIds` or
  `selectedDesireLines` is not empty: `INVARIANT_VIOLATED` at `/zoneSetRevisionId`. A zone ID is
  meaningless without its zone set, as an edge ID is without its network revision. The request
  carried no zone set or demand revision before. Deriving the zone set from
  `scenarioVersionId` (version -> demand revision -> zone set) was rejected: the editor's
  Active_Zone_Set is the user's "Choose zone set" choice first, then the version's demand zone
  set, then the newest READY pointer (2d-editor 19.1, `active-zone-set.ts`), so the version can
  name a different zone set from the one on screen, or there may be no version at all.
  `zoneSetRevisionId` without a selection is allowed, like `networkRevisionId`. Zones do not
  require `networkRevisionId` and edges do not require `zoneSetRevisionId`. `areaId` is not
  required, matching the network revision rule; the planning agent already falls back to the
  scenario's `areaId` for zone set reads.
- **TS and Python.** TS: `HelperDesireLineSchema` `.superRefine` and the `HelperChatRequest`
  `.superRefine`. Python: `check_helper_desire_lines` and two new keyword parameters of
  `check_helper_chat_request`, `has_selected_zone_feature` and `has_zone_set_revision_id`,
  both default `False`, so existing callers are unchanged; wired in the `HelperChatContext` and
  `HelperChatRequest` validators. Wire names stay camelCase through Pydantic aliases.
- **Compatibility.** Every existing fixture, eval case and recording parses unchanged; the
  generated `bound-*` fixtures are byte-identical because the bound seeds were not changed
  (both new lists reuse `MAX_HELPER_ID_LIST` and `MAX_SUMO_ID_LENGTH`, already covered by the
  first field that carries them). Both schemas stay strict (`z.strictObject`, Pydantic
  `extra="forbid"`), so a parser built before DC-58 rejects `selectedZoneIds`,
  `selectedDesireLines` and `zoneSetRevisionId` as `UNDECLARED_PROPERTY`. Deploy consumers
  before producers: the Helper_API Lambda (`services/api`) and the planning runtime image
  (`services/agents/planning`) first, the web last. A producer should omit an empty list
  rather than send `[]`, as the web already does for `selectedSignalIds`.
- **Arbitraries, tests, fixtures.** `helperDesireLineArbitrary`; the context arbitrary emits
  both lists (absent at random; `requiredKeys` unchanged) and the request arbitrary adds
  `zoneSetRevisionId` whenever either is non-empty. Property H7 (TS `helper-chat.test.ts`,
  Python `test_property_h7_zone_selection_needs_a_zone_set`). Examples in both test files.
  Valid fixtures: `helper-chat-context/unversioned/zones-and-desire-lines`,
  `helper-chat-context/unversioned/empty-zone-selection`,
  `helper-chat-request/unversioned/zone-and-desire-line-selection` (idempotency key
  `idem-helper-zone-context`) and `helper-chat-request/unversioned/zone-set-without-selection`.
  Invalid `helper-chat-request` fixtures: `zone-selected-without-zone-set`,
  `desire-line-selected-without-zone-set`, `desire-line-same-zone`, `desire-line-with-volume`,
  `desire-line-missing-destination`, `desire-line-encoded-string`, `zone-ids-too-many`,
  `zone-id-bad-format` and `zone-set-bad-id`. Invalid `helper-chat-context` fixtures:
  `desire-line-same-zone`, `desire-lines-too-many` and `zone-id-too-long`. The TS parity
  corpora for `HelperChatContext` and `HelperChatRequest` are regenerated.
- **Follow-ups (owned elsewhere).** `web-shell-agent` (`apps/web/src/shared/helper`): copy the
  two lists and `zoneSetRevisionId` in `buildHelperChatRequest`, omitting empty lists.
  `map-editor-agent`: publish the selected zone and trip line, and the Active_Zone_Set, from
  `features/editor/helper/helper-context.ts`. `planning-agent`: add the fields to `map_context`
  and ground zone and trip-line answers in the stated zone set and demand revision, saying so
  when the zone set differs from the scenario version's demand zone set.
