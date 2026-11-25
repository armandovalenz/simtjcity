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

### DC-35 — AI Helper chat and memory contracts (ai-planning-agent extension)
The AI Helper is a chat extension of the **existing** planning product agent: no third agent,
no new service, no new ADR. Slice 1 is read-only (explain SUMO terms and the current 2D map
setup, highlight public transit routes in the editor). Signal synchronization proposals and
demand zone criteria updates are later slices. Everything here is additive: eight new
contracts and sixteen new constants, no existing contract changes, no `schemaVersion` moves.
(Numbered DC-35 because DC-34, the transit catalog keys, is open on another branch.)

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
