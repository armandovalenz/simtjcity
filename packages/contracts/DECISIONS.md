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

## Design decisions (DC-1 to DC-24)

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
- **Refinements RF-11, RF-11b, RF-11c, RF-27** — no invalid fixture tags the
  Polygon ring/vertex rule, the AxisAlignedBox rule, the BboxWgs84 `min < max`
  rule or the `VersionId` not-`v000000` rule. Owned by the geo-primitive and
  scenario-version families. Tracked in `UNTAGGED_REFINEMENTS`.
- **`EvaluationFinding` has no standalone valid fixture** — its only valid
  instances live inside the `EvaluationReport` fixtures. Owned by the AI
  evaluation contract family. Tracked in `CONTRACTS_WITHOUT_VALID_FIXTURE`.
