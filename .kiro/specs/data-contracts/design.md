# Design Document: data-contracts

## Overview

`data-contracts` builds `@simtj/contracts` (TypeScript) and `simtj_contracts` (Python): every shape that crosses a boundary in SimTJ City, the pure functions that every enforcement point must agree on, and the evidence that both languages agree. Gate G1 is the output: `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python` and `pnpm --filter @simtj/contracts check:generated` all exit 0, and the ambiguities listed in `glossary.md` are resolved in `packages/contracts/DECISIONS.md`.

The design rests on five mechanisms:

1. **Zod is the only hand-written schema.** Each contract family has one module under `packages/contracts/src/`. Zod 4 `z.toJSONSchema()` produces draft 2020-12 JSON Schema, and `datamodel-code-generator` turns that schema into Pydantic v2 models. Nobody edits generated files.
2. **Refinements are listed once, in both languages.** JSON Schema cannot carry cross-field rules such as delta arithmetic, duplicate `opId` or routability sums. Every rule of this kind has an ID (`RF-nn`), one Zod implementation, one hand-written Python implementation, and at least one invalid fixture.
3. **One validation adapter per language.** `parseContract(name, input)` in TS and `parse_contract(name, data)` in Python return the same top-level code and the same set of JSON Pointer paths. Fixtures and parity tests compare these results, not the native Zod or Pydantic error objects.
4. **Parity artifacts are committed and checked for drift.** Each language writes its generated corpora and function outputs to `fixtures/parity/`. The other language reads them in its normal single-shot test run. `check:generated` regenerates everything into a temporary directory and fails on any byte difference. Cross-language tests therefore never need to start the other runtime from inside a test.
5. **Constants are the only source of numbers.** Every bound is a named constant in `src/constants/bounds.ts`. Zod schemas attach the constant's name to the schema as metadata, and a test walks the generated JSON Schema to prove that every `maxLength`, `maxItems` and numeric bound carries a constant name whose value matches.

**Post-design amendment (2026-10-31, commit d40750b).** The requirements gained Requirement 25 (`operationTargetKey`, `mergeCandidateOperations`, gap G1), new error codes (6.2, 6.8), the `ComparisonResult` extensions (5.2, 5.8–5.15, 13.1, 13.7–13.9), `CreatePlanningRequest` (14.7–14.9), `EvaluationReport.comparisonKind` and `numericDeltasSource` (15.1, 15.4, 15.7, 15.8), the member view contracts (23.30–23.33, gap G5), new constants (20.1, 20.6, 20.7) and fixture coverage for all of these (17.8). This design covers them in place. Gaps G7 (Recorded_Model ID normalization) and G8 (`transitRoutes` in `roads.geojson`) add nothing to the `data-contracts` requirements. "Cross-spec gaps found" lists what they still need from this package. Gap G6 was covered by the second amendment below.

**Second post-design amendment (2026-10-31, A-26).** The requirements gained the project deletion codes `PROJECT_HAS_ACTIVE_RUNS` and `PROJECT_DELETION_FAILED` (6.9, 6.10), the constants `PROJECT_DELETION_RECORD_RETENTION_SECONDS` and `MAX_EVALUATION_REPORTS_PAGE` (20.8), Requirement 26 (`ProjectDeletionRecord`, `Project.deleting`, `projectDeletionRecordKey`, `projectItemsPartitionValue`, gap G6), Requirement 27 (`EvaluationReportSummary`, `EvaluationReportList`, gap G4) and fixture coverage for them (17.9). This design covers them in place: DC-17 to DC-20, RF-33 to RF-35, error code rows 42 and 43, and Properties 47 to 56.

**Third amendment (during implementation, after tasks 1 to 5; A-27 and user decisions 1A, 2Y, 3A).** The requirements gained the glossary term String_Length and Requirement 20 criteria 9 to 11: every string length bound counts Unicode code points in both languages (1A). Decision 1A first said UTF-16 code units, based on a task 4.3 report that Zod counts UTF-16 units and so disagrees with Pydantic. That report was wrong: the pinned Zod 4.6.7 length checks use `util.codePointLength`, as Pydantic `max_length` and JSON Schema `maxLength` do, so 1A is corrected to code points and neither language adds a validator. Two implementation decisions are recorded without a requirements change: the list-to-tuple before-validator on `ContractModel` and the `datamodel-code-generator` 0.87.0 configuration from task 4.3 (2Y), and recipe files instead of committed documents for very large bound fixtures (3A). This design covers them in place: DC-21 to DC-23, Properties 57 and 58, the Fixture_Suite layout, the drift check groups and the build failure table.

**Fourth amendment (during implementation, after task 4.8; A-27 correction).** The requirements gained the glossary term Well_Formed_String, criterion 20.12 (an unpaired surrogate in any Contract string is rejected at that field's path with `INVALID_TYPE`, at any length) and a wider 20.10 parity domain that includes such strings, with both languages rejecting. Task 4.8 showed that Pydantic rejects a lone surrogate with `string_unicode` while Zod accepted it and counted it as 1 code point. This design covers it in place: DC-21 (lone-surrogate wording removed), DC-24 (the Zod well-formedness check, the Pydantic behaviour, closed-value strings and error envelopes), the DC-22 addendum on too-short tuples, the adapter normalization table, `FIELD_CODE_RULES`, Properties 57 and 58, the `message-lone-surrogate` fixture, the testing strategy and the build failure table. A follow-up note in the same amendment covers object keys: pydantic-core reports a key with an unpaired surrogate as one `string_unicode` at the object's `loc`, which the Python adapter maps to `UNDECLARED_PROPERTY` at `<object>/<key>` as Zod does (DC-24 "Object keys", the adapter normalization table, the `undeclared-key-lone-surrogate` fixture). The remaining difference for objects with further defects is accepted and pinned by tests, and the Properties 1, 2 and 5 and parity corpus generators draw only Well_Formed_String property names.

### Research findings that shape the design

Content from the sources below was rephrased for compliance with licensing restrictions. Versions marked "pinned at implementation" are resolved to one exact version in `pnpm-lock.yaml` or `uv.lock` and recorded in the PR.

| Finding | Source | Design consequence |
|---|---|---|
| Zod 4 converts schemas to JSON Schema natively with `z.toJSONSchema()`, with a selectable target draft. Refinements and custom checks are not represented in the output. | [Zod: JSON Schema](https://zod.dev/json-schema), [dev.to: what survives the trip to JSON Schema](https://dev.to/gabrielanhaia/your-zod-refine-never-reaches-the-model-what-survives-the-trip-to-json-schema-a34) | Use Zod 4 and its built-in converter with target `draft-2020-12`, not a third-party converter. Every refinement needs a hand-written Python twin (R-01). |
| `z.record(z.enum([...]), …)` in Zod 4 checks that every enum key is present, and its JSON Schema output has caused confusion about optional keys. | [zod issue #5474](https://github.com/colinhacks/zod/issues/5474) | No `z.record` anywhere. Maps keyed by a closed enum (for example per-`VehicleClass` totals) are strict objects with every key declared and required. Maps keyed by open strings become arrays of entries. This also satisfies "`additionalProperties: false` on every object schema" (16.3). |
| `datamodel-code-generator` generates Pydantic v2 models from JSON Schema and supports options for forbidding extra fields, snake_case fields with aliases and a custom base class. It is actively maintained. | [koxudaxi/datamodel-code-generator](https://github.com/koxudaxi/datamodel-code-generator), [Pydantic docs: datamodel-code-generator](https://pydantic.dev/docs/validation/2.7/integrations/datamodel_code_generator/) | Generate one `models.py` from a single bundled schema. Shared model config lives in a hand-written base class. Flags are fixed in `pyproject.toml` and the version is pinned at implementation. |
| SUMO publishes per-vClass defaults for length, accel, decel and maxSpeed. Coach decel is listed as "see above" (bus, 4 m/s²). | [SUMO: Vehicle Type Parameter Defaults](https://sumo.dlr.de/docs/Vehicle_Type_Parameter_Defaults.html) | `VTYPE_DEFAULTS` 1.0.0 starts from those values (Data Models). The Krauss `sigma` default of 0.5 is used for every class. Values are checked against the pinned SUMO version at implementation. |
| RFC 8785 (JCS) fixes key order and number formatting for JSON. Libraries exist for both languages (`canonicalize` on npm, `rfc8785` on PyPI). | RFC 8785 | The same JCS implementation is used for `computeRunFingerprint` and for every "canonical JSON equal" comparison, so float formatting cannot differ between languages. |

### Design decisions that need confirmation

| ID | Decision | Default in this design | Alternative and trade-off |
|---|---|---|---|
| DC-1 | `packages/contracts/python` becomes the fifth uv workspace member (repo-scaffold A-04, requirements A-03) | **Yes.** Distribution `simtj-contracts`, import package `simtj_contracts`, `src/` layout. The root `pyproject.toml` gains the member, the workspace source, the root dependency and the `testpaths` entry in a one-commit change that merges with or before this PR (owned by `infra-agent`). | A vendored copy per Python consumer avoids touching root manifests but makes drift between agents certain. |
| DC-2 | Builder failure codes of `synthetic-demand` (A-18) | **Added to `ERROR_CODES` in this PR** with the statuses in "Error code table". `DEMAND_PERSIST_FAILED` is retryable, following `synthetic-demand` Requirement 7 criterion 5, which contradicts the A-18 recommendation that only the timeout is retryable. **Resolved (2026-10-31):** Requirement 6 criteria 2 and 8 now list these codes with the same statuses and retryability. | Leaving them out blocks `synthetic-demand`, because `DemandBuild.failure.code` only accepts `ErrorEnvelope` codes (24.28). |
| DC-3 | `MAX_TELEMETRY_VEHICLES` | **200**, not 300. With `vehicleId` at `MAX_SUMO_ID_LENGTH` (128) and full-precision doubles, one telemetry vehicle serializes to about 259 bytes, so 300 vehicles need about 78 KB. That breaks the 65,536-byte limit of 11.8. 200 vehicles fit in about 52 KB. **Resolved (2026-10-31):** Requirement 20 criterion 1 now says 200. The 11.8 size test still measures and records the real byte count. | Keep 300 and add a shorter telemetry-only `vehicleId` bound of 64 characters (about 58 KB). That contradicts 19.4. |
| DC-4 | `StudyArea.boundary` shape | **An Axis_Aligned_Box** (exactly 5 positions), under D-14. A 1,000-vertex polygon would exceed the 32 KB metadata limit of 1.9. | A general Polygon would need the boundary moved out of DynamoDB into S3 only. |
| DC-5 | Study area status values (A-11 vs `geospatial-persistence` A-01) | **`PENDING`, `PREPARING`, `VALIDATING`, `READY`, `FAILED`**, which are the values of the producer (`geo-agent`). `networkRevisionId` is required exactly when `status` is `READY`. An optional `failure` object (`code`, `reasons[]`) is required exactly when `status` is `FAILED`. | The A-11 values (`CREATED`, `IMPORTING`, `BUILDING_NETWORK`, …) have no producer. |
| DC-6 | `ScenarioVersion.status` | **One value, `READY`.** A version is written only after mechanical validation, so no other state exists. `simulation-lifecycle` A-02 uses `READY`. `docs/CONTRACT_EXAMPLES.md` changes from `VALIDATED`. Adding a state later is a MINOR bump. | `VALIDATED` matches the old example but no consumer. |
| DC-7 | `Run.createdBy` | **Added** (UUID `sub`). `authorize()` needs `isRunCreator` for Scenario Runner on `run.cancel`, and the handler cannot compute it without the creator on the run (`simulation-lifecycle` A-11). | Storing the creator on a separate item adds a read to every cancel. |
| DC-8 | `admin.limits` and `admin.fallbackFlag` grants | **`ALLOW` for `simtj-admin`, `DENY` for every other Role.** `docs/ACCESS_CONTROL.md` says "via deploy only" for Admin, and `infrastructure-security` A-24 treats these as Admin permissions with no MVP route. | `DENY` for every Role is stricter but makes the matrix claim that Admin cannot change limits, which is false. |
| DC-9 | Schema version on request and view contracts | **Only document contracts carry `schemaVersion`**: contracts written to S3 or DynamoDB, or published to MQTT. API request bodies, `ErrorEnvelope`, `AllowlistUser` and embedded shapes do not. `DemandRequest` is stored as `inputs.json` in S3, so it **gains `schemaVersion`**. | Requiring `schemaVersion` in every browser request body adds friction and conflicts with "exactly" in 23.26 and 24.31. |
| DC-10 | `DemandBuild.failure.details` | **Optional strict object** `{ totalTrips?, byVehicleClass?, tool? }` for the counts and tool name that `synthetic-demand` (Requirements 4.3, 5.1, 5.5) puts "in the error details". | Without it, `synthetic-demand` must put the counts into `message`, which is free text. |
| DC-11 | Extra network revision keys (`geospatial-persistence` A-05) | **Added** to the Key_Builder and `docs/DATA_MODEL.md`: `conversion-settings.json`, `id-mapping.json`, `network-id-index.json` and `feature-index.json` under the network revision prefix. `NetworkRevisionManifest.idMappingS3Key` (3.7) needs the `id-mapping.json` key in any case. | Leaving them out makes `geo-agent` assemble keys by hand, which 22 forbids. |
| DC-12 | `candidateId` format | `^[a-z0-9][a-z0-9-]{0,47}$` with no prefix, scoped to its proposal. | A `cand-` prefix would be one more global prefix for a local key. |
| DC-13 | Key_Builder parameter name for a scenario version | `scenarioVersionId`, following D-04. `docs/DATA_MODEL.md` placeholders change from `{versionId}` to `{scenarioVersionId}`. The S3 key string does not change. | Keeping `{versionId}` in the layout would contradict 19.3. |
| DC-14 | Order of checks in `checkReportAgainstComparison` (15.5, 15.8) | **`comparisonId`, then `comparisonKind`, then `comparable`, then findings in report order.** The first failing check is returned. A report written for a different comparison is reported as a wrong ID, not as a list of mismatched numbers. | Checking `comparisonKind` last would report value mismatches for a report written against a different comparison kind, which hides the real cause. |
| DC-15 | What `outcome` is compared against (13.9) | **The stored `delta`, by exact sign**, with `-0` equal to `0` in both languages. `outcome` is not derived from a recomputed `candidate - baseline`, because RF-06 already ties `delta` to that difference within a tolerance. A tolerance band around 0 is excluded by 13.9. | Deriving the sign from `candidate - baseline` could disagree with `delta` for values inside the RF-06 tolerance, giving two "true" outcomes for one entry. |
| DC-16 | Bounds that the amended criteria express as arithmetic | **Named derived constants:** `MAX_COMPARISON_PARTICIPANTS` = `MAX_COMPARISON_RUNS + 1` (5) for `provenance`, `demandTotals` and `evidenceRunIds`, and `MAX_CURSOR_LENGTH` (2,048) for `nextCursor`. Requirement 20 criterion 2 forbids inline numeric bounds, and the schema walk needs a constant name on every `maxItems` and `maxLength`. | Reusing `MAX_ARN_LENGTH` for the cursor would share one name between two unrelated limits. |
| DC-17 | Timestamp to Epoch_Seconds conversion (26.10, 26.11) | **Integer civil-date arithmetic** (days-from-civil) over the fields that the `UtcTimestamp` pattern captures, written once in TS and once in Python, with no `Date`, `datetime` or clock. Epoch seconds are `floor(epochMillis / 1000)`, so milliseconds are dropped ("rounded down", 26.11). The chronology rule (26.10) compares epoch milliseconds, not strings, because `…:00.500Z` sorts before `…:00Z` as text. A date the pattern allows but the calendar does not (R-07) maps to the same number in both languages. | `Date.parse` and `datetime.fromisoformat` disagree on such dates (Python raises, JavaScript does not), which would break the 26.19 parity property. |
| DC-18 | Absent `Project.deleting` (26.12) | **No schema default.** The field is optional in Zod and Pydantic, with no `.default(false)`, so a stored project without it round-trips without it (1.6, 17.5). Readers call the exported `isProjectDeleting(project)` / `is_project_deleting(project)`, which returns true only for `deleting === true`. | A schema default would insert `deleting: false` on parse and break the byte-exact round trip of every stored `Project`. |
| DC-19 | DynamoDB key functions in the Key_Builder (26.14 to 26.16) | **Same module and argument validation as the S3 builders, different return type.** `projectDeletionRecordKey` returns `{ PK, SK }` and `projectItemsPartitionValue` returns a string. Both are in the `keys.jsonl.gz` parity corpus and Property 26. They are not in `parseKey` or Property 28, because 22.6 inverts S3 keys only. The package exports no GSI or attribute name, which stay with `infrastructure-security` (A-26). | A separate `dynamo-keys.ts` module would split the 22.4 argument checks across two places. |
| DC-20 | Paths when several deletion record rules fail together (26.7 to 26.11) | **Each criterion reports on its own**, with at most one issue each: RF-33 emits up to three issues (26.7, 26.8, 26.9) and RF-34 up to two (26.10, 26.11). Paths compare as sets, so two issues at `/finishedAt` count as one path. 26.18 compares accept or reject and 26.19 compares path sets, so both hold for any combination the generator draws. | Stopping at the first failing rule would make the reported path depend on check order, which both languages would then have to copy exactly. |
| DC-21 | String_Length is Unicode code points (20.9 to 20.11, A-27, decision 1A as corrected) | **Approved.** No new length validator on either side. String_Length is defined only for Well_Formed_Strings; a string with an unpaired surrogate is rejected before any length bound applies (DC-24). For Well_Formed_Strings, the pinned Zod 4.6.7 `$ZodCheckMinLength` and `$ZodCheckMaxLength` measure strings with `util.codePointLength`, which counts a surrogate pair once, Pydantic `min_length` and `max_length` count Python `str` code points, and JSON Schema `minLength` and `maxLength` count code points by definition. The three already agree, so the generated Zod schemas, Pydantic constraints and JSON Schema keywords are used as they are, and the adapters map their native errors to `TOO_SHORT` / `TOO_LONG` as before. ID and pattern-constrained fields are ASCII-only by pattern. The bound fixture generator pads with ASCII, so its output does not change. The guard against regression, for example a Zod upgrade that goes back to `String.prototype.length`, is Properties 57 and 58, the two 20.11 fixtures, and one example test that pins Zod's unit: a string of 300 🚦 is accepted by `z.string().max(500)`, and 500 ASCII characters plus 🚦 is rejected. `toErrorEnvelope` and `to_error_envelope` still truncate `message` by UTF-16 code units. That is safe: a string of at most 500 UTF-16 units has at most 500 code points, so the truncated envelope always passes its own `MAX_MESSAGE_LENGTH` bound, and neither truncation splits a surrogate pair. | Counting UTF-16 code units in both languages, the earlier form of 1A, rested on the wrong task 4.3 report. It would have needed a custom check in Python `ContractModel` and a refinement on every bounded Zod string to override the native code point count. |
| DC-22 | `datamodel-code-generator` 0.87.0 configuration and the tuple before-validator (task 4.3, decision 2Y) | **Approved as built.** The flags and their reasons are listed under "`ContractModel` base". `ContractModel` keeps a `mode="before"` model validator that turns a JSON array into a `tuple` only where the field annotation contains `tuple[...]`. The generator emits `tuple[...]` for `prefixItems`, and strict Pydantic rejects a list for a tuple (`tuple_type`). The validator changes only the container. Items are still validated strictly, and a value of the wrong length or shape is passed through unchanged so Pydantic reports its usual error. R-02 is confirmed for 0.87.0: it honours `discriminator`, and `generate.ts` fails generation if a discriminated union in the bundle comes out without `Field(discriminator=…)`. **Addendum (too-short tuples).** The two languages report a tuple with too few items differently. Zod reports one `too_small` at the tuple's path, which maps to `TOO_FEW_ITEMS` (for example at `/position`). Pydantic reports one `missing` at each absent index (for example `('position', 1)`), which would map to `REQUIRED` at `/position/1`. `to_contract_issues` collapses these: a `missing` error whose last `loc` segment is an `int` and whose parent `loc` holds a JSON array in the input passed to `parse_contract` becomes one `TOO_FEW_ITEMS` issue at the parent path, and all such errors under one parent produce a single issue. Only a tuple produces `missing` at an integer index, because a `list` reports `too_short` at its own path, so the rule cannot catch a list or an object. The path sets then match. Too-long tuples already agree: Zod `too_big` and Pydantic `too_long` both sit at the tuple's path and map to `TOO_MANY_ITEMS`. | Validating only through `model_validate_json` accepts arrays for tuples but bypasses `load_json` and its JS number semantics (R-11). Emitting `list[...]` types loses the fixed length that `prefixItems` states, for example a `Position`. |
| DC-23 | Bound fixtures too large to commit (20.5, decision 3A) | **Approved.** When the serialized bound fixture is larger than `MAX_COMMITTED_FIXTURE_BYTES` (262,144 bytes, 256 KiB), the generator commits `fixtures/invalid/<contract>/bound-<CONSTANT>.recipe.json` and the normal `.expected.json` instead of the document. `MAX_COMMITTED_FIXTURE_BYTES` is a tooling constant in `src/tools/bound-fixtures.ts`. It is not a Contract_Constant, so it is not in `BOUNDS`, `constants.py` or `py/constants.json`. A recipe is materialized deterministically by both fixture runners with a growth rule from a fixed registry implemented in both languages, checked against its SHA-256, and then asserted like any other invalid fixture (see "Fixture_Suite layout"). Large documents are never committed, so the parity corpus budget of R-08 does not change. | Committing the full documents (a `MAX_FRAMES_PER_TRAJECTORY_CHUNK` + 1 chunk is several MB) breaks the R-08 budget and makes every diff of the fixture tree unreadable. Generating them at test time with no committed recipe would leave `check:generated` nothing to compare and let the two languages build different documents unnoticed. |
| DC-24 | Contract strings are Well_Formed_Strings (20.10, 20.12, A-27 correction after task 4.8) | **Approved.** Every string field of a Contract rejects an unpaired surrogate at the field's path with field code `INVALID_TYPE` and no other issue at that path, at any length, in both languages. **TypeScript.** Every Contract string goes through a primitive in `src/primitives`, so the check is added once there: a `contractString()` helper in `bounded.ts` returns `z.string().refine((s) => s.isWellFormed(), { abort: true, params: { fieldCode: 'INVALID_TYPE' }, message: 'Text contains an unpaired surrogate.' })`, and `boundedString` and every patterned or ID schema that does not already use it (`ID_SCHEMAS`, `CandidateIdSchema`, `VersionIdSchema`, `UuidSchema`, `Sha256ChecksumSchema`, `UtcTimestampSchema`) start from it instead of `z.string()`. The refinement is the first check, before `.max()`, `.min()` and `.regex()`. With `abort: true` its issue carries `continue: false`, and the pinned Zod 4.6.7 `runChecks` then skips every later check, including the length checks that run under a `when` guard, because `util.explicitlyAborted` honours `continue: false`. Zod therefore reports only the `INVALID_TYPE` issue, as Pydantic reports only `string_unicode`. The issue uses the refinement params shape of `primitives/refinement.ts`, so the adapter needs no new case and the top-level code stays `VALIDATION_ERROR`. `String.prototype.isWellFormed()` is ES2024, which `tsconfig.base.json` already targets, and is native in Node 24. A source check fails the test run if any module in `src` other than `primitives/bounded.ts` calls Zod's `string()` constructor, in any formatting. **Closed-value strings.** `z.literal` and `z.enum` (codes, statuses, `schemaVersion`, discriminator tags) do not go through `contractString()`. Pydantic 2.14.2 reports `string_unicode` for a `Literal` field, which maps to `INVALID_TYPE`, while Zod reports `invalid_value` (`INVALID_ENUM`). For a discriminator tag both report an unknown tag (`INVALID_ENUM` at `<element>/type`, 4.7). One shared `FIELD_CODE_RULES` row makes both languages follow 20.12: an enum, literal or discriminator failure whose rejected string (for a discriminator, the tag value read from the element) is not well-formed has field code `INVALID_TYPE`. **Python.** pydantic-core rejects a lone surrogate with `string_unicode` at the field's `loc` for every constrained `str` (length, pattern, or both) and for `Literal`, and reports no length or pattern error beside it (task 4.8, rechecked for this amendment: `max_length`, `pattern` and `Literal` fields all give exactly one `string_unicode`). It accepts a lone surrogate in an unconstrained `str`. The generated models contain no unconstrained `str`, because every TS string primitive carries `maxLength` or `pattern`, and `generate.ts` fails generation (`GEN-STR`) if `models.py` contains a bare `str` field or item annotation. If one is ever needed, `ContractModel` adds the check for it, raising `string_unicode` at the string's `loc`. `to_contract_issues` already maps `string_unicode` to `INVALID_TYPE`. **Object keys.** Zod checks keys with `unrecognized_keys`, so a key holding an unpaired surrogate is reported like any other undeclared key, `UNDECLARED_PROPERTY` at `<object>/<key>` (1.3). pydantic-core instead reports such a key as one `string_unicode` at the object's own `loc` (the root `loc` is `()`) and validates nothing else in that object. `to_contract_issues` tells the two `string_unicode` cases apart by what the `loc` resolves to in the input passed to `parse_contract`: a string keeps the `INVALID_TYPE` mapping above, and a mapping (a JSON object) becomes one `UNDECLARED_PROPERTY` issue at `<object>/<key>` for each key of that mapping that is not a Well_Formed_String (in Python, a key containing a code point in U+D800 to U+DFFF; `json.loads` joins a valid pair into one code point, so a paired key never matches). The rule never hides a declared key, because every Contract property name is ASCII camelCase (1.5). The `string_unicode` error itself is not emitted. The path sets then match Zod for the `undeclared-key-lone-surrogate` fixture. **Known residual difference (accepted).** When the object with the non-well-formed key has other defects too (a missing required field, another undeclared key, a bad value), Zod reports every issue and Python reports only the `UNDECLARED_PROPERTY` issues for the non-well-formed keys, because pydantic-core stopped validating that object. Both reject with `VALIDATION_ERROR`, so 1.3 and 20.12 hold in both languages; only the path sets differ, which 6.6 parity would otherwise compare. Paired example tests pin the difference: one document with a non-well-formed key plus a missing required field in the same object, asserted to give the full issue set in TS and the single key issue in Python, so a pydantic-core change that closes or widens the gap fails a test. Generators therefore never draw a non-well-formed property name together with any other defect in the same object: the Properties 1, 2 and 5 generators and the parity corpus generators draw property names as Well_Formed_Strings, and non-well-formed keys appear only in single-defect fixtures and the paired tests. **Error envelopes.** A rejected document can carry an unpaired surrogate into an `UNDECLARED_PROPERTY` path, or a caller can pass one in `message`. `toErrorEnvelope` and `to_error_envelope` replace each unpaired surrogate in `message` and in every `fieldErrors[].path` with U+FFFD before truncating (`String.prototype.toWellFormed()` in TS and the same replacement written out in Python), so an envelope always passes its own schema. **JCS.** `canonicalize` and `rfc8785` both throw on a lone surrogate (`Lone surrogate is not allowed`, `CanonicalizationError`), so a fingerprint could never be computed for such a document. Rejecting it at the boundary turns that late failure into a schema error. | Accepting lone surrogates in Zod and counting each as 1 code point, the earlier form of 20.10, lets a document pass the TS boundary that Python, the fingerprint and UTF-8 storage cannot handle. Stripping or replacing them on parse would break the byte-exact round trip (1.6, 17.5). |

## Architecture

### Generation pipeline and drift check

```mermaid
flowchart LR
  subgraph TS["packages/contracts (TypeScript)"]
    zod["src/** Zod schemas<br/>+ constants"]
    tsc["tsc -p tsconfig.build.json"]
    gen["dist/tools/generate.js"]
  end
  subgraph Out["committed outputs"]
    schema["schema/<Contract>.schema.json<br/>schema/_bundle.schema.json"]
    pyconst["python/src/simtj_contracts/_generated/constants.py"]
    pymodels["python/src/simtj_contracts/_generated/models.py"]
    tsPar["fixtures/parity/ts/*.jsonl.gz"]
    bounds["fixtures/invalid/<contract>/bound-*.json<br/>bound-*.recipe.json (DC-23)"]
    pyPar["fixtures/parity/py/*.jsonl.gz<br/>fixtures/parity/py/constants.json"]
  end
  subgraph Py["packages/contracts/python"]
    dmcg["uv run datamodel-codegen"]
    pygen["uv run python -m simtj_contracts.tools.gen_parity"]
  end
  zod --> tsc --> gen
  gen --> schema
  gen --> pyconst
  gen --> tsPar
  gen --> bounds
  schema -->|_bundle.schema.json| dmcg --> pymodels
  pymodels --> pygen --> pyPar
  pyconst --> pygen
```

`generate.js` runs the steps in a fixed order: JSON Schema, Python constants, bound fixtures, TS parity artifacts, Pydantic models (by spawning `uv run --frozen datamodel-codegen`), then Python parity artifacts (by spawning `uv run --frozen python -m simtj_contracts.tools.gen_parity`). With `--out <dir>` every file is written under `<dir>` instead of the package root.

After writing the two generated Python files, `generate.js` runs `uv run --frozen ruff format` on them with the root ruff configuration. A later repo-wide `uv run ruff format .` therefore changes nothing, and the drift check stays clean. The root `[tool.ruff.lint]` gets a `per-file-ignores` entry for `**/_generated/*.py` (part of the DC-1 root change), so lint rules that generated code cannot follow do not fail `uv run ruff check .`. Generated JSON lives under `schema/` and `fixtures/`, which `.prettierignore` already excludes.

`check:generated` runs `generate.js --out "$TMP"`, then compares the temporary tree with the committed tree in three groups:

1. `schema/` and `_generated/`. If anything differs, the command prints each differing, missing or extra file and exits 1. It skips group 3, because Python parity output from stale models would mean nothing.
2. Generated fixtures (`bound-*.json`, `bound-*.recipe.json` and their `.expected.json`). A recipe carries the SHA-256 of the document it materializes, so a change to a seed, a growth rule or the bound shows up here as a changed recipe (DC-23).
3. `fixtures/parity/`. Differences are printed and the command exits 1.

The comparison is byte-for-byte. Every writer sorts keys, uses LF and a trailing newline, writes no timestamps, and gzips with `mtime` 0 and a fixed compression level. A clean clone exits 0 after `pnpm install` and `uv sync` (16.7). Because `pnpm build` regenerates the committed files, it leaves `git status` empty on a clean tree.

### Runtime validation flow

```mermaid
flowchart TB
  input["unknown JSON (API body, S3 object, MQTT payload, fixture)"]
  subgraph tsSide["TypeScript"]
    pc["parseContract(name, input)"]
    zodParse["Zod safeParse<br/>(base shape + RF refinements)"]
    adapt["toContractIssues(zodError)<br/>path normalisation + FIELD_CODE_RULES"]
  end
  subgraph pySide["Python"]
    load["load_json(bytes)<br/>(JS number semantics)"]
    pcp["parse_contract(name, data)"]
    pyd["Model.model_validate(data)<br/>(generated + after-validators)"]
    adaptp["to_contract_issues(ValidationError)"]
  end
  result["ParseResult: ok + value, or<br/>{ code, fieldErrors[{ path, code, message }] }"]
  input --> pc --> zodParse --> adapt --> result
  input --> load --> pcp --> pyd --> adaptp --> result
  result --> env["toErrorEnvelope(result, correlationId)<br/>(caller adds correlationId and retryable)"]
```

### Consumers

```mermaid
flowchart LR
  contracts["@simtj/contracts<br/>simtj_contracts"]
  contracts --> api["services/api (geo-agent)"]
  contracts --> sim["services/simulation + containers/sumo-runner"]
  contracts --> rt["services/realtime"]
  contracts --> cmp["services/comparison"]
  contracts --> web["apps/web features"]
  contracts --> eng["packages/scenario-engine, geospatial, playback"]
  contracts --> dem["packages/demand (Python)"]
  contracts --> ag["services/agents/* (Python)"]
```

The package has no runtime I/O. It reads no environment variable and no clock, and makes no network call. Fixtures are read only by tests and by the exported fixture paths.

## Components and Interfaces

### Package layout

One module per contract family. Each module exports the Zod schema (`<Name>Schema`), the inferred type (`<Name>`), and the pure functions of that family.

```
packages/contracts/
├── package.json                 @simtj/contracts; scripts below; exports ".", "./testing"
├── tsconfig.json / tsconfig.build.json / vitest.config.ts   (repo-scaffold template)
├── DECISIONS.md                 ambiguity decisions (19.10) and DC-1..DC-20
├── CHANGELOG.md                 every schemaVersion change with reason (18.7)
├── src/
│   ├── index.ts                 public barrel (no tools, no testing)
│   ├── constants/
│   │   ├── bounds.ts            Contract_Constants (every numeric bound)
│   │   ├── labels.ts            SIMULATED, SYNTHETIC_DEMAND, DATA_LABELS, SYNTHETIC_DEMAND_LIMITATION
│   │   └── service-region.ts    SERVICE_REGION_BBOX_WGS84
│   ├── primitives/
│   │   ├── bounded.ts           contractString (well-formedness, DC-24) / boundedString / boundedArray / boundedInt / boundedNumber (attach bound metadata)
│   │   ├── ids.ts               ID_PATTERNS, id schemas, SumoId, VersionId, Uuid, IdempotencyKey
│   │   ├── time.ts              UtcTimestamp, utcTimestampToEpochMillis (DC-17)
│   │   ├── checksum.ts          Sha256Checksum
│   │   ├── geo.ts               Position, Polygon, AxisAlignedBox, BboxWgs84
│   │   └── schema-version.ts    CURRENT_SCHEMA_VERSION, schemaVersionField(), isReadable()
│   ├── errors/
│   │   ├── codes.ts             ERROR_CODES, ERROR_CODE_TABLE, FIELD_ERROR_CODES, SCHEMA_ISSUE_CODES
│   │   ├── envelope.ts          ErrorEnvelope, FieldError
│   │   └── adapter.ts           toContractIssues, toErrorEnvelope, FIELD_CODE_RULES
│   ├── access/                  roles.ts, permissions.ts, authorize.ts, membership.ts, allowlist.ts,
│   │                            member-view.ts (ProjectMemberView, ProjectMemberListResponse)
│   ├── project/                 project.ts (incl. isProjectDeleting), study-area.ts,
│   │                            project-deletion.ts (ProjectDeletionRecord, PROJECT_DELETION_STATUSES,
│   │                            projectDeletionExpiresAt; Requirement 26)
│   ├── network/                 network-manifest.ts, network-id-index.ts, reference-checker.ts
│   ├── scenario/                operations.ts, patch-set.ts, scenario.ts, scenario-version.ts,
│   │                            operation-target.ts (operationTargetKey, mergeCandidateOperations)
│   ├── demand/                  vehicle-class.ts, zones.ts, demand-inputs.ts, demand-build.ts,
│   │                            demand-manifest.ts, fixtures-path.ts
│   ├── run/                     lifecycle.ts, run.ts, result-manifest.ts, fingerprint.ts
│   ├── realtime/                run-event.ts
│   ├── playback/                trajectory-chunk.ts
│   ├── comparison/              comparison-result.ts (incl. BETTER_DIRECTION, COMPARISON_KINDS)
│   ├── ai/                      planning-proposal.ts, planning-request.ts, evaluation-report.ts,
│   │                            evaluation-report-list.ts (EvaluationReportSummary, EvaluationReportList; Requirement 27)
│   ├── storage/                 keys.ts (S3 key builders, plus projectDeletionRecordKey and
│   │                            projectItemsPartitionValue of Requirement 26, DC-19)
│   ├── registry.ts              CONTRACTS: name → { schema, kind, currentVersion }
│   ├── validate.ts              parseContract, ContractName
│   ├── canonical-json.ts        canonicalJson (JCS), sha256Hex
│   ├── testing/                 fast-check arbitraries per contract (subpath "./testing")
│   └── tools/                   generate.ts, json-schema.ts, python-constants.ts,
│                                bound-fixtures.ts, parity.ts, check-generated.ts
├── schema/                      generated, committed
├── fixtures/                    see "Fixture_Suite layout"
└── python/
    ├── pyproject.toml           simtj-contracts; deps pydantic, rfc8785; [tool.datamodel-codegen]
    └── src/simtj_contracts/
        ├── __init__.py          public re-exports
        ├── _base.py             ContractModel (shared ConfigDict)
        ├── _generated/          generated, do not edit: models.py, constants.py
        ├── models.py            public models = generated classes + refinement validators
        ├── refinements.py       RF-nn checks as pure functions (incl. RF-33 to RF-35)
        ├── validation.py        load_json, parse_contract, to_wire, to_contract_issues
        ├── schema_version.py, keys.py, fingerprint.py, authz.py,
        ├── reference_checker.py, operation_target.py, helpers.py, canonical_json.py, fixtures.py
        │                        (helpers.py holds utc_timestamp_to_epoch_millis, project_deletion_expires_at,
        │                        is_project_deleting)
        ├── tools/               gen_parity.py, dump_constants.py
        └── test_*.py            colocated tests
```

`src/testing/` exports the fast-check arbitraries used by this package's tests and parity generators. Downstream specs such as `2d-editor` and `scenario-comparison` import them from `@simtj/contracts/testing` instead of writing their own generators for shared shapes. `fast-check` stays a devDependency. The `testing` subpath declares it as a peer dependency, which every TS package already has (repo-scaffold 7.1).

### package.json scripts

| Script | Command |
|---|---|
| `build` | `tsc -p tsconfig.build.json && node dist/tools/generate.js` |
| `check:generated` | `tsc -p tsconfig.build.json && node dist/tools/generate.js --check` |
| `test` | `vitest run` |
| `typecheck` | `tsc -p tsconfig.json --noEmit` |
| `lint` | `eslint . --max-warnings 0` |

Runtime dependencies: `zod` (4.x) and `canonicalize`, both added to the pnpm catalog as exact versions. That catalog change is a shared-file change in `pnpm-workspace.yaml`. `infrastructure-security` CI calls `pnpm --filter @simtj/contracts check:generated`.

Python `pyproject.toml` for the member: `dependencies = ["pydantic==2.<x>", "rfc8785==<x>"]`. `datamodel-code-generator` goes into the root `dev` group (DC-1), because only `generate.js` calls it.

### Primitives (`src/primitives/`)

```ts
// bounded.ts: every bound goes through these helpers (20.2, 20.3)
export function boundedString(max: BoundName, opts?: { min?: number; pattern?: RegExp }): z.ZodString;
export function boundedArray<T extends z.ZodType>(item: T, max: BoundName, min?: number): z.ZodArray<T>;
export function boundedInt(min: number | BoundName, max: BoundName): z.ZodInt;
export function boundedNumber(min: number | BoundName, max: BoundName): z.ZodNumber;   // finite only
```

`BoundName` is `keyof typeof BOUNDS`. Each helper calls `.meta({ 'x-simtj-bound': name })`. Zod 4 copies that key into the JSON Schema output. A literal `min` of 0, 1 or 2 is allowed because it is a type floor, not a size limit. Every maximum is a constant.

**IDs (`ids.ts`, Requirement 19, 24.41).**

| Export | Pattern |
|---|---|
| `ID_PATTERNS.<prefix>` for `prj`, `area`, `net`, `demand`, `scn`, `run`, `op`, `prop`, `rep`, `cmp`, `ev`, `req`, `zones`, `dbuild` | `^<prefix>-[a-z0-9][a-z0-9-]{0,47}$` |
| `VersionIdSchema` | `^v[0-9]{6}$` plus refinement RF-27 "not `v000000`". A lookahead would be shorter but breaks the portable regex rule below. |
| `SumoIdSchema` | `^[!-.0-~]{1,128}$`, which is printable ASCII `0x21`–`0x7E` without `/` (0x2F). The bound name is `MAX_SUMO_ID_LENGTH`. |
| `CandidateIdSchema` | `^[a-z0-9][a-z0-9-]{0,47}$` (DC-12) |
| `UuidSchema` | `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$` (lowercase, any version: Cognito `sub` and `correlationId`) |
| `IdempotencyKeySchema` | `^[A-Za-z0-9_-]{16,128}$` |
| `scenarioVersionSortKey(versionId)` | returns `VERSION#v000001` (19.7) |
| `compareVersionIds(a, b)` | numeric order of the 6 digits |

**Portable regex rule.** Patterns run in JavaScript (Zod) and in pydantic-core, which uses the Rust `regex` crate. Patterns may therefore use only literals, character classes, `{m,n}`, `?`, `*`, `+`, alternation, non-capturing groups, `^` and `$`. Lookaround, backreferences, named groups and `\d`/`\w`/`\s` are not allowed; patterns spell out `[0-9]`. A test walks every `pattern` in the generated JSON Schema and fails on a forbidden construct. Rules that need more than this become refinements.

**Time, checksum, geometry.**

- `UtcTimestampSchema`: `^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{3})?Z$` (1.7). Calendar validity, for example 30 February, is not checked. Both languages accept the same strings, so parity holds (R-07). The value stays a string in both languages so round-trips are byte-exact, and the generator removes `format: date-time` so Pydantic does not turn it into a `datetime`.
- `Sha256ChecksumSchema`: `^sha256:[0-9a-f]{64}$`.
- `PositionSchema`: a tuple of two finite numbers, longitude in [-180, 180] and latitude in [-90, 90] (2.1, 2.2).
- `PolygonSchema`: `{ type: "Polygon", coordinates: Ring[] }`. Each ring has 4 or more positions with first equal to last (RF-11). The total position count is at most `MAX_POLYGON_VERTICES` (RF-11). The ring count is at most `MAX_POLYGON_RINGS`.
- `AxisAlignedBoxSchema`: `PolygonSchema` with one ring of exactly 5 positions, 4 distinct corners, each edge changing exactly one axis, and width and height greater than 0 (RF-11b).
- `BboxWgs84Schema`: `[minLon, minLat, maxLon, maxLat]` with `minLon < maxLon` and `minLat < maxLat` (RF-11c).
- `SERVICE_REGION_BBOX_WGS84 = [-117.13, 32.27, -116.55, 32.58]` covers the Tijuana municipality and the San Ysidro / El Chaparral crossing. It is provisional and gets checked against the INEGI municipal boundary at implementation. A `[lat, lon]` swap of any Tijuana position puts "longitude" at about 32.5, outside the box (2.5).

**Schema version (`schema-version.ts`, Requirement 18).**

```ts
export const CURRENT_SCHEMA_VERSION: Readonly<Record<DocumentContractName, SemVer>>; // all '1.0.0'
export function schemaVersionField(contract: DocumentContractName): z.ZodString;
export function isReadable(docVersion: SemVer, readerVersion: SemVer): boolean; // same MAJOR, MINOR <=
```

`schemaVersionField` produces a pattern built from the reader's current version, for example `^1\.0\.(0|[1-9][0-9]*)$` for 1.0.0, or `^1\.(0|1|2)\.(0|[1-9][0-9]*)$` for 1.2.x. The pattern goes into JSON Schema, so Pydantic enforces it too. The adapter classifies a failure at `/schemaVersion`. A well-formed semver that fails the pattern returns top-level code `UNSUPPORTED_SCHEMA_VERSION` and suppresses every other field error, because unknown fields are expected from an unknown version (18.4). A malformed value, for example `"1.0"`, returns `VALIDATION_ERROR`.

### Validation adapter (`validate.ts`, `errors/adapter.ts`, Python `validation.py`)

```ts
export type ContractName = keyof typeof CONTRACTS;
export interface ContractIssues { code: ErrorCode; fieldErrors: FieldError[] }  // sorted by path, then code
export type ParseResult<T> = { ok: true; value: T } | { ok: false; issues: ContractIssues };
export function parseContract<N extends ContractName>(name: N, input: unknown): ParseResult<ContractOf<N>>;
export function toErrorEnvelope(issues: ContractIssues, correlationId: string, message?: string): ErrorEnvelope;
```

```python
def load_json(raw: bytes | str) -> Any: ...            # JS number semantics (below)
def parse_contract(name: ContractName, data: Any) -> ParseResult: ...
def to_wire(model: ContractModel) -> dict[str, Any]: ...  # by_alias, exclude_unset, mode="json" (1.6)
def to_error_envelope(issues: ContractIssues, correlation_id: str, message: str | None = None) -> ErrorEnvelope: ...
```

Path normalization makes both languages produce RFC 6901 JSON Pointers (6.6):

| Native shape | Normalized |
|---|---|
| Zod `unrecognized_keys` at path P with `keys: [k]` | one entry `P/k`, field code `UNDECLARED_PROPERTY` |
| Pydantic `extra_forbidden` at `loc` | `loc` as pointer, `UNDECLARED_PROPERTY` |
| Pydantic `string_unicode` whose `loc` resolves to a mapping in the input (pydantic-core's report of an object key holding an unpaired surrogate) | one entry `<object>/<key>`, `UNDECLARED_PROPERTY`, per key of that mapping that is not a Well_Formed_String, and no entry at the object's own pointer, matching Zod `unrecognized_keys` (1.3, 20.12, DC-24 "Object keys"). Other defects in that object are not reported in Python (accepted residual difference, DC-24) |
| Zod missing key (`invalid_type`, input `undefined`) / Pydantic `missing` | pointer to the missing key, `REQUIRED` |
| Zod `too_small` at a tuple's path / Pydantic `missing` at each absent integer index of a JSON array typed as a tuple, for example `('position', 1)` | one entry at the tuple's path, `TOO_FEW_ITEMS` (DC-22 addendum); the Python adapter collapses all such `missing` errors under one parent into this entry |
| Zod refinement issue of `contractString()` / Pydantic `string_unicode` whose `loc` resolves to a string in the input | the field's pointer, `INVALID_TYPE`, and no length or pattern entry at that pointer (DC-24, 20.12) |
| Pydantic discriminated-union `loc` containing the tag value, for example `('operations', 0, 'SET_SIGNAL_PHASE', 'durationSeconds')` | the tag segment is removed: `/operations/0/durationSeconds` |
| Unknown discriminator: Zod `invalid_union` with `discriminator`, Pydantic `union_tag_invalid` / `union_tag_not_found` | `<element>/type`, field code `INVALID_ENUM` (4.7) |
| Pydantic `loc` with an alias | already the Wire_Name, because models validate by alias |
| Key characters `~` and `/` | escaped as `~0` and `~1` |

**Top-level code.** The code is `UNSUPPORTED_SCHEMA_VERSION` when the version check fails. Otherwise it is the `topCode` carried by a refinement issue, such as `CONFLICTING_OPERATIONS`. Otherwise it is `VALIDATION_ERROR`.

**`FIELD_CODE_RULES`** turn generic issues into domain codes in both languages, from one table that the generator copies into Python:

| Rule | Field code |
|---|---|
| enum failure at a path ending `/vehicleClass` with input `"bus"` | `OD_BUS_NOT_ALLOWED`, message "Buses come only from scenario transit lines; remove this OD cell." (24.18) |
| `maxItems` failure at `/features` of `ZoneSet` or `/zones/features` of `CreateZoneSetRequest` | `TOO_MANY_ZONES` (24.11) |
| enum, literal or discriminator failure whose rejected string (for a discriminator, the tag value read from the element) is not a Well_Formed_String | `INVALID_TYPE` (20.12, DC-24); a no-op in Python for `Literal`, which already reports `string_unicode` |
| any other enum, type, pattern, length or range failure | one `SCHEMA_ISSUE_CODES` member: `REQUIRED`, `UNDECLARED_PROPERTY`, `INVALID_TYPE`, `INVALID_ENUM`, `INVALID_FORMAT`, `OUT_OF_RANGE`, `TOO_LONG`, `TOO_SHORT`, `TOO_MANY_ITEMS`, `TOO_FEW_ITEMS`, `DUPLICATE`, `INVARIANT_VIOLATED` |

Zod is called with `reportInput: true` so the rule can see the rejected value. `fieldErrors[].code` accepts `ERROR_CODES ∪ FIELD_ERROR_CODES ∪ SCHEMA_ISSUE_CODES`. The cross-language parity guarantee of 6.6 covers paths and top-level codes. Field codes are asserted wherever an expected file names them, which every D-14 code and every refinement does.

**JS number semantics in Python.** `load_json` parses with `parse_float` set to a function that returns `int` for an integral literal below 2^53 in magnitude, and `float` otherwise. `35.0` therefore becomes `35` in both languages, because `JSON.parse` cannot tell them apart. The shared base config uses `strict=True`, so `"35"` and `true` are rejected for integer fields as Zod rejects them. Pydantic strict float fields accept integers, which matches JavaScript.

**`ContractModel` base (`_base.py`).**

```python
class ContractModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid", populate_by_name=True, strict=True,
        allow_inf_nan=False, validate_by_alias=True, serialize_by_alias=True,
        regex_engine="rust-regex", frozen=True,
    )
```

`datamodel-codegen` runs with `--base-class simtj_contracts._base.ContractModel`, `--output-model-type pydantic_v2.BaseModel`, `--snake-case-field`, `--use-annotated`, `--field-constraints`, `--use-standard-collections`, `--use-union-operator`, `--enum-field-as-literal all`, `--disable-timestamp` and `--target-python-version 3.12`. `--extra-fields forbid` is set as well, so the generated code shows the rule even though the base class already enforces it (16.4). Flag names are checked against the pinned version. Discriminated unions are marked in the bundled schema with a `discriminator: { propertyName: "type" }` keyword, which the generator reads. If the pinned version ignores that keyword, `models.py` overrides the three union aliases with `Annotated[Union[...], Field(discriminator="type")]` (R-02).

**Generator configuration as built (DC-22).** The flags live in `[tool.datamodel-codegen]` of `packages/contracts/python/pyproject.toml`, checked against the pinned 0.87.0. Beyond the flags above:

| Setting | Reason |
|---|---|
| `collapse-root-models` and `use-type-alias` | Reused and nullable constrained scalars become `type X = Annotated[...]` aliases instead of `RootModel` classes. A `RootModel` does not inherit `ContractModel`'s config, so it would validate in lax mode and accept `"35"` for an integer, unlike Zod. |
| `use-missing-sentinel` with `target-pydantic-version = "2.14"` | An optional field without a default becomes `X \| MISSING = MISSING`, not `X \| None = None`, so an explicit `null` is rejected, as Zod rejects it for `.optional()`. |
| `formatters = ["builtin"]` | 0.87.0 warns that its default formatters (black, isort) will change. `generate.js` runs `ruff format` afterwards, so the built-in formatter is enough and keeps black and isort out of the pipeline. |
| `skip-root-model` | The bundle has only `$defs`. Without this setting the generator emits an unused `Model(RootModel[Any])` for the bundle root. |

R-02 is confirmed for 0.87.0: it honours the `discriminator` keyword and emits `Field(discriminator=…)`. `generate.ts` keeps a guard that fails generation if any discriminated union in the bundle comes out without it, so the `models.py` override above is not needed unless a later upgrade trips the guard.

**JSON arrays as tuples (DC-22).** The generator emits `tuple[...]` for `prefixItems` (for example `Position`), and strict Pydantic rejects a JSON list for a tuple field (`tuple_type`). `ContractModel` therefore has a `@model_validator(mode="before")` that, for each field whose annotation contains `tuple` (through `Annotated`, `list` and unions, but not into nested models, which run their own validator), converts each list that the annotation types as a tuple into a `tuple`. Only the container changes. Items are converted recursively and then validated strictly as usual, and a value whose length or shape does not match is passed through unchanged, so Pydantic reports its normal error at the normal path. The one exception is a too-short tuple: Pydantic reports `missing` at each absent index, and `to_contract_issues` collapses those into one `TOO_FEW_ITEMS` at the tuple's path to match Zod (DC-22 addendum).

**String length (DC-21).** `ContractModel` adds no string length check. The generated `min_length` and `max_length` count code points, as Zod and JSON Schema do, so they implement String_Length (20.9) directly and report `string_too_short` / `string_too_long` at the field or item path, which `to_contract_issues` maps to `TOO_SHORT` / `TOO_LONG`.

**Well-formed strings (DC-24).** `ContractModel` adds no well-formedness check while every generated string is constrained. pydantic-core rejects an unpaired surrogate in a constrained `str` or a `Literal` with a single `string_unicode` error at the field or item path, which `to_contract_issues` maps to `INVALID_TYPE` (20.12). `generate.ts` rejects a bare `str` with `GEN-STR`, the only kind pydantic-core accepts.

**Public Python models (`models.py`).** Each generated class whose contract has refinements is subclassed under the same name with a `@model_validator(mode="after")`. The validator calls the pure checks in `refinements.py` and raises one `ValidationError` built with `ValidationError.from_exception_data` that holds every issue found, each carrying `path`, `field_code` and optional `top_code` in its context. `simtj_contracts.__init__` re-exports only the public classes, so callers cannot reach a model without its refinements.

### Refinement register

Each row is implemented once in Zod (`.superRefine` on the schema named) and once in `refinements.py`, and has at least one invalid fixture. The issue path is listed so both sides emit the same pointer.

| ID | Contract | Rule | Path / code |
|---|---|---|---|
| RF-01 | PatchSet, PlanningProposal candidate | unique `opId` | `/operations/{j}/opId` of the second occurrence, `DUPLICATE` (4.6) |
| RF-02 | PatchSet, PlanningProposal candidate | no two operations share an `operationTargetKey` (25.2): at most one direction op per `edgeId`; one `SET_SIGNAL_PHASE` per (`junctionId`, `phaseId`); one transit op per `routeId`. The refinement calls the exported `operationTargetKey`, so the conflict rule and the merge rule cannot diverge. | `/operations/{j}` of the second, top code `CONFLICTING_OPERATIONS` (4.8, 25.2) |
| RF-03 | UPSERT_TRANSIT_ROUTE | unique `stopIds` | `/…/stopIds/{k}` of the repeat, `DUPLICATE` (8.3) |
| RF-04 | ScenarioVersion | `parentVersionId` null iff `versionId` = `v000001`; otherwise parent < version | `/parentVersionId`, `INVARIANT_VIOLATED` (4.2) |
| RF-05 | ComparisonResult | `comparable` false ⇒ `deltas` empty and `mismatches` non-empty; true ⇒ `mismatches` empty; baseline not in `comparisonRunIds`; `comparisonRunIds` unique; every `candidateRunId` and `mismatches[].runId` in `comparisonRunIds` | `/deltas`, `/mismatches`, `/comparisonRunIds/{k}`, `/deltas/{k}/candidateRunId` (5.4–5.7, 13.5) |
| RF-06 | ComparisonResult delta, EvaluationReport finding | `delta` = candidate − baseline within `DELTA_RELATIVE_TOLERANCE` (1e-9) × max(1, \|baseline\|); `deltaPercent` null iff baseline 0, else delta / baseline × 100 within the same tolerance scaled by 100; `unit` = `METRIC_UNITS[metric]` | `/deltas/{k}/delta`, `/deltaPercent`, `/unit` (13.2–13.4) |
| RF-07 | Run | SUCCEEDED ⇒ `resultManifestS3Key` and `runFingerprint`; FAILED ⇒ `failure`; `failure` only when FAILED | `/resultManifestS3Key`, `/runFingerprint`, `/failure` (10.3, 10.4) |
| RF-08 | ResultManifest | SUCCEEDED ⇒ `metricsKey`, ≥1 `trajectoryKeys`, one `artifactChecksums` entry for `metricsKey` and for each trajectory key; `labels` ⊇ {SIMULATED, SYNTHETIC_DEMAND}; `trajectoryKeys` unique | `/metricsKey`, `/trajectoryKeys`, `/artifactChecksums`, `/labels` (10.8, 10.10) |
| RF-09 | RunEvent | `run.stage` pair in `RUN_TRANSITIONS`; `run.completed` has `resultManifestS3Key` iff SUCCEEDED and `failureCategory` iff FAILED | `/toStatus`, `/resultManifestS3Key`, `/failureCategory` (11.4, 11.6) |
| RF-10 | TrajectoryChunk | start < end; each frame time in [start, end]; strictly increasing per vehicle; total frames ≤ `MAX_FRAMES_PER_TRAJECTORY_CHUNK`; unique `vehicleId` | `/endSimTimeSeconds`, `/vehicles/{v}/frames/{f}/0`, `/vehicles` (12.3–12.5) |
| RF-11 | Polygon | ring closed and ≥ 4 positions; total positions ≤ `MAX_POLYGON_VERTICES` | `/…/coordinates/{r}`, `/…/coordinates` (2.3, 2.6) |
| RF-11b | AxisAlignedBox | 5 positions, 4 distinct corners, axis-aligned edges, positive width and height | `/boundary/coordinates/0`, field code `NOT_A_BOX` |
| RF-11c | BboxWgs84 | min < max on both axes | `/bboxWgs84`, `INVARIANT_VIOLATED` (2.4) |
| RF-12 | StudyArea | boundary and bbox inside `SERVICE_REGION_BBOX_WGS84`; bbox equals the boundary's extent; `networkRevisionId` iff READY; `failure` iff FAILED | `/boundary`, `/bboxWgs84`, field code `OUTSIDE_SERVICE_REGION` (2.5, DC-5) |
| RF-13 | EvaluationReport | `comparable` false ⇒ `findings` empty; `evidenceRunIds` ⊇ {baselineRunId, candidateRunId}; at least one `limitations` entry starts with `SYNTHETIC_DEMAND_LIMITATION` (the entry may continue with locale or context text, 15.4 as amended); every `candidateRunId` in `comparisonRunIds` | `/findings`, `/findings/{k}/evidenceRunIds`, `/limitations` (15.2–15.4) |
| RF-14 | PlanningProposal | unique `candidateId`; RF-01 and RF-02 per candidate | `/candidates/{c}/candidateId`, `/candidates/{c}/operations/{j}…` (14.5, 14.6) |
| RF-15 | ErrorEnvelope, DemandBuild.failure, ProjectDeletionRecord.failure, Run.failure | `retryable` = `ERROR_CODE_TABLE[code].retryable` (Run.failure carries no `retryable`, so only the code enum applies) | `/retryable`, `/failure/retryable` (6.3, 24.28, 26.5) |
| RF-16 | Zone, ZoneInput | INTERNAL ⇒ `gatewayEdgeIds` empty; SURROUNDING ⇒ source and sink edges ⊆ gateway edges; each edge list unique | `/properties/gatewayEdgeIds`, `/properties/sourceEdgeIds/{k}` (24.7, 24.8) |
| RF-17 | ZoneSet, CreateZoneSetRequest | unique `zoneId` and `name` across features | `/features/{k}/properties/zoneId`, field codes `DUPLICATE_ZONE_ID`, `DUPLICATE_ZONE_NAME` |
| RF-18 | ZoneSetManifest | exactly one artifact per role `zonesGeojson`, `zonesTaz`; `zoneCount` in 1..`MAX_ZONES` | `/artifacts`, `/zoneCount` (24.13) |
| RF-19 | OdMatrix (standalone and nested) | unique OD_Key | `/odMatrix/{k}` of the second (`/{k}` at the root of a standalone `OdMatrix`), `DUPLICATE` (24.17) |
| RF-20 | CreateDemandBuildRequest, DemandRequest | unique `trafficInputs[].edgeId` | `/trafficInputs/{k}`, `DUPLICATE` (24.21) |
| RF-21 | TimeProfile | `endSeconds` > `startSeconds` | `/timeWindow/endSeconds` (24.19) |
| RF-22 | DemandBuild | READY ⇔ `demandRevisionId`; FAILED ⇔ `failure` | `/demandRevisionId`, `/failure` (24.26, 24.27) |
| RF-23 | DemandSwitch | from ≠ to | `/toDemandRevisionId`, field code `DEMAND_REVISION_UNCHANGED` (24.30) |
| RF-24 | ScenarioVersion | `demandSwitch.toDemandRevisionId` = `demandRevisionId` | `/demandSwitch/toDemandRevisionId` (24.32) |
| RF-25 | DemandRevisionManifest | routability sums in totals and per class; totals = Σ per class; `tripCount` = `routedTrips`; `assumptions.zoneSetRevisionId` = `zoneSetRevisionId`; exactly one artifact per role `odInputs`, `vtypes`, `trips`, `routes` | `/routability/…`, `/tripCount`, `/assumptions/zoneSetRevisionId`, `/artifacts` (24.36, 24.37, 24.40) |
| RF-26 | AllowlistUser, CreateAllowlistUserRequest | local part ≤ 64 | `/email`, `TOO_LONG` (23.27, 23.28) |
| RF-27 | VersionId | not `v000000` | the field's path |
| RF-28 | NetworkRevisionManifest, DemandRevisionManifest, ZoneSetManifest | `artifacts[].s3Key` unique | `/artifacts/{k}/s3Key` |
| RF-29 | ComparisonResult `disclosures` | every `disclosures[].runId` ∈ `comparisonRunIds` | `/disclosures/{k}/runId`, `INVARIANT_VIOLATED` (5.10) |
| RF-30 | ComparisonResult `provenance` | walking entries in order, entry k fails when it is a second `BASELINE`, a `BASELINE` whose `runId` ≠ `baselineRunId`, a `CANDIDATE` whose `runId` ∉ `comparisonRunIds`, or a `CANDIDATE` whose `runId` was already seen; after the walk, a missing baseline or candidate entry fails. Runs whether `comparable` is true or false. | `/provenance/{k}` for the first failing entry, else `/provenance`, `INVARIANT_VIOLATED` (5.13) |
| RF-31 | ComparisonResult `demandTotals` | `comparisonKind` `DEMAND` ⇒ `demandTotals` present; `STREET_CHANGE` ⇒ absent; entry `runId`s unique and equal, as a set, to the `provenance` run IDs | `/demandTotals` (`REQUIRED` when absent for DEMAND, `INVARIANT_VIOLATED` otherwise), `/demandTotals/{k}/runId` for a foreign or repeated run (5.15) |
| RF-32 | ComparisonResult delta | `betterDirection` = `BETTER_DIRECTION[metric]`; `outcome` = `UNCHANGED` when `delta` = 0, `IMPROVED` when (`delta` < 0 and `LOWER`) or (`delta` > 0 and `HIGHER`), `REGRESSED` otherwise. Exact comparison, `-0` counts as 0 (DC-15). | `/deltas/{k}/betterDirection`, `/deltas/{k}/outcome`, `INVARIANT_VIOLATED` (13.8, 13.9) |
| RF-33 | ProjectDeletionRecord status coupling | Three independent checks, each emitting at most one issue (DC-20). (a) `finishedAt`: absent when `DELETING`, present when `DELETED` or `FAILED`. (b) Walking `deletedObjectCount`, `deletedItemCount`, `expiresAt` in that order: when `DELETED`, the first absent field fails; otherwise the first present field fails. (c) `failure`: present exactly when `FAILED`. | (a) `/finishedAt`, (b) the first failing field's path, (c) `/failure`; field code `REQUIRED` for a missing field, `INVARIANT_VIOLATED` for a forbidden one (26.7, 26.8, 26.9) |
| RF-34 | ProjectDeletionRecord time arithmetic | (a) When `finishedAt` is present, `utcTimestampToEpochMillis(finishedAt)` ≥ `utcTimestampToEpochMillis(startedAt)`; equal times pass. (b) When `status` is `DELETED` and `finishedAt` and `expiresAt` are both present, `expiresAt` = `projectDeletionExpiresAt(finishedAt)`, that is `floor(epochMillis(finishedAt) / 1000) + PROJECT_DELETION_RECORD_RETENTION_SECONDS` (DC-17). Both sides use the same integer arithmetic, so no float or `Date` value is involved. | (a) `/finishedAt`, (b) `/expiresAt`, `INVARIANT_VIOLATED` (26.10, 26.11) |
| RF-35 | EvaluationReportList | `items[].requestId` unique | `/items/{k}/requestId` of the second occurrence, `DUPLICATE` (27.6) |
| RF-37 | ZoneSetManifest, ZoneSetPointer, DemandBuild, DemandPointer, DemandPointerView, DemandRevisionManifest | `origin` absent means `USER`. `DEFAULT` ⇒ `assumptionsVersion` present, and `createdBy` = `SYSTEM_ACTOR_ID` on the carriers that have `createdBy`. Not `DEFAULT` ⇒ no `assumptionsVersion` and `createdBy` ≠ `SYSTEM_ACTOR_ID` (DC-43) | `/assumptionsVersion` or `/createdBy` when missing or wrong for a `DEFAULT` document, `/origin` for a surplus on a non-`DEFAULT` one, `INVARIANT_VIOLATED` (29.2) |
| RF-38 | DemandRevisionManifest `assumptions.defaultProfile` | present exactly when `origin` is `DEFAULT`; `vehicleClassSplit.passenger` + `truck` = 1 within `SLICE_SHARE_SUM_TOLERANCE`; `gatewayCapacities.length` + `excludedGatewayEdges` = `gatewayEdgeCount` | `/assumptions/defaultProfile`, `/assumptions/defaultProfile/vehicleClassSplit`, `/assumptions/defaultProfile/gatewayEdgeCount`, `INVARIANT_VIOLATED` (29.4) |
| RF-39 | DefaultDemandInputs | `gatewayEdges[].edgeId` unique; no gateway `zoneId` equals `internalZoneId` | `/gatewayEdges/{k}/edgeId` (`DUPLICATE`), `/gatewayEdges/{k}/zoneId` (`INVARIANT_VIOLATED`) (29.5) |
| RF-40 | DefaultDemand | `READY` ⇒ `zoneSetRevisionId` and `demandRevisionId` present; `failure` present exactly when `FAILED`; `failure.retryable` = `ERROR_CODE_TABLE[code].retryable` (RF-15) | `/zoneSetRevisionId`, `/demandRevisionId`, `/failure`, `/failure/retryable`, `INVARIANT_VIOLATED` (29.6) |

Refinements run only when the object's base shape is valid, in both languages. Zod 4 skips an object's checks when its own parse has issues, and a Pydantic after-validator never runs when a field fails. The difference is scope: Zod still runs a nested object's refinement when a sibling field fails, and Pydantic does not. Each invalid fixture therefore contains exactly one defect (R-01).

### Pure functions

All functions below exist in TS and Python with the same name, camelCase in TS and snake_case in Python. They are pure: no I/O, no clock, no environment.

```ts
// network/reference-checker.ts (Requirement 3)
export type ReferenceError =
  | { code: 'NETWORK_REVISION_MISMATCH'; expected: string; actual: string }
  | { code: 'UNKNOWN_REFERENCE'; opId: string; path: string; unresolvedId: string };
export function checkPatchSetReferences(patchSet: PatchSet, index: NetworkIdIndex): ReferenceError[];
```

On a revision mismatch the function returns exactly one error and no per-operation results (3.3). Otherwise it checks operations in index order, and within one operation in field order:

- direction ops: `edgeId` ∈ `edgeIds`
- `SET_SIGNAL_PHASE`: `junctionId` ∈ `signalizedJunctionIds[].junctionId`, then `phaseId` ∈ that junction's `phaseIds`. A junction that exists but has no signal is unresolved.
- `UPSERT_TRANSIT_ROUTE`: each `stopIds[k]` ∈ `transitStopIds` (A-02). A new `routeId` is allowed, because this is an upsert.
- `REMOVE_TRANSIT_ROUTE`: `routeId` ∈ `transitRouteIds`

`path` is the JSON Pointer of the unresolved field. An empty list means every target resolves (3.5).

```ts
// scenario/scenario-version.ts (4.9, 4.10)
export type VersionPatchSetError = { code: 'NETWORK_REVISION_MISMATCH' | 'PATCH_SET_MISMATCH'; path: string };
export function checkVersionMatchesPatchSet(v: ScenarioVersion, p: PatchSet): VersionPatchSetError[];
// network mismatch first (path /networkRevisionId), then count mismatch (path /operationCount)

// realtime/run-event.ts (11.9)
export function isNewerEvent(lastSequence: number | null, event: RunEvent): boolean; // null → true

// ai/evaluation-report.ts (15.5, 15.8)
export type ReportMismatch = { path: string; reason: 'COMPARISON_ID' | 'COMPARISON_KIND' | 'COMPARABLE' | 'FINDING_NOT_IN_COMPARISON' | 'VALUE_MISMATCH' };
export function checkReportAgainstComparison(r: EvaluationReport, c: ComparisonResult): ReportMismatch | null;
// order (DC-14): /comparisonId, then /comparisonKind, then /comparable, then findings in report order
// findings matched to deltas by (candidateRunId, metric); baseline, candidate, delta, unit must be equal
// (exact equality: the report copies numbers, it does not recompute them); first difference wins

// run/lifecycle.ts (10.2)
export const RUN_TRANSITIONS: ReadonlyArray<readonly [RunStatus, RunStatus]>;
export function isAllowedTransition(from: RunStatus, to: RunStatus): boolean;
```

`RUN_TRANSITIONS` contains the forward chain `CREATED→VALIDATING→QUEUED→PREPARING→RUNNING→FINALIZING→SUCCEEDED`, plus `X→FAILED` and `X→CANCELLED` for every non-terminal X. Terminal states have no outgoing transition.

**Operation target key and candidate merge (`scenario/operation-target.ts`, Python `operation_target.py`, Requirement 25, gap G1).**

```ts
export const OPERATION_TARGET_KEY_SEPARATOR = '\u0000';
export function operationTargetKey(op: Operation): string;
//   REVERSE_DIRECTION | SET_EDGE_DIRECTION      → 'edge'   + SEP + edgeId
//   SET_SIGNAL_PHASE                            → 'signal' + SEP + junctionId + SEP + phaseId
//   UPSERT_TRANSIT_ROUTE | REMOVE_TRANSIT_ROUTE → 'route'  + SEP + routeId
export function mergeCandidateOperations(
  sourceOperations: readonly Operation[],
  candidateOperations: readonly Operation[],
): Operation[];
//   keys = new Set(candidateOperations.map(operationTargetKey))
//   return [...sourceOperations.filter(op => !keys.has(operationTargetKey(op))), ...candidateOperations]
```

```python
OPERATION_TARGET_KEY_SEPARATOR: Final = "\x00"
def operation_target_key(op: Operation) -> str: ...
def merge_candidate_operations(source_operations: Sequence[Operation], candidate_operations: Sequence[Operation]) -> list[Operation]: ...
```

Design points:

- **Why U+0000 is safe.** `SumoIdSchema` allows only printable ASCII `0x21`–`0x7E`, so no `edgeId`, `junctionId`, `phaseId` or `routeId` can contain the separator. Two different targets therefore never produce the same key, and a key splits back into its parts unambiguously.
- **The key groups operation types.** `REVERSE_DIRECTION` and `SET_EDGE_DIRECTION` share the `edge` key, and both transit operations share the `route` key, matching the 4.8 conflict rule. A candidate `SET_EDGE_DIRECTION` therefore replaces a source `REVERSE_DIRECTION` on the same edge. `2d-editor` imports this function and keeps any display sort order as a separate function (AIDLC ruling, 2026-10-31).
- **Operations are returned unchanged.** TS returns the same object references in a new array. Python returns the same frozen model instances in a new list. No `opId` is rewritten (25.4).
- **No validation inside the merge.** The function never throws for valid operations and does not check the result. The approval endpoint (`geospatial-persistence`) builds a `PatchSet` from the result and calls `parseContract('PatchSet', …)`. A result above `MAX_OPERATIONS_PER_PATCH_SET` or with a repeated `opId` (a source and a candidate operation that share an `opId` but not a target) is then rejected under 4.5 and 4.6 (25.5). The endpoint then runs `validatePatchSet` from `packages/scenario-engine`.
- **Purity.** Both modules import nothing but the operation types. The I/O-import test that covers `access/` (23.16) also covers `operation-target.ts` and `operation_target.py` (25.4).
- An operation with an unknown `type` cannot reach these functions through a parsed document. If one does, TS throws `TypeError` from the exhaustive `switch` and Python raises `ValueError`. Neither embeds the operation in the message.

**Project deletion helpers (`project/project-deletion.ts`, `project/project.ts`, `primitives/time.ts`, Python `helpers.py`, Requirement 26).**

```ts
export const PROJECT_DELETION_STATUSES = ['DELETING', 'DELETED', 'FAILED'] as const;
export function utcTimestampToEpochMillis(ts: UtcTimestamp): number;
//   fields from the UtcTimestamp pattern; days = daysFromCivil(year, month, day)  (integer arithmetic, DC-17)
//   return ((days * 86400 + hh * 3600 + mm * 60 + ss) * 1000) + millis
export function projectDeletionExpiresAt(finishedAt: UtcTimestamp): number;
//   Math.floor(utcTimestampToEpochMillis(finishedAt) / 1000) + PROJECT_DELETION_RECORD_RETENTION_SECONDS
export function isProjectDeleting(project: Project): boolean;   // project.deleting === true (DC-18)
```

```python
def utc_timestamp_to_epoch_millis(ts: str) -> int: ...
def project_deletion_expires_at(finished_at: str) -> int: ...   # (millis // 1000) + retention
def is_project_deleting(project: Project) -> bool: ...
```

- RF-34 calls these functions, and `geospatial-persistence` calls `projectDeletionExpiresAt` when it writes a `DELETED` record, so the stored TTL and the schema rule cannot disagree.
- Every value fits in a safe integer: the latest timestamp the pattern accepts is 9999-12-31T23:59:59.999Z, about 2.5 × 10^14 ms. Floor division gives the same result in both languages, including for years before 1970, whose negative result fails the `expiresAt` minimum of 0.
- `utcTimestampToEpochMillis` and `projectDeletionExpiresAt` validate their argument against `UtcTimestampSchema` and throw `ContractValidationError` (Python: raise it) for a malformed string. Refinements call an internal variant that skips the check, because the base shape has already passed.
- The functions read no clock. The worker passes its own `finishedAt`.

**Fingerprint (`run/fingerprint.ts`, Requirement 21).**

```ts
export const RunFingerprintInputsSchema: z.ZodObject;  // strict; exactly the 8 fields of 21.1
export function computeRunFingerprint(inputs: RunFingerprintInputs): Sha256Checksum;
// 1. RunFingerprintInputsSchema.parse(inputs)   (throws ContractValidationError on bad input)
// 2. bytes = UTF-8(JCS(inputs))                  (canonicalize / rfc8785)
// 3. return 'sha256:' + hex(SHA-256(bytes))      (node:crypto / hashlib)
```

Inputs are strings and integers only, so JCS number formatting is never exercised beyond integers. `fixtures/fingerprint/known-values.json` holds at least 3 input objects with their expected values (21.5). Changing the algorithm or the field set is a MAJOR change recorded in `CHANGELOG.md`.

**Key_Builder (`storage/keys.ts`, Python `keys.py`, Requirements 22, 24.42–24.44).**

Each builder takes one object argument with named IDs (Python: keyword-only arguments) and returns a string. Every ID is checked against its `ID_PATTERNS` entry. `name` and `chunkIndex` have their own checks. Every argument is also rejected if it contains `/`, `..`, whitespace or a control character. A failure throws `KeyBuilderError` (TS) or raises `KeyBuilderError(ValueError)` (Python), with `argument` set to the parameter name (22.4).

| Function (TS) | Key |
|---|---|
| `networkBoundaryKey`, `networkSourceOsmKey`, `networkRoadsKey`, `networkNetXmlKey`, `networkManifestKey` | `projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/` + `boundary.geojson`, `source.osm.xml`, `roads.geojson`, `network.net.xml`, `manifest.json` |
| `networkConversionSettingsKey`, `networkIdMappingKey`, `networkIdIndexKey`, `networkFeatureIndexKey` (DC-11) | same prefix + `conversion-settings.json`, `id-mapping.json`, `network-id-index.json`, `feature-index.json` |
| `scenarioInterventionsKey`, `scenarioManifestKey` | `projects/{projectId}/scenarios/{scenarioId}/versions/{scenarioVersionId}/` + `interventions.json`, `scenario-manifest.json` |
| `runInputKey({ …, name })` | `projects/{projectId}/runs/{runId}/inputs/{name}`, `name` matches `^[a-z0-9][a-z0-9._-]{0,127}$` and contains no `..` |
| `runMetricsKey`, `runResultManifestKey` | `…/runs/{runId}/outputs/metrics.json`, `…/outputs/manifest.json` |
| `runTrajectoryKey({ …, chunkIndex })` | `…/runs/{runId}/outputs/trajectories-{NNNN}.json.gz`, `chunkIndex` an integer 1..9999, 4-digit zero-padded (22.3) |
| `aiResultKey` | `projects/{projectId}/ai/{requestId}/result.json` |
| `demandManifestKey`, `demandOdInputsKey`, `demandVtypesKey`, `demandTripsKey`, `demandRoutesKey` | `projects/{projectId}/demand/{demandRevisionId}/` + `manifest.json`, `od-inputs.json`, `vtypes.add.xml`, `trips.trips.xml`, `routes.rou.xml` |
| `demandBuildInputsKey` | `projects/{projectId}/demand-builds/{demandBuildId}/inputs.json` |
| `zoneSetGeojsonKey`, `zoneSetTazKey`, `zoneSetManifestKey` | `projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}/` + `zones.geojson`, `zones.taz.xml`, `manifest.json` |
| `comparisonResultKey` | `projects/{projectId}/comparisons/{comparisonId}/result.json` |

**DynamoDB key values (Requirement 26, DC-19).** These live in the same `storage/keys.ts` and `keys.py`, take `{ projectId }` (Python: keyword-only `project_id`) and use the same argument checks and `KeyBuilderError` (26.16).

| Function (TS) | Returns |
|---|---|
| `projectDeletionRecordKey({ projectId })` | `{ PK: 'PROJECTDELETION#' + projectId, SK: 'META' }` (26.14). Python returns a `dict[str, str]` with the same keys. |
| `projectItemsPartitionValue({ projectId })` | `'PROJECTITEMS#' + projectId`, the Project_Items_Partition_Value (26.15) |

The prefixes are exported as `PROJECT_DELETION_PK_PREFIX`, `PROJECT_DELETION_SK` and `PROJECT_ITEMS_PK_PREFIX`. Because `projectId` never contains `#` (its `prj-` pattern allows only `[a-z0-9-]`), stripping the fixed prefix returns the original ID, and two different IDs never produce the same value, even when one is a string prefix of the other (26.17).

`parseKey(key: string): ParsedKey | null` exists in TS only (22.6). It matches the key against one anchored pattern per S3 key kind, built from the same template table as the builders, and returns `{ kind, args }`. No template contains `latest`, a date or any mutable segment (22.7). A test checks the template table for that.

### Access control (`src/access/`, Python `authz.py`, Requirement 23)

```ts
export const ROLES = ['simtj-admin', 'simtj-scenario-admin', 'simtj-scenario-runner', 'simtj-player'] as const;
export const ROLE_RANK: Readonly<Record<Role, number>> = { 'simtj-admin': 4, 'simtj-scenario-admin': 3, 'simtj-scenario-runner': 2, 'simtj-player': 1 };
export const PERMISSIONS = [/* 22 values, order of 23.3 */] as const;
export const PERMISSION_KIND: Readonly<Record<Permission, 'READ' | 'WRITE'>>;
export const PERMISSION_MATRIX: Readonly<Record<Role, Readonly<Record<Permission, Grant>>>>;
export type AuthzReason = 'ROLE_DENIED' | 'NOT_A_MEMBER' | 'NOT_RUN_CREATOR';
export const AUTHZ_REASON_ERROR_CODE = { ROLE_DENIED: 'FORBIDDEN', NOT_RUN_CREATOR: 'FORBIDDEN', NOT_A_MEMBER: 'NOT_FOUND' } as const;

export function authorize(i: { role: Role | null; permission: Permission; isProjectMember: boolean; isRunCreator: boolean }):
  { allowed: true; reason: null } | { allowed: false; reason: AuthzReason };
export function resolveRole(groups: readonly string[]): Role | null;
```

`authorize` decides in this order:

1. `role` null → `ROLE_DENIED` (23.15).
2. `role` ≠ admin and not a member → `NOT_A_MEMBER` (23.12).
3. Grant `DENY` → `ROLE_DENIED` (23.13).
4. Grant `ALLOW_IF_RUN_CREATOR` and not the creator → `NOT_RUN_CREATOR` (23.14).
5. Otherwise allowed.

Admin skips step 2 (23.11). Membership is checked before the grant, so a non-member always learns nothing and gets `NOT_FOUND`, even for a Permission the role lacks. `resolveRole` keeps the group names that equal a Role value and returns the one with the highest `ROLE_RANK`, or null (23.17, 23.18).

Permission_Matrix (A = `ALLOW`, – = `DENY`, C = `ALLOW_IF_RUN_CREATOR`). `PERMISSION_KIND` is R for the five read permissions and W for the rest (23.4).

| Permission | Kind | admin | scenario-admin | scenario-runner | player |
|---|---|---|---|---|---|
| `project.view` | R | A | A | A | A |
| `project.create` | W | A | – | – | – |
| `project.delete` | W | A | – | – | – |
| `project.members.manage` | W | A | – | – | – |
| `studyArea.prepare` | W | A | A | – | – |
| `zones.manage` | W | A | – | – | – |
| `demand.edit` | W | A | A | – | – |
| `scenario.create` | W | A | A | – | – |
| `scenarioVersion.save` | W | A | A | – | – |
| `proposal.request` | W | A | A | – | – |
| `proposal.approve` | W | A | A | – | – |
| `run.create` | W | A | A | A | – |
| `run.cancel` | W | A | A | C | – |
| `run.viewLive` | R | A | A | A | – |
| `run.replay` | R | A | A | A | A |
| `comparison.create` | W | A | A | A | – |
| `comparison.view` | R | A | A | A | A |
| `evaluation.request` | W | A | A | – | – |
| `evaluation.view` | R | A | A | A | A |
| `admin.limits` | W | A (DC-8) | – | – | – |
| `admin.fallbackFlag` | W | A (DC-8) | – | – | – |
| `admin.users.manage` | W | A | – | – | – |

### Python constants generation

`tools/python-constants.ts` writes `_generated/constants.py` from the TS values. That file holds: `BOUNDS` entries as module-level `UPPER_SNAKE` names, `ERROR_CODES`, `ERROR_CODE_TABLE`, `FIELD_ERROR_CODES`, `SCHEMA_ISSUE_CODES`, `FIELD_CODE_RULES`, `ROLES`, `ROLE_RANK`, `PERMISSIONS`, `PERMISSION_KIND`, `PERMISSION_MATRIX`, `AUTHZ_REASON_ERROR_CODE`, `COMPARABILITY_FIELDS`, `D02_METRICS`, `METRIC_UNITS`, `RUN_STATUSES`, `RUN_TRANSITIONS`, `FAILURE_CATEGORIES`, `VEHICLE_CLASSES`, `VTYPE_DEFAULTS`, `RENDERED_VEHICLE_TYPES`, `SYNTHETIC_DEMAND`, `SIMULATED`, `SYNTHETIC_DEMAND_LIMITATION`, `SERVICE_REGION_BBOX_WGS84`, `CURRENT_SCHEMA_VERSION`, `ID_PATTERNS`, `COMPARISON_KINDS`, `BETTER_DIRECTION`, `DELTA_OUTCOMES`, `DISCLOSURE_CODES`, `PLANNING_GOALS`, `PLANNING_LOCALES`, `OPERATION_TARGET_KEY_SEPARATOR`, `PROJECT_DELETION_STATUSES`, `PROJECT_DELETION_PK_PREFIX`, `PROJECT_DELETION_SK`, `PROJECT_ITEMS_PK_PREFIX` and the Key_Builder template table. Values are emitted as literal `tuple` and `MappingProxyType` structures in TS declaration order. The Python modules import these constants and never redefine them.

Generation alone does not prove parity, because the file could be stale or edited by hand. `tools/dump_constants.py` imports `simtj_contracts` and writes `fixtures/parity/py/constants.json`. The TS test `constants-parity.test.ts` compares every TS export with that Python-produced file (20.4, 23.7, 24.48), and the drift check proves the file is current.

### Exported fixture paths

```ts
export const CONTRACT_FIXTURES_DIR: string;      // absolute, from import.meta.url
export const DEMAND_DRAFT_FIXTURES_DIR: string;  // <fixtures>/demand-drafts (24.52)
```

```python
FIXTURES_DIR: Path = Path(__file__).resolve().parents[3] / "fixtures"
DEMAND_DRAFT_FIXTURES_DIR: Path = FIXTURES_DIR / "demand-drafts"
```

The Python path resolves inside the monorepo, where the member is an editable install. It is for tests only. Wheels built for Lambda or containers do not ship fixtures, and nothing at runtime reads them.

## Data Models

Notation: `?` marks an optional field, `| null` a required nullable field, and `[…]≤NAME` an array bounded by constant `NAME`. Every object is strict. "Doc" contracts carry `schemaVersion` (DC-9). Every string not listed with a pattern is bounded by the constant shown.

### Contract registry

| Kind | Contracts |
|---|---|
| Document (with `schemaVersion`, start `1.0.0`) | `Project`, `StudyArea`, `NetworkRevisionManifest`, `NetworkIdIndex`, `DemandRevisionManifest`, `Scenario`, `ScenarioVersion`, `PatchSet`, `Run`, `ResultManifest`, `RunMetrics`, `RunEvent` (each member), `TrajectoryChunk`, `ComparisonResult`, `PlanningProposal`, `EvaluationReport`, `ProjectMembership`, `ZoneSet`, `ZoneSetManifest`, `DemandRequest`, `DemandBuild`, `ProjectDeletionRecord` (stored item and response body, 26.1) |
| Request (API body, no `schemaVersion`) | `CreateProjectRequest`, `CreateScenarioVersionRequest`, `CreateRunRequest`, `CreateAllowlistUserRequest`, `ChangeRoleRequest`, `CreateZoneSetRequest`, `CreateDemandBuildRequest`, `DemandSwitchRequest`, `CreatePlanningRequest` |
| View / response (no `schemaVersion`) | `ErrorEnvelope`, `AllowlistUser`, `ProjectMemberView`, `ProjectMemberListResponse`, `EvaluationReportSummary`, `EvaluationReportList` (27.1) |
| Embedded (no `schemaVersion`) | `TelemetrySample`, `Zone`, `ZoneInput`, `TrafficInput`, `OdCell`, `OdMatrix`, `TimeProfile`, `DemandSwitch`, operation schemas, `ArtifactEntry`, `ComparisonDisclosure`, `ComparisonLimitation`, `ComparisonProvenanceEntry`, `DemandTotalsEntry` |

Every name above gets a `schema/<Name>.schema.json` and a public Python class. `_bundle.schema.json` holds all of them under `$defs` for the Pydantic generator.

### Contract_Constants (`constants/bounds.ts`)

Values set by the requirements are fixed. Values marked † are starting values under A-09 and A-19. Loosening a bound is a MINOR change and tightening it is a MAJOR change (18.5).

| Constant | Value | Constant | Value |
|---|---|---|---|
| `MAX_OPERATIONS_PER_PATCH_SET` | 200 | `MAX_ZONES` | 40 |
| `MAX_NAME_LENGTH` | 120 | `MAX_EDGES_PER_ZONE` | 2,000 † |
| `MAX_MESSAGE_LENGTH` | 500 | `MAX_TRAFFIC_INPUTS` | 200 † |
| `MAX_RATIONALE_LENGTH` | 2,000 | `MAX_OD_CELLS` | `MAX_ZONES² × VEHICLE_CLASSES.length` = 12,800 |
| `MAX_NARRATIVE_LENGTH` | 8,000 | `MAX_VEHICLES_PER_HOUR_PER_CELL` | 10,000 † |
| `MAX_ASSUMPTIONS` | 10 | `MAX_TIME_SLICES` | 96 † |
| `MAX_FIELD_ERRORS` | 50 | `MAX_UNROUTABLE_TRIP_IDS` | 1,000 † |
| `MAX_STOPS_PER_ROUTE` | 100 | `MAX_EMAIL_LENGTH` | 254 |
| `MAX_CANDIDATES_PER_PROPOSAL` | 5 | `MAX_EMAIL_LOCAL_PART_LENGTH` | 64 |
| `MAX_COMPARISON_RUNS` | 4 | `MAX_SEED` | 2,147,483,647 |
| `MAX_FINDINGS` | 50 | `MIN_SIGNAL_PHASE_SECONDS` / `MAX_SIGNAL_PHASE_SECONDS` | 1 / 300 |
| `MAX_POLYGON_VERTICES` | 1,000 | `MAX_HEADWAY_MINUTES` | 120 |
| `MAX_SUMO_ID_LENGTH` | 128 | `MIN_RUN_DURATION_SECONDS` / `MAX_RUN_DURATION_SECONDS` | 60 / 7,200 |
| `MAX_TELEMETRY_VEHICLES` | **200** (DC-3) † | `MAX_METADATA_ITEM_BYTES` | 32,768 |
| `MAX_MQTT_PAYLOAD_BYTES` | 65,536 | `MAX_FRAMES_PER_TRAJECTORY_CHUNK` | 200,000 † |
| `MAX_TRAJECTORY_KEYS` | 9,999 | `MAX_TRAJECTORY_CHUNK_INDEX` | 9,999 |
| `MIN_SIGNAL_CYCLE_SECONDS` / `MAX_SIGNAL_CYCLE_SECONDS` | 30 / 300 (20.6) | `MAX_DISCLOSURES` | 8 = 2 × `MAX_COMPARISON_RUNS` (20.7) |
| `MAX_COMPARISON_LIMITATIONS` | 1 (20.7) | `MAX_PLANNING_NOTE_LENGTH` | 500 (20.7) |
| `MAX_MEMBERS_PAGE` | 100 (20.7) | `MAX_EVALUATION_REPORTS_PAGE` | 50 (20.8) |
| `PROJECT_DELETION_RECORD_RETENTION_SECONDS` | 2,592,000 = 30 × 86,400 (20.8) | | |

`MIN_SIGNAL_CYCLE_SECONDS` and `MAX_SIGNAL_CYCLE_SECONDS` bound no schema field. A `PatchSet` holds only the changed phase durations, not the base cycle, so the Zod_Schemas cannot check a cycle sum (20.6). The constants exist for the `2d-editor` patch set validator. The schema-walk bound test therefore skips them, and the constants parity test still covers them.

`PROJECT_DELETION_RECORD_RETENTION_SECONDS` is not a bound either. It is an offset in the RF-34 arithmetic, so the schema walk skips it too, and the bound fixture rule of 20.5 is met by the RF-34 invalid fixtures, which put `expiresAt` one second off the computed value in each direction. `MAX_EVALUATION_REPORTS_PAGE` is an ordinary `maxItems` bound on `EvaluationReportList.items` and gets a generated `bound-MAX_EVALUATION_REPORTS_PAGE.json` fixture with 51 items that have distinct `requestId` values, so the bound is the only defect (27.5).

Additional bounds this design needs so that every string, array and number has a named maximum (20.3). All are †:

| Constant | Value | Used by |
|---|---|---|
| `MAX_ID_SUFFIX_LENGTH` | 48 | prefixed IDs |
| `MIN_IDEMPOTENCY_KEY_LENGTH` / `MAX_IDEMPOTENCY_KEY_LENGTH` | 16 / 128 | `idempotencyKey` |
| `MAX_S3_KEY_LENGTH` | 1,024 | every `*S3Key`, `metricsKey`, `trajectoryKeys[]` |
| `MAX_ARN_LENGTH` | 2,048 | `executionArn`, `ecsTaskArn` |
| `MAX_JSON_POINTER_LENGTH` | 512 | `fieldErrors[].path` |
| `MAX_TEXT_ITEM_LENGTH` | 500 | `assumptions[]`, `limitations[]`, attribution, provider |
| `MAX_LIMITATIONS` | 10 | `EvaluationReport.limitations` |
| `MAX_VERSION_STRING_LENGTH` | 32 | `sumoVersion`, `netconvertVersion`, generator version, `schemaVersion` |
| `MAX_PROJECTION_LENGTH` | 256 | netconvert projection string |
| `MAX_ARTIFACTS` | 32 | `artifacts[]`, `artifactChecksums[]` beyond trajectories |
| `MAX_POLYGON_RINGS` | 16 | Polygon rings |
| `MAX_INDEX_EDGES` / `MAX_INDEX_JUNCTIONS` | 50,000 / 50,000 | `NetworkIdIndex`, manifest counts |
| `MAX_INDEX_SIGNALS` / `MAX_PHASES_PER_SIGNAL` | 5,000 / 32 | `signalizedJunctionIds` |
| `MAX_INDEX_TRANSIT_STOPS` / `MAX_INDEX_TRANSIT_ROUTES` | 5,000 / 1,000 | `NetworkIdIndex` |
| `MAX_VEHICLES_PER_TRAJECTORY_CHUNK` | 20,000 | `TrajectoryChunk.vehicles` |
| `MAX_SIM_TIME_SECONDS` | 86,400 | sim times, `timeWindow` |
| `MAX_SPEED_MPS` | 100 | `speedMps` in telemetry and frames |
| `MAX_SAMPLE_INTERVAL_SECONDS` | 60 | `sampleIntervalSeconds` |
| `MAX_EVENT_SEQUENCE` | 9,007,199,254,740,991 | `sequence` (safe integer) |
| `MAX_TRIP_COUNT` | 10,000,000 | demand counts |
| `MAX_ARTIFACT_BYTES` | 5,497,558,138,880 | `artifacts[].bytes` (S3 object limit) |
| `MAX_METRIC_VALUE` | 1e12 | D-02 metric values, delta fields |
| `MAX_GATEWAY_TOLERANCE_METERS` | 100 | `ZoneSetManifest.gatewayToleranceMeters` |
| `MAX_FAILURE_REASONS` / `MAX_REASON_IDS` / `MAX_FAILURE_REASON_LENGTH` | 5 / 16 / 100 | `StudyArea.failure.reasons` (DC-26: worst case 31,147 bytes) |
| `MAX_CODE_LENGTH` | 64 | open code strings (`run.warning.code`, study area failure codes) |
| `MAX_DELTAS` / `MAX_MISMATCHES` | `MAX_COMPARISON_RUNS × 5` = 20 | `ComparisonResult` |
| `MAX_COMPARISON_PARTICIPANTS` | `MAX_COMPARISON_RUNS + 1` = 5 (DC-16) | `provenance`, `demandTotals`, `evidenceRunIds` |
| `MAX_CURSOR_LENGTH` | 2,048 (DC-16, value from 23.32) | `ProjectMemberListResponse.nextCursor` |
| `MAX_DELETED_COUNT` | 9,007,199,254,740,991 (safe integer) | `ProjectDeletionRecord.deletedObjectCount`, `deletedItemCount` (26.4) |
| `MAX_EPOCH_SECONDS` | 253,404,892,799 = epoch seconds of 9999-12-31T23:59:59Z + `PROJECT_DELETION_RECORD_RETENTION_SECONDS` | `ProjectDeletionRecord.expiresAt` (26.6), so every value RF-34 can compute is in range |
| `DELTA_RELATIVE_TOLERANCE` | 1e-9 | RF-06 |
| `SLICE_SHARE_SUM_TOLERANCE` | 0.0001 | demand draft fixtures, builder check (24.50) |

### Labels and constants (`constants/labels.ts`, `demand/vehicle-class.ts`)

- `SIMULATED = 'SIMULATED'`, `SYNTHETIC_DEMAND = 'SYNTHETIC_DEMAND'`, `DATA_LABELS = [SIMULATED, SYNTHETIC_DEMAND]`.
- `SYNTHETIC_DEMAND_LIMITATION = 'Demand is synthetic: OD volumes are assumptions, not observed traffic. Do not infer measured city effects.'` The text is `en-US`, as `ai-evaluation-agent` A-14 requires.
- `VEHICLE_CLASSES = ['passenger', 'taxi', 'motorcycle', 'delivery', 'truck', 'trailer', 'coach', 'bicycle']` (24.2).
- `RENDERED_VEHICLE_TYPES = [...VEHICLE_CLASSES, 'bus']` (12.9).
- `VTYPE_DEFAULTS` (24.23). The version is `1.0.0`. Values come from SUMO's vClass defaults, with Krauss `sigma` 0.5. Units are m, m/s and m/s².

| key | vClass | length | maxSpeed | accel | decel | sigma |
|---|---|---|---|---|---|---|
| passenger | passenger | 5.0 | 55.56 | 2.6 | 4.5 | 0.5 |
| taxi | taxi | 5.0 | 55.56 | 2.6 | 4.5 | 0.5 |
| motorcycle | motorcycle | 2.2 | 55.56 | 6.0 | 10.0 | 0.5 |
| delivery | delivery | 6.5 | 55.56 | 2.6 | 4.5 | 0.5 |
| truck | truck | 7.1 | 36.11 | 1.3 | 4.0 | 0.5 |
| trailer | trailer | 16.5 | 36.11 | 1.0 | 4.0 | 0.5 |
| coach | coach | 14.0 | 27.78 | 2.0 | 4.0 | 0.5 |
| bicycle | bicycle | 1.6 | 13.89 | 1.2 | 3.0 | 0.5 |

`fixtures/vtype-defaults.snapshot.json` stores this table. The test fails when any value differs from the snapshot while `version` is unchanged (24.24). Changing a value means bumping `version` and refreshing the snapshot in the same PR.

### Error code table (`errors/codes.ts`)

`ERROR_CODE_TABLE: Record<ErrorCode, { http: number; retryable: boolean }>`. Rows 1–18 are 6.2 and 6.3. Rows 19–28 are 24.45 and 24.46. Rows 29–36 are the Demand_Builder codes (DC-2, now 6.2 and 6.8). Rows 37–41 are the 2026-10-31 additions of 6.2 and 6.8. Rows 42 and 43 are the project deletion codes of 6.9 and 6.10. `NETWORK_NOT_READY`, which 6.2 now also lists, stays row 28 with the 24.46 values.

| # | Code | HTTP | Retryable | # | Code | HTTP | Retryable |
|---|---|---|---|---|---|---|---|
| 1 | `VALIDATION_ERROR` | 400 | no | 19 | `OD_UNKNOWN_ZONE` | 400 | no |
| 2 | `UNSUPPORTED_SCHEMA_VERSION` | 400 | no | 20 | `OD_BUS_NOT_ALLOWED` | 400 | no |
| 3 | `PAYLOAD_TOO_LARGE` | 413 | no | 21 | `OD_SURROUNDING_SELF_PAIR` | 400 | no |
| 4 | `UNAUTHENTICATED` | 401 | no | 22 | `ZONE_HAS_NO_SOURCE` | 400 | no |
| 5 | `FORBIDDEN` | 403 | no | 23 | `ZONE_HAS_NO_SINK` | 400 | no |
| 6 | `NOT_FOUND` | 404 | no | 24 | `TRAFFIC_INPUT_NOT_GATEWAY` | 400 | no |
| 7 | `VERSION_CONFLICT` | 409 | no | 25 | `ZONE_SET_NOT_READY` | 409 | no |
| 8 | `IDEMPOTENCY_CONFLICT` | 409 | no | 26 | `ZONE_SET_NETWORK_MISMATCH` | 409 | no |
| 9 | `CONFLICTING_OPERATIONS` | 400 | no | 27 | `ZONE_SET_CHECKSUM_MISMATCH` | 500 | no |
| 10 | `UNKNOWN_REFERENCE` | 400 | no | 28 | `NETWORK_NOT_READY` | 409 | yes |
| 11 | `NETWORK_REVISION_MISMATCH` | 409 | no | 29 | `NETWORK_CHECKSUM_MISMATCH` | 500 | no |
| 12 | `PATCH_SET_MISMATCH` | 500 | no | 30 | `NETWORK_PARSE_FAILED` | 500 | no |
| 13 | `INCOMPARABLE_RUNS` | 409 | no | 31 | `DEMAND_UNROUTABLE_THRESHOLD` | 422 | no |
| 14 | `RATE_LIMITED` | 429 | yes | 32 | `DEMAND_EMPTY` | 422 | no |
| 15 | `SERVICE_UNAVAILABLE` | 503 | yes | 33 | `DEMAND_TRIP_CAP_EXCEEDED` | 400 | no |
| 16 | `INTERNAL_ERROR` | 500 | no | 34 | `DEMAND_BUILD_TIMEOUT` | 504 | yes |
| 17 | `LAST_ADMIN` | 409 | no | 35 | `DEMAND_TOOL_FAILED` | 500 | no |
| 18 | `USER_NOT_ALLOWLISTED` | 404 | no | 36 | `DEMAND_PERSIST_FAILED` | 503 | yes |
| 37 | `ROLE_CONFLICT` | 409 | no | 38 | `EVENT_INVALID` | 400 | no |
| 39 | `PUBLISH_FAILED` | 503 | yes | 40 | `EVENT_SEQUENCE_STALE` | 409 | no |
| 41 | `TOPIC_ID_INVALID` | 400 | no | 42 | `PROJECT_HAS_ACTIVE_RUNS` | 409 | no |
| 43 | `PROJECT_DELETION_FAILED` | 503 | yes | | | | |

Rationale for the statuses the requirements leave open:

- `UNAUTHENTICATED` is not retryable because repeating the same request with the same token cannot succeed. The client refreshes the token first.
- `VERSION_CONFLICT` is not retryable because the client must reload the head version.
- `PATCH_SET_MISMATCH` is 500 because `operationCount` and the network revision are set server-side, so a mismatch means stored data is inconsistent. This follows the A-22 reasoning for `ZONE_SET_CHECKSUM_MISMATCH`.
- `INTERNAL_ERROR` is not retryable because the server does not know that a retry is safe.
- The builder codes report asynchronous build results in `DemandBuild.failure`. Their HTTP status applies only when a handler reports one synchronously, for example `DEMAND_TRIP_CAP_EXCEEDED` at request time.
- `PROJECT_HAS_ACTIVE_RUNS` and `PROJECT_DELETION_FAILED` take their values from 6.10. `PROJECT_HAS_ACTIVE_RUNS` is not retryable because the same request fails until the runs finish or are cancelled. `PROJECT_DELETION_FAILED` is retryable because `geospatial-persistence` Requirement 29 criterion 7 restarts a `FAILED` deletion. It reaches users mostly through `ProjectDeletionRecord.failure`, where RF-15 ties `retryable` to this row (26.5).

`FIELD_ERROR_CODES` (24.47) maps each of `NOT_A_BOX`, `INVALID_POLYGON`, `SELF_INTERSECTING`, `OUTSIDE_SERVICE_REGION`, `INTERNAL_ZONE_OUTSIDE_STUDY_AREA`, `SURROUNDING_ZONE_INSIDE_STUDY_AREA`, `GATEWAY_EDGE_UNKNOWN`, `GATEWAY_EDGE_NOT_ON_BOUNDARY`, `DUPLICATE_ZONE_ID`, `DUPLICATE_ZONE_NAME`, `TOO_MANY_ZONES`, `ZONE_HAS_NO_EDGES`, `DEMAND_SWITCH_REQUIRED`, `DEMAND_REVISION_UNCHANGED` and `OD_BUS_NOT_ALLOWED` to `{ retryable: false }`.

### Errors and access shapes

| Contract | Fields |
|---|---|
| `FieldError` | `path` (JSON Pointer ≤ `MAX_JSON_POINTER_LENGTH`), `code` (`ERROR_CODES ∪ FIELD_ERROR_CODES ∪ SCHEMA_ISSUE_CODES`), `message` ≤ `MAX_MESSAGE_LENGTH` |
| `ErrorEnvelope` | `code` (ErrorCode), `message` ≤ `MAX_MESSAGE_LENGTH`, `correlationId` (UUID), `retryable` (= table, RF-15), `fieldErrors?` […]≤`MAX_FIELD_ERRORS` |
| `ProjectMembership` (doc) | `schemaVersion`, `projectId`, `userSub` (UUID), `addedBy` (UUID), `addedAt` (UtcTimestamp). No `role`, `email` or `displayName` (23.9, 23.33). The stored item stays free of personal data, and `ProjectMemberView` is built from it plus a server-side Cognito read. |
| `AllowlistUser` (view) | `userSub`, `email`, `role`, `enabled`, `createdAt`, `lastSignInAt?` |
| `CreateAllowlistUserRequest` | `email`, `role` |
| `ChangeRoleRequest` | `role` |
| `ProjectMemberView` (view, 23.30–23.33) | `userSub` (UUID), `email` (Email) `\| null`, `displayName` 1..`MAX_NAME_LENGTH` `\| null`, `role` (Role) `\| null`, `addedBy` (UUID), `addedAt` (UtcTimestamp). The three nullable fields are required keys, so a missing Cognito attribute is an explicit `null`, never an omitted key or an invented value. The API maps an empty Cognito `name` attribute to `null`, because the contract forbids an empty `displayName`. RF-26 applies when `email` is not null. |
| `ProjectMemberListResponse` (view) | `items` 0..`MAX_MEMBERS_PAGE` `ProjectMemberView`, `nextCursor` ≤ `MAX_CURSOR_LENGTH` `\| null` (23.32). The cursor is opaque, so no pattern is applied. |
| `Email` | `^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$`, length ≤ `MAX_EMAIL_LENGTH`, local part ≤ 64 (RF-26). An uppercase letter fails the pattern at `/email` (23.28) |

### Project, study area, network

| Contract | Fields |
|---|---|
| `Project` (doc) | `schemaVersion`, `projectId`, `createdBy` (UUID, audit only, 9.1a), `name` 1..`MAX_NAME_LENGTH`, `createdAt`, `deleting?` (boolean, no default; absent means `false`, read through `isProjectDeleting`, 26.12, DC-18) |
| `CreateProjectRequest` | `name`. No `deleting`, so a client-supplied `deleting` fails as an undeclared property (26.13) |
| `ProjectDeletionRecord` (doc, 26.1 to 26.11) | `schemaVersion`, `projectId` (`prj-`), `status` (`PROJECT_DELETION_STATUSES`), `requestedBy` (UUID, Cognito `sub` of the Admin), `startedAt` (UtcTimestamp), `correlationId` (UUID), `finishedAt?` (UtcTimestamp), `deletedObjectCount?` and `deletedItemCount?` (int 0..`MAX_DELETED_COUNT`), `failure? { code: ErrorCode, retryable }` (strict, exactly these two fields, RF-15), `expiresAt?` (Epoch_Seconds: int 0..`MAX_EPOCH_SECONDS`, an exception to 1.7 because it is the Projects_Table TTL attribute, A-26) (RF-33, RF-34) |
| `StudyArea` (doc) | `schemaVersion`, `areaId`, `projectId`, `name`, `boundary` (AxisAlignedBox, DC-4), `bboxWgs84`, `networkRevisionId?` (iff READY), `boundaryS3Key`, `status` (`PENDING`, `PREPARING`, `VALIDATING`, `READY`, `FAILED`; DC-5), `failure?` (iff FAILED) `{ code: ^[A-Z][A-Z0-9_]*$ ≤ MAX_CODE_LENGTH, reasons: [{ reason, ids: SumoId[]≤MAX_REASON_IDS, count }]≤MAX_FAILURE_REASONS }` |
| `ArtifactEntry` | `role` (enum per manifest), `s3Key`, `checksum` (Sha256), `bytes` 0..`MAX_ARTIFACT_BYTES` |
| `NetworkRevisionManifest` (doc) | `schemaVersion`, `networkRevisionId`, `projectId`, `areaId`, `source { provider, extractDate (YYYY-MM-DD), license: "ODbL-1.0", attribution }`, `extractionOptions { highwayTypes: string[]≤32, includeTransit: boolean }`, `bufferMeters` 0..5,000, `projection`, `netconvertVersion`, `edgeCount`, `junctionCount`, `bboxWgs84`, `idMappingS3Key`, `idMappingChecksum`, `artifacts` (roles `boundary`, `sourceOsm`, `roads`, `network`, `conversionSettings`, `idMapping`, `networkIdIndex`, `featureIndex`), `createdAt` |
| `NetworkIdIndex` (doc) | `schemaVersion`, `networkRevisionId`, `edgeIds`, `junctionIds`, `signalizedJunctionIds: [{ junctionId, phaseIds: SumoId[]≤MAX_PHASES_PER_SIGNAL }]`, `transitStopIds`, `transitRouteIds` |

`extractionOptions` is a closed object with the two fields `geospatial-persistence` records. Adding an option later is a MINOR bump. `bufferMeters` keeps the 300 m default (geo A-10) inside its range.

`ProjectDeletionRecord` field presence by `status` (RF-33). Every other field is always required.

| `status` | `finishedAt` | `deletedObjectCount`, `deletedItemCount`, `expiresAt` | `failure` |
|---|---|---|---|
| `DELETING` | absent | absent | absent |
| `DELETED` | required, ≥ `startedAt` (RF-34) | required; `expiresAt` = `projectDeletionExpiresAt(finishedAt)` (RF-34) | absent |
| `FAILED` | required, ≥ `startedAt` (RF-34) | absent | required |

A `FAILED` record has no `expiresAt`, so DynamoDB TTL never removes it and the Admin can restart the deletion (A-26). The record lives at `projectDeletionRecordKey(projectId)`, outside the project's own partition, so the cascade that deletes the Project_Item_Set does not delete it.

### Scenario, patch set, version

| Contract | Fields |
|---|---|
| `Operation` (union on `type`) | `REVERSE_DIRECTION { opId, type, edgeId, expectedEdgeRevision? }`; `SET_EDGE_DIRECTION { opId, type, edgeId, direction: ONE_WAY_FORWARD \| ONE_WAY_REVERSE \| TWO_WAY, expectedEdgeRevision? }`; `SET_SIGNAL_PHASE { opId, type, junctionId, phaseId, durationSeconds 1..300 int }`; `UPSERT_TRANSIT_ROUTE { opId, type, routeId, name?, mode: "BUS", stopIds 2..MAX_STOPS_PER_ROUTE, headwayMinutes 1..120 int }`; `REMOVE_TRANSIT_ROUTE { opId, type, routeId }` |
| `PatchSet` (doc) | `schemaVersion`, `baseNetworkRevisionId`, `operations` 0..200 (RF-01, RF-02, RF-03) |
| `Scenario` (doc) | `schemaVersion`, `scenarioId`, `projectId`, `areaId`, `name`, `headVersionId`, `createdAt` |
| `CreatedBy` (union on `kind`) | `{ kind: "USER", userId }` or `{ kind: "AI_APPROVED", userId, proposalId, candidateId }`, with `userId` a UUID (4.3) |
| `ScenarioVersion` (doc) | `schemaVersion`, `versionId`, `scenarioId`, `projectId`, `parentVersionId \| null`, `networkRevisionId`, `demandRevisionId`, `interventionsS3Key`, `interventionsChecksum`, `operationCount` 0..200, `createdBy`, `createdAt`, `status: "READY"` (DC-6), `demandSwitch?` (RF-04, RF-24) |
| `CreateScenarioVersionRequest` | `parentVersionId`, `expectedHeadVersionId`, `demandRevisionId`, `patchSet` (PatchSet), the request body of `geospatial-persistence` Requirement 4 criterion 1 |

`expectedEdgeRevision` uses the Sha256 form (7.4). Operation `name` is bounded by `MAX_NAME_LENGTH`.

### Run, results, events, trajectories

| Contract | Fields |
|---|---|
| `Run` (doc) | `schemaVersion`, `runId`, `projectId`, `scenarioId`, `scenarioVersionId`, `networkRevisionId`, `demandRevisionId`, `seed` 0..`MAX_SEED`, `durationSeconds` 60..7,200, `status` (RunStatus), `idempotencyKey`, `correlationId`, `createdBy` (UUID, DC-7), `createdAt`, `updatedAt`, `executionArn?`, `ecsTaskArn?`, `resultManifestS3Key?`, `runFingerprint?`, `failure? { category: FailureCategory, code: ErrorCode, message }` (RF-07) |
| `CreateRunRequest` | `projectId`, `scenarioId`, `scenarioVersionId`, `seed?`, `durationSeconds?` (1.8, `simulation-lifecycle` Requirement 1 criterion 1) |
| `ResultManifest` (doc) | `schemaVersion`, `runId`, `status: SUCCEEDED \| FAILED \| CANCELLED`, `sumoVersion` (`^[0-9]+\.[0-9]+\.[0-9]+`, so a placeholder fails, 10.9), `scenarioVersionId`, `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds`, `runFingerprint`, `correlationId`, `labels` (DataLabel[], unique), `metricsKey?`, `trajectoryKeys` 0..`MAX_TRAJECTORY_KEYS`, `artifactChecksums: [{ s3Key, checksum }]` ≤ `MAX_TRAJECTORY_KEYS + MAX_ARTIFACTS` (RF-08) |
| `RunMetrics` (doc) | `schemaVersion`, `runId`, plus the five D-02 metrics as finite numbers in 0..`MAX_METRIC_VALUE`. `METRIC_UNITS` = `{ meanTravelTimeSeconds: seconds, meanWaitingTimeSeconds: seconds, totalDelaySeconds: seconds, throughputVehicles: vehicles, meanStopCount: stops }` (10.11) |
| `RunEvent` (union on `type`) | common fields: `schemaVersion`, `eventId` (`ev-`), `runId`, `sequence` 0..`MAX_EVENT_SEQUENCE`, `type`, `occurredAt`, `correlationId`. Members: `run.progress { status, progressPercent 0..100, simTimeSeconds? }`; `run.stage { fromStatus, toStatus }` (RF-09); `run.warning { code ≤ MAX_CODE_LENGTH, message }`; `run.completed { status, resultManifestS3Key?, failureCategory? }`; `run.telemetry { sample: TelemetrySample }` |
| `TelemetrySample` | `simTimeSeconds` 0..`MAX_SIM_TIME_SECONDS`, `vehicles: [{ vehicleId, position, speedMps 0..MAX_SPEED_MPS, headingDeg 0 ≤ h < 360 }]≤MAX_TELEMETRY_VEHICLES` |
| `TrajectoryChunk` (doc) | `schemaVersion`, `runId`, `chunkIndex` 1..9,999, `startSimTimeSeconds`, `endSimTimeSeconds`, `sampleIntervalSeconds` (0, `MAX_SAMPLE_INTERVAL_SECONDS`], `vehicles: [{ vehicleId, vehicleType ^[a-z][a-z0-9_]{0,31}$, frames: [t, lon, lat, speedMps, headingDeg][] }]≤MAX_VEHICLES_PER_TRAJECTORY_CHUNK` (RF-10) |

`headingDeg < 360` is an exclusive maximum, which JSON Schema expresses as `exclusiveMaximum` and Zod as `.lt(360)`. `FAILURE_CATEGORIES` holds the seven values of 10.5. Trajectory fixture files are named `chunk-*.json`, because `.gitignore` blocks `**/trajectories-*.json` everywhere, fixtures included.

### Comparison and AI

| Contract | Fields |
|---|---|
| `ComparisonResult` (doc) | `schemaVersion`, `comparisonId` (`cmp-`), `projectId`, `comparisonKind` (`COMPARISON_KINDS`), `baselineRunId`, `comparisonRunIds` 1..4, `comparable`, `mismatches: [{ runId, field: ComparabilityField, baselineValue, candidateValue }]≤MAX_MISMATCHES`, `deltas: [DeltaEntry]≤MAX_DELTAS`, `disclosures: ComparisonDisclosure[]≤MAX_DISCLOSURES`, `limitations: ComparisonLimitation[]≤MAX_COMPARISON_LIMITATIONS`, `provenance: ComparisonProvenanceEntry[]` 2..`MAX_COMPARISON_PARTICIPANTS`, `demandTotals?: DemandTotalsEntry[]` 1..`MAX_COMPARISON_PARTICIPANTS`, `labels`, `correlationId`, `createdAt` (RF-05, RF-06, RF-29 to RF-32) |
| `DeltaEntry` | `candidateRunId`, `metric` (D-02), `unit`, `baseline`, `candidate`, `delta`, `deltaPercent \| null`, `betterDirection: LOWER \| HIGHER`, `outcome: IMPROVED \| REGRESSED \| UNCHANGED` (13.1). The value fields stay `baseline` and `candidate` (SC-1). |
| `COMPARISON_KINDS` | `['STREET_CHANGE', 'DEMAND']` (5.8) |
| `BETTER_DIRECTION` | `{ meanTravelTimeSeconds: LOWER, meanWaitingTimeSeconds: LOWER, totalDelaySeconds: LOWER, throughputVehicles: HIGHER, meanStopCount: LOWER }`, in D-02 order (13.7). `DELTA_OUTCOMES` = `['IMPROVED', 'REGRESSED', 'UNCHANGED']`. |
| `ComparisonDisclosure` (union on `code`, `DISCLOSURE_CODES`) | `SAME_SCENARIO_VERSION { code, runId }`; `UNROUTABLE_TRIPS_DIFFER { code, runId, baseline: RoutabilityCounts, candidate: RoutabilityCounts }`, where `RoutabilityCounts` is `{ requestedTrips, routedTrips, unroutableTrips }`, each an integer 0..`MAX_TRIP_COUNT` (5.9). The counts are reported as given. The contract does not require `requestedTrips = routedTrips + unroutableTrips` here, because 5.9 does not; the demand manifest already enforces that sum at the source (RF-25). |
| `ComparisonLimitation` | `{ code: "SINGLE_SEED", seed: 0..MAX_SEED }` (5.11) |
| `ComparisonProvenanceEntry` | `runId`, `role: BASELINE \| CANDIDATE`, `scenarioId`, `scenarioVersionId`, `resultManifestS3Key`, `metricsKey`, `metricsChecksum` (Sha256), `runFingerprint` (Sha256), `networkRevisionId`, `demandRevisionId`, `seed` 0..`MAX_SEED`, `durationSeconds` 60..7,200, `sumoVersion` (the `ResultManifest` pattern) (5.12). Keys are bounded by `MAX_S3_KEY_LENGTH`. |
| `DemandTotalsEntry` | `runId`, `demandRevisionId`, `zoneSetRevisionId` (`zones-`), `manifestS3Key`, `manifestChecksum` (Sha256), `odTotalsByVehicleClass` (`PerClassCounts`, integer values, every `VehicleClass` key and no other) (5.14) |
| `COMPARABILITY_FIELDS` | `['networkRevisionId', 'demandRevisionId', 'seed', 'durationSeconds', 'sumoVersion']`. Mismatch values are typed as `string \| integer`, each bounded by the field's own schema. |
| `PlanningProposal` (doc) | `schemaVersion`, `proposalId` (`prop-`), `projectId`, `sourceScenarioVersionId`, `baseNetworkRevisionId`, `goal` (`PLANNING_GOALS`, the 5 values of 14.2), `candidates: [{ candidateId, operations (Operation[] 0..200), rationale ≤ MAX_RATIONALE_LENGTH, assumptions: string[]≤MAX_ASSUMPTIONS, validated: boolean }]` 1..5, `requiresUserApproval: true`, `correlationId`, `createdAt` (RF-14) |
| `CreatePlanningRequest` (request, 14.7–14.9) | `scenarioId` (`scn-`), `areaId` (`area-`), `sourceScenarioVersionId` (VersionId), `goal` (`PLANNING_GOALS`), `locale` (`PLANNING_LOCALES` = `['es-MX', 'en-US']`, required, no default), `note?` ≤ `MAX_PLANNING_NOTE_LENGTH`. `scenarioId` is required because `v000001` names a version only inside one scenario (D-05). `projectId` comes from the path and `createdBy`, `role`, `status` and `requestId` from the server, so the strict object rejects them as undeclared properties (14.9). |
| `EvaluationReport` (doc) | `schemaVersion`, `reportId` (`rep-`), `projectId`, `comparisonId`, `comparisonKind` (`COMPARISON_KINDS`), `baselineRunId`, `comparisonRunIds`, `comparable`, `findings: [{ metric, candidateRunId, baseline, candidate, delta, unit, evidenceRunIds (unique, 2..MAX_COMPARISON_PARTICIPANTS) }]≤MAX_FINDINGS`, `numericDeltasSource: "computed-tool"` (literal), `narrative` ≤ `MAX_NARRATIVE_LENGTH`, `limitations` 1..`MAX_LIMITATIONS`, `correlationId`, `createdAt` (RF-06 on findings, RF-13) |
| `EvaluationReportSummary` (view, 27.2, 27.3) | exactly `requestId` (`req-`), `reportId` (`rep-`), `goal` (`PLANNING_GOALS`) `\| null` (required key; `null` for a request sent without a goal), `locale` (`PLANNING_LOCALES`), `createdAt` (UtcTimestamp). `createdBy`, `resultS3Key`, `status`, `narrative`, `findings` and any other key fail as undeclared properties. |
| `EvaluationReportList` (view, 27.4 to 27.6) | exactly `items: EvaluationReportSummary[]` 0..`MAX_EVALUATION_REPORTS_PAGE` (RF-35). No `nextCursor`: the route returns at most 50 items with no pagination, and adding an optional cursor later is a MINOR bump (A-26). The contract does not check item order; the route returns newest first. |

`numericDeltasSource` is kept as the required literal `computed-tool` next to `comparisonId` (15.7, A-07 as amended, EA-8). The literal states where the numbers come from, and `checkReportAgainstComparison` proves it against the referenced `ComparisonResult`.

### Zones and demand (Requirement 24)

| Contract | Fields |
|---|---|
| `ZoneProperties` | `zoneId` (SumoId), `name` 1..`MAX_NAME_LENGTH`, `kind: INTERNAL \| SURROUNDING`, `gatewayEdgeIds`, `sourceEdgeIds`, `sinkEdgeIds`, each SumoId[] 0..`MAX_EDGES_PER_ZONE` (RF-16) |
| `Zone` | `{ type: "Feature", geometry: Polygon, properties: ZoneProperties }` |
| `ZoneInput` | `Zone` whose `properties` have no `sourceEdgeIds` and `sinkEdgeIds` (24.6). Defined with `ZonePropertiesSchema.omit(...)` and kept strict. |
| `CreateZoneSetRequest` | `zones { type: "FeatureCollection", features: ZoneInput[] ≤ MAX_ZONES }`, `parentZoneSetRevisionId: zones-… \| null` |
| `ZoneSet` (doc, `zones.geojson`) | `{ type: "FeatureCollection", schemaVersion, zoneSetRevisionId, networkRevisionId, features: Zone[] ≤ MAX_ZONES }`. Foreign members on a FeatureCollection are valid GeoJSON (RFC 7946 §6.1) (RF-16, RF-17) |
| `ZoneSetManifest` (doc) | `schemaVersion`, `zoneSetRevisionId`, `parentZoneSetRevisionId \| null`, `networkRevisionId`, `areaId`, `zoneCount`, `gatewayToleranceMeters` (0, 100], `artifacts` (roles `zonesGeojson`, `zonesTaz`), `createdBy` (UUID), `createdAt` (RF-18) |
| `TrafficInput` | `edgeId`, `zoneId`, `direction: SOURCE \| SINK \| BOTH` |
| `OdCell` | `originZoneId`, `destinationZoneId`, `vehicleClass` (VehicleClass), `vehiclesPerHour` int 0..10,000 |
| `OdMatrix` | `OdCell[]` 0..`MAX_OD_CELLS` (RF-19) |
| `TimeProfile` | `timeWindow { startSeconds 0..MAX_SIM_TIME_SECONDS, endSeconds 1..MAX_SIM_TIME_SECONDS }`, `sliceSeconds` 1..`MAX_SIM_TIME_SECONDS`, `sliceShares: number[0..1]` 1..96 (RF-21) |
| `CreateDemandBuildRequest` | `zoneSetRevisionId`, `trafficInputs` ≤ 200, `odMatrix`, `timeProfile?`, `seed` 0..`MAX_SEED` (RF-19, RF-20) |
| `DemandRequest` (doc, `inputs.json`) | `schemaVersion` (DC-9), the `CreateDemandBuildRequest` fields, `projectId`, `networkRevisionId`, `correlationId?` |
| `DemandBuild` (doc) | `schemaVersion`, `demandBuildId` (`dbuild-`), `projectId`, `zoneSetRevisionId`, `networkRevisionId`, `inputsS3Key`, `status: PENDING \| BUILDING \| READY \| FAILED`, `synthetic: true`, `dataLabel: "SYNTHETIC_DEMAND"`, `createdBy`, `correlationId`, `createdAt`, `demandRevisionId?`, `failure? { code, message, retryable, details? { totalTrips?, byVehicleClass?, tool?: "od2trips" \| "duarouter" } }` (RF-15, RF-22, DC-10) |
| `DemandSwitch` | `fromDemandRevisionId`, `toDemandRevisionId`, `selectedBy` (UUID), `selectedAt` (RF-23) |
| `DemandSwitchRequest` | `expectedHeadVersionId`, `demandRevisionId` |
| `PerClassCounts` | strict object with all eight `VehicleClass` keys required, used by `odTotalsByVehicleClass` (int values) and `routability.byVehicleClass` (`{ requestedTrips, routedTrips, unroutableTrips }`) |
| `DemandRevisionManifest` (doc) | `schemaVersion`, `demandRevisionId`, `networkRevisionId`, `zoneSetRevisionId`, `generator { name, version }`, `seed`, `timeWindow`, `tripCount`, `artifacts` (roles `odInputs`, `vtypes`, `trips`, `routes`), `synthetic: true`, `dataLabel: "SYNTHETIC_DEMAND"`, `assumptions { method: "ZONES_OD2TRIPS_DUAROUTER", zoneSetRevisionId, odTotalsByVehicleClass, vTypeDefaultsVersion, timeProfile, sumoVersion }`, `routability { requestedTrips, routedTrips, unroutableTrips, byVehicleClass, unroutableTripIds ≤ 1,000 }`, `provenance { correlationId, inputFingerprint }`, `createdAt` (RF-25) |

**A-24 (open `vehicleType`).** `TrajectoryChunk` accepts any `vehicleType` matching the pattern. `RENDERED_VEHICLE_TYPES` is a constant, not a schema enum. No accepted document has `vehicleClass` `bus`, because `bus` is not in `VEHICLE_CLASSES` (24.55). `bus` is valid only as a trajectory `vehicleType`.

### Fixture_Suite layout

```
packages/contracts/fixtures/
├── valid/<contract-kebab>/<schemaVersion | unversioned>/<case>.json        (17.1, 18.6)
├── valid/<contract-kebab>/<schemaVersion>/example-*.json                   rewritten CONTRACT_EXAMPLES (17.7)
├── invalid/<contract-kebab>/<case>.json + <case>.expected.json             one defect each (17.2)
├── invalid/<contract-kebab>/bound-<CONSTANT>.json + .expected.json         generated, one per bound (20.5)
├── invalid/<contract-kebab>/bound-<CONSTANT>.recipe.json + .expected.json  generated instead of the .json above when it exceeds MAX_COMMITTED_FIXTURE_BYTES (DC-23)
├── fingerprint/known-values.json                                           (21.5)
├── keys/project-deletion-keys.json                                         (26.14, 26.15, 17.9)
├── vtype-defaults.snapshot.json                                            (24.24)
├── demand-drafts/<case>/request.json, zone-set.json, expected.json         (24.49–24.52)
└── parity/
    ├── ts/<name>.jsonl.gz      written by TS: corpora + function outputs
    └── py/<name>.jsonl.gz      written by Python: Hypothesis corpora; py/constants.json
```

`<case>.expected.json` has the form `{ "code": "<ErrorCode>", "paths": ["/…"], "fieldCodes": { "/…": "<code>" } }`. `fieldCodes` is optional and may cover only some paths. Paths are compared as sets.

`demand-drafts/<case>/expected.json` has the form `{ "schema": { "accepted": true } | { "accepted": false, "code", "paths", "fieldCodes" }, "builder": null | { "code", "path" } | { "code", "paths", "fieldCodes" } }`. The third builder form is used where the builder returns field errors (24.58, 24.59). The schema layer runs in this package (24.51). The builder layer is asserted by `2d-editor` (`validateDemandDraft`) and `synthetic-demand` (Demand_Builder). Cases and expected outcomes:

| Case | Schema layer | Builder layer |
|---|---|---|
| `valid-default` (07:00–08:00, four slices 0.2/0.3/0.3/0.2, D-14) | accepted | `null` |
| `od-unknown-zone` | accepted | `OD_UNKNOWN_ZONE` at `/odMatrix/0/originZoneId` |
| `od-bus` | `VALIDATION_ERROR`, `/odMatrix/0/vehicleClass` → `OD_BUS_NOT_ALLOWED` | `OD_BUS_NOT_ALLOWED`, `/odMatrix/0/vehicleClass` → `OD_BUS_NOT_ALLOWED` (every field error is a bus cell, 24.58) |
| `od-bus-mixed` (cell 0 `bus`, cell 1 `vehiclesPerHour` −1) | `VALIDATION_ERROR`, `/odMatrix/0/vehicleClass` → `OD_BUS_NOT_ALLOWED`, `/odMatrix/1/vehiclesPerHour` → `OUT_OF_RANGE` | `VALIDATION_ERROR`, same two field errors (24.59) |
| `od-surrounding-self-pair` | accepted | `OD_SURROUNDING_SELF_PAIR` at `/odMatrix/0` |
| `zone-no-source` | accepted | `ZONE_HAS_NO_SOURCE` at `/odMatrix/0/originZoneId` |
| `zone-no-sink` | accepted | `ZONE_HAS_NO_SINK` at `/odMatrix/0/destinationZoneId` |
| `traffic-input-not-gateway` | accepted | `TRAFFIC_INPUT_NOT_GATEWAY` at `/trafficInputs/0/edgeId` |
| `od-duplicate-key` | `VALIDATION_ERROR`, `/odMatrix/1` → `DUPLICATE` | not reached |
| `vph-negative`, `vph-fractional` | `VALIDATION_ERROR`, `/odMatrix/0/vehiclesPerHour` | not reached |
| `window-not-hour-multiple` | accepted | `VALIDATION_ERROR` at `/timeProfile/timeWindow` |
| `slice-not-minute-aligned` (`startSeconds` 25230, `endSeconds` 28830, `sliceSeconds` 900) | accepted | `VALIDATION_ERROR` at `/timeProfile` (24.60) |
| `slice-count-mismatch` | accepted | `VALIDATION_ERROR` at `/timeProfile/sliceShares` |
| `slice-sum-not-one` | accepted | `VALIDATION_ERROR` at `/timeProfile/sliceShares` |

The builder-layer paths for `OD_UNKNOWN_ZONE`, `ZONE_HAS_NO_SOURCE`, `ZONE_HAS_NO_SINK` and `TRAFFIC_INPUT_NOT_GATEWAY` are fixed here, because `synthetic-demand` names a code and a `zoneId` or `edgeId` but no pointer. Both consumers adopt these fixtures. The `od-bus` and `od-bus-mixed` builder layers follow `synthetic-demand` Requirement 11 criteria 15 and 16 (X-01): the top-level code is `OD_BUS_NOT_ALLOWED` only when every field error is a bus cell, and every field error is kept.

**Project deletion and report list fixtures (17.9).** Each invalid case has one defect and an `.expected.json` tagged with its criterion and RF ID.

| Contract or function | Valid | Invalid (path, field code) |
|---|---|---|
| `ProjectDeletionRecord` | `deleting.json`, `deleted.json` (with `finishedAt` at millisecond precision, so the RF-34 floor matters), `failed.json` with `PROJECT_DELETION_FAILED` | `deleting-with-finished-at` (`/finishedAt`, 26.7); `deleted-without-finished-at` (`/finishedAt`, `REQUIRED`); `deleted-without-object-count`, `deleted-without-item-count`, `deleted-without-expires-at` (that field, `REQUIRED`, 26.8); `failed-with-expires-at` (`/expiresAt`, 26.8); `failed-without-failure`, `deleted-with-failure` (`/failure`, 26.9); `finished-before-started` (`/finishedAt`, 26.10); `expires-at-plus-one`, `expires-at-minus-one`, `expires-at-millis-rounded-up` (`/expiresAt`, 26.11); `expires-at-iso-string` (`/expiresAt`, `INVALID_TYPE`, 26.6); `failure-retryable-mismatch` (`/failure/retryable`, 26.5); `failure-extra-field` (`/failure/message`, `UNDECLARED_PROPERTY`, 26.5); `status-unknown` (`/status`, 26.3) |
| `Project` | `deleting-true.json`, `deleting-false.json`, and the existing fixture without `deleting` (26.12) | `deleting-string` (`/deleting`, `INVALID_TYPE`) |
| `CreateProjectRequest` | existing | `with-deleting` (`/deleting`, `UNDECLARED_PROPERTY`, 26.13) |
| `ErrorEnvelope` | `project-has-active-runs.json` (409 code, `retryable: false`), `project-deletion-failed.json` (`retryable: true`) | the same two codes with the opposite `retryable` (`/retryable`, 6.10) |
| `EvaluationReportSummary` | `with-goal.json`, `goal-null.json` | one fixture each for `createdBy`, `resultS3Key`, `status`, `narrative` and `findings` (that key, `UNDECLARED_PROPERTY`, 27.3); `goal-missing` (`/goal`, `REQUIRED`); `request-id-bad-prefix` (`/requestId`, 27.2) |
| `EvaluationReportList` | `empty.json`, `three-items.json`, `max-items.json` (50) | generated `bound-MAX_EVALUATION_REPORTS_PAGE` (`/items`, 27.5); `duplicate-request-id` (`/items/1/requestId`, `DUPLICATE`, 27.6) |
| `projectDeletionRecordKey`, `projectItemsPartitionValue` | `fixtures/keys/project-deletion-keys.json`: at least 3 `projectId` values, including one that is a prefix of another, with their expected outputs (26.14, 26.15) | the 22.4 bad-argument cases, run by Property 26 |

The two constants of 20.8 are covered by `deleted.json` and the `expires-at-*` cases (retention) and by `max-items.json` and the bound fixture (page size).

**String_Length fixtures (20.11, DC-21).** Both are hand-written on `ErrorEnvelope.message`, bounded by `MAX_MESSAGE_LENGTH` (500), and tagged `criteria: ["20.9", "20.11"]`.

| Fixture | Content of `message` | String_Length (code points) | UTF-16 code units | Expected |
|---|---|---|---|---|
| `valid/error-envelope/unversioned/message-non-bmp-at-limit.json` | 499 ASCII characters followed by U+1F6A6 (🚦, a surrogate pair) | 500 | 501 | accepted in both languages |
| `invalid/error-envelope/message-non-bmp-over-limit.json` | 500 ASCII characters followed by U+1F6A6 | 501 | 502 | `VALIDATION_ERROR`, `/message` → `TOO_LONG` |

**Well_Formed_String fixtures (1.3, 20.12, DC-24).** Hand-written on `ErrorEnvelope`. Each JSON text holds the escape `\ud83d` (the high half of the 🚦 pair) with no low surrogate after it, so both `JSON.parse` and Python `json.loads` produce a string with an unpaired surrogate. The files are ASCII, so editors cannot normalize them. Each fixture has exactly one defect, because the two languages report different issue sets when a non-well-formed key shares its object with other defects (DC-24, "Object keys").

| Fixture | Content | Criteria | Expected |
|---|---|---|---|
| `invalid/error-envelope/message-lone-surrogate.json` | `message` is `"Run failed \ud83d"` (ASCII text followed by a lone high surrogate, well under `MAX_MESSAGE_LENGTH`); every other field valid | `["20.12"]` | `VALIDATION_ERROR`, `/message` → `INVALID_TYPE`, and no other path |
| `invalid/error-envelope/undeclared-key-lone-surrogate.json` | a valid envelope plus one root key `"k\ud83d"` with value `1` | `["1.3", "20.12"]` | `VALIDATION_ERROR`, `/k\ud83d` → `UNDECLARED_PROPERTY`, and no other path. The `.expected.json` writes the path with the same `\ud83d` escape. It compares against `ContractIssues` paths, which keep the surrogate; only `toErrorEnvelope` / `to_error_envelope` replace it with U+FFFD |

The valid case is the one a UTF-16 count would get wrong: its UTF-16 length is one over the bound, so it fails if either language ever measures `String.prototype.length` or UTF-16 bytes. The non-BMP character is written as the `\ud83d\udea6` escape pair in the JSON file, so the file is ASCII and editors cannot normalize it.

**Bound fixture recipes (DC-23).** `generateBoundFixtures` builds every bound fixture in memory as before. If the file it would write is larger than `MAX_COMMITTED_FIXTURE_BYTES` (262,144 bytes), it writes `bound-<CONSTANT>.recipe.json` in place of `bound-<CONSTANT>.json`, and the same `.expected.json` as for a committed document. A recipe has this form:

```json
{
  "recipeVersion": 1,
  "contract": "TrajectoryChunk",
  "seed": { "…": "the seed document, inline" },
  "pointer": "/vehicles/0/frames",
  "bound": { "constant": "MAX_FRAMES_PER_TRAJECTORY_CHUNK", "keyword": "maxItems", "value": 200000 },
  "growth": { "rule": "append-frames", "params": { "stepSeconds": 0.001 } },
  "targetSize": 200001,
  "sha256": "<hex SHA-256 of canonicalJson(materialized document)>"
}
```

- **`seed`** is the seed document from `bound-fixture-seeds.ts`, inlined so the Python runner needs no TS source. Seeds are minimal, so a recipe stays a few KB.
- **`pointer`** is the JSON Pointer of the field that grows. **`targetSize`** is the item count or String_Length to grow it to, which is the bound plus one (`maxItems`, `maxLength`). Numeric bounds (`maximum`) never need a recipe, because their documents are small.
- **`growth.rule`** names one entry of a fixed registry, implemented once in `src/tools/growth-rules.ts` and once in `simtj_contracts/fixtures.py`. Each rule must produce a document that is valid except for the bound, because the generator still runs its single-defect check (the only field error is the bound) on the materialized document. The registry starts with:

  | Rule | Grows | Keeps valid |
  |---|---|---|
  | `pad-ascii` | a string, with `x` | nothing else to keep |
  | `repeat-last-item` | an array, by copying its last item | for arrays without uniqueness or ordering rules |
  | `distinct-ids` | an array, by copying its last item and giving the copy at `params.idPointer` the ID `<prefix><n>`, with `n` the zero-padded item index | RF duplicate-ID rules, for example `opId` and `requestId` |
  | `append-frames` | a vehicle's `frames`, by copying the last frame with its time (item 0) increased by `params.stepSeconds` | strictly increasing times within `[startSimTimeSeconds, endSimTimeSeconds]` (RF-10, Property 21). The generator picks `stepSeconds` so the last frame stays inside the seed's window. |

  A new rule is added to both registries in the same PR. An unknown rule name is a generation error in TS and a test failure in Python.
- **`sha256`** is computed over `canonicalJson` (JCS) of the materialized document, the same canonicalization both languages already share.

Both fixture runners treat a recipe as one invalid fixture. They materialize the document from `seed`, `pointer`, `growth` and `targetSize`, check that the SHA-256 of its canonical JSON equals `sha256`, and then run the normal invalid fixture assertions against `.expected.json`. Materialization is pure and deterministic: no random source, clock or file other than the recipe. The runners never write the materialized document to disk. `ts/invalid-paths.jsonl.gz` (Property 5) records the recipe's fixture name with its code and paths, as for any other invalid fixture, and the 20.5 coverage test counts a recipe as the bound fixture of its constant.

### Parity artifacts

| File | Writer | Content | Reader asserts |
|---|---|---|---|
| `ts/reference-checker.jsonl.gz` | TS, `fc.sample` with a fixed seed, 200 cases plus all fixture cases | `{ patchSet, index, errors }` | Python `check_patch_set_references` equals `errors` (3.6) |
| `ts/fingerprint.jsonl.gz` | TS, 200 cases | `{ inputs, fingerprint }` | Python equals (21.3) |
| `ts/keys.jsonl.gz` | TS, 200 cases spread across every builder, including `projectDeletionRecordKey` and `projectItemsPartitionValue` | `{ fn, args, key }`, where `key` is a string or the `{ PK, SK }` object | Python equals (22.5, 24.44, 26.16) |
| `ts/authorize.jsonl.gz` | TS, exhaustive 440 | `{ input, result }` | Python equals (23.20) |
| `ts/resolve-role.jsonl.gz` | TS, exhaustive 32 | `{ groups, result }` | Python equals (23.21) |
| `ts/operation-merge.jsonl.gz` | TS, `fc.sample` with a fixed seed, at least 200 cases. The generator draws candidate targets partly from the source targets, so about half the cases replace at least one source operation. | `{ source, candidate, sourceKeys, candidateKeys, merged }` | Python `operation_target_key` equals each key and `merge_candidate_operations` equals `merged` after `to_wire` (25.8) |
| `ts/corpus-<Contract>.jsonl.gz` | TS, `fc.sample(validArb, { seed, numRuns: 200 })` | valid documents | Python accepts, `canonical(to_wire(parse))` = `canonical(input)` (17.6, 24.53) |
| `ts/invalid-paths.jsonl.gz` | TS, every invalid fixture | `{ fixture, code, paths }` | Python equals (6.6) |
| `py/corpus-<Contract>.jsonl.gz` | Python, Hypothesis `derandomize=True`, `database=None`, 200 examples per D-14 contract | valid documents | TS accepts and round-trips (24.53) |
| `py/constants.json` | Python `dump_constants` | every exported constant | TS equals (20.4, 23.7, 24.48) |
| `ts/project-deletion-candidates.jsonl.gz` | TS, the Property 49 generator via `fc.sample` with a fixed seed, 200 cases | `{ candidate, accepted, code, paths }` | Python `parse_contract('ProjectDeletionRecord', …)` returns the same `accepted`, `code` and path set (26.19) |
| `py/project-deletion-candidates.jsonl.gz` | Python, the Property 50 strategy with `derandomize=True`, `database=None`, 200 examples | `{ candidate, accepted, code, paths }` | TS `parseContract` returns the same `accepted`, `code` and path set (26.19) |

Corpus generators bound arrays to at most 3 items and strings to at most 32 characters. Every property name they draw, and every key the corpus-derived invalid cases inject, is a Well_Formed_String; a non-well-formed key together with another defect in the same object would hit the accepted residual difference of DC-24, so such keys appear only in single-defect fixtures. Maximum-size documents are covered by the bound fixtures and the size tests instead. A rough estimate puts the total compressed size under 5 MB. That is a hypothesis to measure at implementation (R-08). Generators live in `src/testing/` and `tools/gen_parity.py`, not in test files, so repo-scaffold's WS-PBT check, which forbids per-test budgets, is not affected.

### Documentation updates (Requirement 19)

**`docs/DATA_MODEL.md`.**

- Rename `ownerId` to `createdBy`. Replace `OWNER#sub` with GSI1 `PROJECTS` / `PROJECT#<createdAt>#<projectId>`, and add the membership item `PROJECT#<projectId>` / `MEMBER#<userSub>` with `MemberIndex`. These match `infrastructure-security` Requirement 9.
- Change the scenario version sort key to `VERSION#v000001`.
- Rename `SimulationRun.versionId` to `scenarioVersionId`, and use `v000001`-form IDs everywhere.
- Add the study area status values (DC-5).
- Add the S3 keys for: demand revision manifest and artifacts, demand build inputs, zone set revision objects, comparison result, and the four network revision extras (DC-11).
- Change the placeholder to `{scenarioVersionId}` (DC-13).
- Add the ID prefixes `op-`, `prop-`, `rep-`, `cmp-`, `ev-`, `req-`, `zones-` and `dbuild-`.
- Use `baseNetworkRevisionId` and `schemaVersion` `1.0.0` in the patch set example.
- Replace the fingerprint sentence with the 8 fields of 21.1 and JCS.
- Add the project deletion record item `PROJECTDELETION#<projectId>` / `META` with its fields and the numeric `expiresAt` TTL attribute, the optional `deleting` attribute on the project item, and the Project_Items_Partition_Value `PROJECTITEMS#<projectId>` carried by every project-owned item. The GSI name and its attribute name are taken from `infrastructure-security` and are not set by this package (26.14, 26.15, A-26).

**`docs/CONTRACT_EXAMPLES.md`.** Every example is rewritten to validate against its contract and committed as `valid/<contract>/1.0.0/example-*.json`. A test checks that each JSON block in the doc equals its fixture byte for byte after canonicalization.

- `schemaVersion` becomes `1.0.0` (A-06).
- `ownerId` becomes `createdBy`.
- `networkRevisionId` on the patch set becomes `baseNetworkRevisionId`.
- `v002` becomes `v000002`.
- `VALIDATED` becomes `READY`.
- The `stage` field is removed (A-05).
- `RECORD_ACTUAL_VERSION` and `ACTUAL_HASH` become well-formed sample values, marked "example" in prose.
- `numericDeltasSource: "computed-tool"` stays, and the required `comparisonId` and `comparisonKind` are added next to it (A-07 as amended, 15.7).
- The comparison example gains `comparisonKind`, `disclosures`, `limitations`, `provenance` and per-delta `betterDirection` and `outcome` (5.2, 13.1).
- Missing required fields are added.

**`.kiro/steering/glossary.md`.** Each item under "Known contract ambiguities" becomes "Resolved: <form>, recorded in `packages/contracts/DECISIONS.md` and `<Contract>`" (19.9). `.kiro/steering/**` is a shared file, so this PR is the only open PR touching it (A-01).

**`packages/contracts/DECISIONS.md`** records D-04, D-05, `baseNetworkRevisionId` (19.6), `VERSION#v000001` (19.7), the `run.stage` status pair (A-05) and DC-1 to DC-23, each with the losing alternative.


## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Every `FOR ALL` criterion in the requirements is covered below. Where several criteria state the same law, one property covers them. Some criteria require both fast-check and Hypothesis (20.10, 24.54, 24.56, 24.57, 25.6, 26.17, 26.18, 26.20, 26.21, 27.7), or a check in both languages (1.3, 1.4). Those get one property per language, so the `testing.md` rule "one property test per property" holds literally. Each property names the pure function or schema it targets.

Properties marked **exhaustive** run over the whole finite domain (440 or 32 cases) in one deterministic test instead of sampling 100 cases. Enumerating the full domain is stronger than sampling it. Properties marked **parity** read the other language's parity artifact (see "Parity artifacts"), so their input set is fixed by the committed corpus, not drawn per run.

### Property 1: Undeclared and missing fields are rejected at their path (TypeScript)

*For any* valid document of any contract in `CONTRACTS`, and any object node in it, adding a property not declared at that node, or deleting a required property of that node, makes `parseContract` return `ok: false` with a field error whose path is that property's JSON Pointer.

Targets `parseContract` over arbitraries from `@simtj/contracts/testing`. The injected property name is drawn as a Well_Formed_String that is not declared at the node. A non-well-formed name is never drawn here, because injection or deletion can leave a second defect in the same object, where Python reports only the bad-key issue (DC-24, "Object keys"); those keys are covered by the single-defect `undeclared-key-lone-surrogate` fixture.

**Validates: Requirements 1.3, 1.4, 6.5**

### Property 2: Undeclared and missing fields are rejected at their path (Python)

*For any* document drawn from the TS-written corpora, and any object node in it, the same injection or deletion makes `parse_contract` fail with a field error at that property's JSON Pointer. Hypothesis draws the corpus document with `sampled_from` and draws the node and key. The key strategy draws Well_Formed_Strings only, for the reason given under Property 1.

**Validates: Requirements 1.3, 1.4, 6.5**

### Property 3: Python reads every TS-written document and round-trips it (parity)

*For any* valid fixture and any document in `fixtures/parity/ts/corpus-*.jsonl.gz`, `parse_contract(name, load_json(raw))` succeeds, and `canonical_json(to_wire(model))` equals `canonical_json(input)`. Optional fields absent on input are absent on output, and every key is a Wire_Name.

Targets `parse_contract`, `to_wire` and `canonical_json`.

**Validates: Requirements 1.6, 12.6, 17.5, 17.6, 24.53**

### Property 4: TypeScript reads every Python-written document and round-trips it (parity)

*For any* valid fixture and any document in `fixtures/parity/py/corpus-*.jsonl.gz`, `parseContract(name, JSON.parse(raw))` succeeds, and `canonicalJson(value)` equals `canonicalJson(input)`.

**Validates: Requirements 12.6, 17.5, 24.53**

### Property 5: Invalid fixtures fail identically in both languages (parity)

*For any* invalid fixture, the Python adapter returns the same top-level code and the same set of `fieldErrors[].path` values that the TS adapter recorded in `ts/invalid-paths.jsonl.gz`, and both equal the fixture's `.expected.json`.

Targets `to_contract_issues` and `toContractIssues`. Every invalid fixture that holds a non-well-formed property name has no other defect in that object (see "Well_Formed_String fixtures"), so the path sets are comparable; a fixture that combined them would hit the accepted residual difference of DC-24 and is not allowed.

**Validates: Requirements 6.6, 17.3, 17.4**

### Property 6: String format primitives match their reference predicates

*For any* generated string, built from a mix of near-valid and arbitrary characters, each of `UtcTimestampSchema`, every `ID_PATTERNS` schema, `VersionIdSchema`, `SumoIdSchema` and the `vehicleType` schema accepts it exactly when an independent reference predicate written in the test does. Examples:

- timestamps: Z suffix, second or millisecond precision only
- prefixed IDs: 1 to 48 suffix characters from `[a-z0-9-]`, starting with a letter or digit
- SUMO IDs: printable ASCII without `/`, 1 to 128 characters
- `vehicleType`: matches `^[a-z][a-z0-9_]{0,31}$`, whether or not the value is in `RENDERED_VEHICLE_TYPES`

**Validates: Requirements 1.7, 12.7, 12.8, 19.1, 19.2, 19.4**

### Property 7: Positions and bounding boxes follow the coordinate rules

*For any* generated array of numbers, including NaN, ±Infinity, out-of-range values and wrong lengths, `PositionSchema` accepts it exactly when it has length 2, both values are finite, the longitude is in [-180, 180] and the latitude is in [-90, 90]. *For any* four finite numbers, `BboxWgs84Schema` accepts them exactly when `minLon < maxLon` and `minLat < maxLat`.

**Validates: Requirements 2.2, 2.4**

### Property 8: Swapped Tijuana coordinates are rejected

*For any* valid `StudyArea` whose box lies inside `SERVICE_REGION_BBOX_WGS84`, swapping longitude and latitude in every boundary position and in the bbox makes `parseContract('StudyArea', …)` fail with code `VALIDATION_ERROR`.

**Validates: Requirements 2.5**

### Property 9: The Reference_Checker reports exactly the unresolved targets

*For any* patch set and `NetworkIdIndex`, `checkPatchSetReferences` behaves as follows:

- If the revision IDs differ, it returns exactly `[NETWORK_REVISION_MISMATCH]`.
- Otherwise it returns one `UNKNOWN_REFERENCE` per target missing from the index, in operation then field order, each carrying its `opId`, `path` and `unresolvedId`.
- When the index is a superset of every referenced ID, it returns `[]`.

The generator builds the index from the patch set's targets and then removes a random subset of them.

**Validates: Requirements 3.3, 3.4, 3.5**

### Property 10: Reference_Checker parity (parity)

*For any* case in `ts/reference-checker.jsonl.gz` (at least 200 generated cases plus every fixture case), `check_patch_set_references` returns a list equal to the TS result.

**Validates: Requirements 3.6**

### Property 11: Duplicate keys are rejected at the second occurrence (TypeScript)

*For any* valid document containing a uniqueness-constrained list, and any index pair i < j in that list, copying the key of entry i into entry j makes `parseContract` fail at entry j's path and accept nothing else as the reason. The lists covered are: `opId` in a patch set or candidate, `stopIds`, `candidateId`, OD_Key in `odMatrix`, and `trafficInputs[].edgeId`. Every accepted `OdMatrix` has pairwise distinct OD_Keys.

**Validates: Requirements 4.6, 8.3, 14.5, 24.17, 24.21, 24.56**

### Property 12: Duplicate keys are rejected at the second occurrence (Python)

*For any* TS-written corpus document drawn by Hypothesis and any index pair it draws, the same duplication makes `parse_contract` fail at the same path. Every accepted `OdMatrix` has pairwise distinct OD_Keys.

**Validates: Requirements 24.56, 4.6, 8.3, 24.21**

### Property 13: Patch set acceptance does not depend on operation order

*For any* valid patch set, every permutation of its `operations` is also accepted. *For any* valid patch set and any one of its operations, appending a second operation with the same `operationTargetKey` (the same `edgeId` for either direction type, the same (`junctionId`, `phaseId`), or the same `routeId` for either transit type) makes `parseContract` fail with code `CONFLICTING_OPERATIONS`. The same holds for each `PlanningProposal` candidate.

Targets `PatchSetSchema`, RF-01 to RF-03 and `operationTargetKey`.

**Validates: Requirements 4.8, 14.6, 25.2**

### Property 14: Version and patch set consistency

*For any* `ScenarioVersion` and `PatchSet`, `checkVersionMatchesPatchSet` returns `NETWORK_REVISION_MISMATCH` exactly when `networkRevisionId` ≠ `baseNetworkRevisionId`, and `PATCH_SET_MISMATCH` exactly when `operationCount` ≠ `operations.length`, in that order, and `[]` otherwise.

**Validates: Requirements 4.9, 4.10**

### Property 15: Comparability coupling

*For any* generated `ComparisonResult` with independently drawn `comparable`, `mismatches`, `deltas` and run ID lists, `parseContract` accepts it exactly when all of these hold:

- `comparable` false ⇒ `deltas` empty and `mismatches` non-empty
- `comparable` true ⇒ `mismatches` empty
- `baselineRunId` ∉ `comparisonRunIds`
- every `candidateRunId` ∈ `comparisonRunIds`

The other fields are drawn valid.

**Validates: Requirements 5.4, 5.5, 5.6, 5.7, 13.5**

### Property 16: Delta arithmetic

*For any* finite `baseline` and `candidate` in range and any D-02 metric:

- An entry with `delta = candidate − baseline`, `deltaPercent` equal to `null` when `baseline` is 0 and `delta / baseline × 100` otherwise, and `unit = METRIC_UNITS[metric]` is accepted.
- Moving `delta` or `deltaPercent` by more than twice the tolerance is rejected at that field's path.
- Any other `unit` is rejected at `/deltas/{k}/unit`.

**Validates: Requirements 13.2, 13.3, 13.4**

### Property 17: `retryable` always equals the error code table

*For any* `ErrorCode` and boolean `b`, an otherwise valid `ErrorEnvelope`, `DemandBuild.failure` or `ProjectDeletionRecord.failure`, with that code and `retryable: b` is accepted exactly when `b === ERROR_CODE_TABLE[code].retryable`. The code generator draws from the full enum, including the codes added on 2026-10-31 and the project deletion codes of 6.9.

**Validates: Requirements 6.3, 6.8, 6.10, 24.28, 26.5**

### Property 18: Status-coupled fields

*For any* status value and any presence pattern of the status-dependent fields, a `Run`, `ResultManifest`, `run.completed` event or `DemandBuild` is accepted exactly when the coupling rule of RF-07, RF-08, RF-09 or RF-22 holds. Examples:

- a `Run` with `SUCCEEDED` has `resultManifestS3Key` and `runFingerprint`
- a `Run` with `FAILED` has `failure`
- a `DemandBuild` with `READY` has `demandRevisionId`, and only `READY` has it

**Validates: Requirements 10.3, 10.4, 10.8, 11.6, 24.26, 24.27**

### Property 19: `run.stage` carries only allowed transitions

*For any* pair of `RunStatus` values, a `run.stage` event with that `fromStatus` and `toStatus` is accepted exactly when `isAllowedTransition(from, to)` is true. That function returns true exactly for the pairs in `RUN_TRANSITIONS`.

**Validates: Requirements 11.4**

### Property 20: `isNewerEvent` orders by sequence only

*For any* `lastSequence` (a non-negative safe integer or null) and any valid `RunEvent`, `isNewerEvent(lastSequence, event)` is true exactly when `lastSequence` is null or `event.sequence > lastSequence`.

**Validates: Requirements 11.9**

### Property 21: Trajectory time defects are rejected

*For any* valid `TrajectoryChunk`, one injected time defect makes `parseContract` fail at the defect's path. The defects are:

- setting `startSimTimeSeconds ≥ endSimTimeSeconds`
- moving one frame's time outside [start, end]
- making one vehicle's frame times not strictly increasing, by swapping two frames or duplicating one time

**Validates: Requirements 12.3, 12.4**

### Property 22: Report check finds the first difference

*For any* valid comparable `ComparisonResult` and the `EvaluationReport` built by copying its `comparisonId`, `comparisonKind` and deltas into findings, `checkReportAgainstComparison` returns null. Changing `comparisonId`, `comparisonKind`, `comparable`, or one value (`baseline`, `candidate`, `delta`, `unit`) of finding k, where no earlier check fails, returns the path of that field, in the DC-14 order. A changed `comparisonKind` returns `/comparisonKind`.

**Validates: Requirements 15.5, 15.8**

### Property 23: Schema version compatibility

*For any* reader version (M, m, p) and document version (M′, m′, p′), `isReadable` is true exactly when M′ = M and m′ ≤ m. *For any* document contract, an otherwise valid document with a well-formed version that is not readable is rejected with code `UNSUPPORTED_SCHEMA_VERSION`, and its only field error is at `/schemaVersion`.

**Validates: Requirements 18.3, 18.4**

### Property 24: Fingerprint parity (parity)

*For any* case in `ts/fingerprint.jsonl.gz` (at least 200), Python `compute_run_fingerprint(inputs)` equals the TS value, and both match `^sha256:[0-9a-f]{64}$`.

**Validates: Requirements 21.3**

### Property 25: Fingerprint changes when any input changes

*For any* valid `RunFingerprintInputs` and any one of its 8 fields, replacing that field with a different valid value gives a different `computeRunFingerprint` result.

**Validates: Requirements 21.4**

### Property 26: Key_Builder rejects bad arguments and names them

*For any* Key_Builder function, any one of its arguments, and any replacement value that contains `/`, `..`, whitespace or a control character, or fails the argument's ID pattern, the call throws `KeyBuilderError` whose `argument` is that parameter's name. This includes `projectDeletionRecordKey` and `projectItemsPartitionValue`.

**Validates: Requirements 22.4, 26.16**

### Property 27: Key_Builder parity (parity)

*For any* case in `ts/keys.jsonl.gz` (at least 200, covering every builder including the zone set, demand build, demand artifact and Requirement 26 DynamoDB key builders), the Python function of the same name returns the identical key.

**Validates: Requirements 22.5, 24.44, 26.16**

### Property 28: `parseKey` inverts every builder

*For any* S3 Key_Builder function and any valid arguments, `parseKey(build(args))` returns `{ kind: <that builder>, args }`. The DynamoDB key functions of Requirement 26 are outside `parseKey` (DC-19).

**Validates: Requirements 22.6, 24.44**

### Property 29: `authorize` follows the decision rules (exhaustive)

*For all* 440 combinations of `role` (four Roles and null), Permission, `isProjectMember` and `isRunCreator`, `authorize` returns the result of the reference rules written independently in the test from `docs/ACCESS_CONTROL.md`:

- null role → `ROLE_DENIED`
- admin ignores membership
- non-member → `NOT_A_MEMBER`
- `DENY` → `ROLE_DENIED`
- runner `run.cancel` without being the creator → `NOT_RUN_CREATOR`

**Validates: Requirements 23.11, 23.12, 23.13, 23.14, 23.15**

### Property 30: `resolveRole` returns the highest recognized role (exhaustive)

*For all* subsets of the four Role values, each with and without one unrecognized group name and in generated orders, `resolveRole` returns the member with the highest `ROLE_RANK`, or null when the subset is empty.

**Validates: Requirements 23.17, 23.18**

### Property 31: Authorization parity (exhaustive, parity)

*For all* 440 `authorize` inputs and all 32 `resolveRole` inputs recorded by TS, the Python `authorize` and `resolve_role` return identical results.

**Validates: Requirements 23.20, 23.21**

### Property 32: Higher roles are never denied what lower roles are allowed (exhaustive)

*For all* Role pairs (hi, lo) with `ROLE_RANK[hi] > ROLE_RANK[lo]`, and all Permission, `isProjectMember` and `isRunCreator` values, `authorize({ role: lo, … }).allowed` implies `authorize({ role: hi, … }).allowed`.

**Validates: Requirements 23.22**

### Property 33: The 3D Player gets no write beyond the allowlist (exhaustive)

*For all* Permissions p with `PERMISSION_KIND[p] = WRITE`, and all `isProjectMember` and `isRunCreator` values, `authorize({ role: 'simtj-player', permission: p, … }).allowed` is false unless `p` is in `PLAYER_WRITE_EXCEPTIONS`, exactly `['helper.use']` (amended 2026-11-28, DC-54: every role may use Spín, and its only write is clearing the caller's own Helper memory). Complement: every permission the Player is ever allowed is READ or in `PLAYER_WRITE_EXCEPTIONS`.

**Validates: Requirements 23.23**

### Property 34: Zone kind rules

*For any* generated `Zone` or `ZoneInput` with random `kind` and random edge lists, `parseContract` accepts it exactly when RF-16 holds:

- INTERNAL has empty `gatewayEdgeIds`
- SURROUNDING has `sourceEdgeIds` ⊆ `gatewayEdgeIds` and `sinkEdgeIds` ⊆ `gatewayEdgeIds`
- every list is unique

A violation is reported at `/properties/gatewayEdgeIds`, or at the offending source or sink entry.

**Validates: Requirements 24.7, 24.8**

### Property 35: `bus` is never an accepted vehicle class (TypeScript)

*For any* generated `CreateDemandBuildRequest`, `DemandRequest` or `OdMatrix`, and any non-empty set of cell indices, setting `vehicleClass` to `bus` at those indices makes `parseContract` fail with top-level `VALIDATION_ERROR` and a field error `OD_BUS_NOT_ALLOWED` at `…/odMatrix/{i}/vehicleClass` for each chosen i. *For any* accepted document, no `vehicleClass` equals `bus`, and `VTYPE_DEFAULTS` has no `bus` key.

**Validates: Requirements 24.54, 24.55**

### Property 36: `bus` is never an accepted vehicle class (Python)

The same statement as Property 35, for `parse_contract`, with Hypothesis drawing the base document from the TS corpora and drawing the indices.

**Validates: Requirements 24.54, 24.55**

### Property 37: Routability counts cannot drop a trip (TypeScript)

*For any* valid `DemandRevisionManifest` and any one injected change to a routability count (`requestedTrips`, `routedTrips` or `unroutableTrips`, in the totals or in one per-class entry, by ±1 or more) or to `tripCount`, `parseContract` rejects the manifest.

**Validates: Requirements 24.57**

### Property 38: Routability counts cannot drop a trip (Python)

The same statement as Property 37, for `parse_contract`, with Hypothesis drawing the manifest from the TS corpus and drawing the field and the offset.

**Validates: Requirements 24.57**

### Property 39: Better direction and outcome follow the metric and the delta sign

*For any* D-02 metric, any `betterDirection` value, any `outcome` value and any `delta` drawn from a mix of 0, `-0`, ±`Number.MIN_VALUE`, values just inside the RF-06 tolerance and ordinary values (with `baseline`, `candidate` and `deltaPercent` drawn consistent with RF-06), a delta entry is accepted exactly when `betterDirection` equals `BETTER_DIRECTION[metric]` and `outcome` equals the reference classification: `UNCHANGED` for `delta` = 0, `IMPROVED` for `delta` < 0 with `LOWER` or `delta` > 0 with `HIGHER`, `REGRESSED` otherwise. A rejection names `/deltas/{k}/betterDirection` or `/deltas/{k}/outcome`.

Targets RF-32 and `BETTER_DIRECTION`.

**Validates: Requirements 13.7, 13.8, 13.9**

### Property 40: Comparison provenance, disclosures and demand totals are coupled to the run lists

*For any* generated `ComparisonResult` with independently drawn `comparisonKind`, `comparable`, `baselineRunId`, `comparisonRunIds`, provenance role and run ID assignments, disclosure run IDs and a present or absent `demandTotals` with drawn run IDs, `parseContract` accepts it exactly when all of these hold, for both values of `comparable`:

- every `disclosures[].runId` ∈ `comparisonRunIds`
- `provenance` holds exactly one `BASELINE` entry, whose `runId` is `baselineRunId`, and exactly one `CANDIDATE` entry per `comparisonRunIds` member, and nothing else
- `demandTotals` is present exactly when `comparisonKind` is `DEMAND`, and when present holds exactly one entry per `provenance` run

The other fields are drawn valid, so the reference predicate in the test is the only source of truth. A rejection names the path that RF-29, RF-30 or RF-31 assigns.

**Validates: Requirements 5.10, 5.13, 5.15**

### Property 41: The synthetic-demand limitation is matched by prefix

*For any* list of 1 to `MAX_LIMITATIONS` generated limitation strings within `MAX_TEXT_ITEM_LENGTH`, some of which may be `SYNTHETIC_DEMAND_LIMITATION` followed by a generated suffix, and some of which may contain the constant somewhere other than at the start, an otherwise valid `EvaluationReport` is accepted exactly when at least one entry starts with `SYNTHETIC_DEMAND_LIMITATION`. A rejection names `/limitations`.

Targets RF-13.

**Validates: Requirements 15.4**

### Property 42: Operation target keys identify the target and nothing else

*For any* two valid operations a and b, `operationTargetKey(a) === operationTargetKey(b)` exactly when both are direction operations on the same `edgeId`, both are `SET_SIGNAL_PHASE` on the same (`junctionId`, `phaseId`), or both are transit operations on the same `routeId`. *For any* operation, the key splits on U+0000 into the group name (`edge`, `signal` or `route`) followed by the target IDs in the order of 25.1.

The generator draws IDs from a small pool so that equal targets occur often, and draws `opId`, `direction`, durations and stops independently, so the test shows that those fields never affect the key.

**Validates: Requirements 25.1**

### Property 43: Merging a candidate keeps every candidate operation and replaces only shared targets (TypeScript)

*For any* valid source operation list and valid candidate operation list (each passing RF-01 and RF-02 on its own, with targets drawn from a shared pool), `mergeCandidateOperations(source, candidate)`:

- equals the reference result: the source operations whose `operationTargetKey` is absent from the candidate keys, in source order, followed by every candidate operation in candidate order
- contains each operation by reference, unchanged, including its `opId`
- has pairwise distinct `operationTargetKey` values
- contains a source operation exactly when its key is absent from the candidate keys

**Validates: Requirements 25.3, 25.4, 25.6**

### Property 44: Merging a candidate keeps every candidate operation and replaces only shared targets (Python)

*For any* source and candidate operation lists drawn by Hypothesis under the same rules as Property 43, `merge_candidate_operations` returns a list that contains every candidate operation, has pairwise distinct `operation_target_key` values, contains a source operation exactly when its key is absent from the candidate keys, and holds the same model instances that were passed in.

**Validates: Requirements 25.4, 25.6**

### Property 45: Merging is idempotent and an empty candidate changes nothing

*For any* valid source and candidate operation lists, `mergeCandidateOperations(mergeCandidateOperations(s, c), c)` equals `mergeCandidateOperations(s, c)`, and `mergeCandidateOperations(s, [])` equals `s` element by element.

**Validates: Requirements 25.7**

### Property 46: Target key and merge parity (parity)

*For any* case in `ts/operation-merge.jsonl.gz` (at least 200), Python `operation_target_key` returns the recorded key for every source and candidate operation, and `[to_wire(op) for op in merge_candidate_operations(source, candidate)]` equals the recorded `merged` list.

**Validates: Requirements 25.8**

### Property 47: Deletion key values are distinct and strip back to the project ID (TypeScript)

*For any* two distinct valid `projectId` values a and b, drawn so that about half the pairs have a as a string prefix of b (for example `prj-a` and `prj-ab`), `projectItemsPartitionValue({ projectId: a })` differs from the value for b, and `projectDeletionRecordKey({ projectId: a }).PK` differs from the value for b. *For any* valid `projectId` p, removing `PROJECT_ITEMS_PK_PREFIX` from `projectItemsPartitionValue({ projectId: p })` returns p, removing `PROJECT_DELETION_PK_PREFIX` from `projectDeletionRecordKey({ projectId: p }).PK` returns p, and its `SK` is `META`.

**Validates: Requirements 26.14, 26.15, 26.17**

### Property 48: Deletion key values are distinct and strip back to the project ID (Python)

The same statement as Property 47, for `project_deletion_record_key` and `project_items_partition_value`, with Hypothesis drawing the `projectId` pairs under the same prefix rule.

**Validates: Requirements 26.14, 26.15, 26.17**

### Property 49: Deletion record acceptance follows the status coupling (TypeScript)

*For any* `ProjectDeletionRecord` candidate built from:

- a `status` drawn from all three values
- each of `finishedAt`, `deletedObjectCount`, `deletedItemCount`, `failure` and `expiresAt` independently present or absent
- a `finishedAt` drawn before, equal to or after `startedAt`, mixing second and millisecond precision so that text order and time order differ
- an `expiresAt` drawn as the RF-34 value, that value ±1, or the value computed with milliseconds rounded up
- every other field valid, with `failure.retryable` equal to the table

`parseContract` accepts the candidate exactly when a reference predicate of 26.7 to 26.11, written in the test without calling the package's helpers, holds. When it rejects, the path set equals the reference paths: `/finishedAt` for 26.7 or 26.10, the first offending field in the order `deletedObjectCount`, `deletedItemCount`, `expiresAt` for 26.8, `/failure` for 26.9 and `/expiresAt` for 26.11.

Targets RF-33, RF-34 and `utcTimestampToEpochMillis`.

**Validates: Requirements 26.7, 26.8, 26.9, 26.10, 26.11, 26.18**

### Property 50: Deletion record acceptance follows the status coupling (Python)

The same statement as Property 49, for `parse_contract`, with a Hypothesis strategy drawing the same candidate space and an independent Python reference predicate.

**Validates: Requirements 26.7, 26.8, 26.9, 26.10, 26.11, 26.18**

### Property 51: Deletion record decisions match, TS-written (parity)

*For any* case in `ts/project-deletion-candidates.jsonl.gz` (200 candidates written by the Property 49 generator), Python `parse_contract('ProjectDeletionRecord', candidate)` returns the recorded `accepted` value, and on rejection the recorded top-level `code` and the same set of `fieldErrors[].path` values.

**Validates: Requirements 26.19**

### Property 52: Deletion record decisions match, Python-written (parity)

*For any* case in `py/project-deletion-candidates.jsonl.gz` (200 candidates written by the Property 50 strategy), TS `parseContract('ProjectDeletionRecord', candidate)` returns the recorded `accepted` value, and on rejection the recorded top-level `code` and the same set of `fieldErrors[].path` values.

**Validates: Requirements 26.19**

### Property 53: A deleted record relabelled to another status is rejected (TypeScript)

*For any* valid `ProjectDeletionRecord` with `status` `DELETED` and any replacement status in {`DELETING`, `FAILED`}, changing only `status` makes `parseContract` reject the document. With `DELETING` the paths include `/finishedAt` and `/deletedObjectCount`. With `FAILED` they include `/deletedObjectCount` and `/failure`.

**Validates: Requirements 26.21**

### Property 54: A deleted record relabelled to another status is rejected (Python)

The same statement as Property 53, for `parse_contract`, with Hypothesis drawing the `DELETED` record and the replacement status.

**Validates: Requirements 26.21**

### Property 55: Deletion records and report lists round-trip (TypeScript)

*For any* valid `ProjectDeletionRecord` of any `status`, and any valid `EvaluationReportList` with 0 to `MAX_EVALUATION_REPORTS_PAGE` items (with `goal` drawn as `null` or a `PLANNING_GOALS` value and both locales), `canonicalJson(parseContract(name, x).value)` equals `canonicalJson(x)`.

**Validates: Requirements 26.20, 27.7**

### Property 56: Deletion records and report lists round-trip (Python)

*For any* valid `ProjectDeletionRecord` and any valid `EvaluationReportList` drawn by Hypothesis under the rules of Property 55, `canonical_json(to_wire(parse_contract(name, x).value))` equals `canonical_json(x)`.

**Validates: Requirements 26.20, 27.7**

### Property 57: String length bounds count Unicode code points (TypeScript)

*For any* string field of any Contract and *for any* string `s`, `parseContract` on the field's bound fixture seed with `s` placed at the field's pointer behaves as follows. If `s` is a Well_Formed_String (`s.isWellFormed()`), it accepts the document exactly when `min ≤ codePoints(s) ≤ max` (and, for a patterned field, the pattern matches), where `min` and `max` are the field's bounds (a missing `min` is 0) and `codePoints(s)` is the reference predicate `[...s].length`; when it rejects for length, the only field error is at the field's pointer, with `TOO_SHORT` or `TOO_LONG`. If `s` is not a Well_Formed_String, it rejects the document at any length, and the only field error is at the field's pointer, with `INVALID_TYPE`.

The fields are the string nodes found by the schema walk over the generated JSON Schema. The length clause is drawn on the unpatterned nodes with `minLength` or `maxLength`; pattern-constrained fields are ASCII-only, so their pattern already decides acceptance of well-formed strings and Property 6 covers them. The not-well-formed clause is drawn on every string node, patterned or not, so a Zod string schema built without `contractString()` fails it. The generator draws `(field, s)` with `s` built from ASCII, other BMP, non-BMP characters and lone high and low surrogates, with String_Length concentrated on `bound - 2` to `bound + 2` so the strings at and one code point past each bound are drawn often, including strings whose UTF-16 length is over the bound while their code point count is within it, and strings with a lone surrogate whose remaining characters are within the bound.

**Validates: Requirements 20.9, 20.10, 20.12**

### Property 58: String length bounds count Unicode code points (Python)

The same statement as Property 57, for `parse_contract`, with Hypothesis drawing the field and the string under the same rules. For a Well_Formed_String the reference predicate is `len(s)`, which counts code points and equals `[...s].length` in JavaScript. A string is not well-formed exactly when it contains a code point in U+D800 to U+DFFF, which Python `str` can hold after `json.loads` of an unpaired `\uXXXX` escape. Such a string is rejected with `INVALID_TYPE` only.

Both properties check their language against the same definitions of String_Length and Well_Formed_String, so together they give the cross-language parity of 20.10: for every field and string, both languages agree with the predicates and therefore with each other. This follows the reference-predicate design of Property 6, not the committed-corpus design of Properties 51 and 52. A corpus would need committed strings near every bound, up to 2,048 code points each, which spends the R-08 budget for no gain. The 20.11 fixtures and the `message-lone-surrogate` fixture carry the cross-language check of concrete cases through Properties 3 and 5.

**Validates: Requirements 20.9, 20.10, 20.12**

## Error Handling

### Runtime errors raised by the package

| Situation | TypeScript | Python | Notes |
|---|---|---|---|
| Document fails its contract | `parseContract` returns `{ ok: false, issues }`. It never throws for bad input. | `parse_contract` returns `ParseResult(ok=False, issues=…)`. `Model.model_validate` raises `ValidationError`, which `to_contract_issues` converts. | Callers wrap issues with `toErrorEnvelope(issues, correlationId)`. That function sets `retryable` from the table, so a handler cannot get it wrong. |
| Unsupported `schemaVersion` | `code: UNSUPPORTED_SCHEMA_VERSION` with one field error at `/schemaVersion` | same | Readers deploy before writers (R-05). |
| Bad Key_Builder argument | throws `KeyBuilderError` with `code: 'VALIDATION_ERROR'` and `argument` | raises `KeyBuilderError(ValueError)` with `.argument` | Argument values never appear in the message, which is "invalid <argument>". |
| Bad fingerprint input | throws `ContractValidationError` carrying `issues` | raises `ContractValidationError` | The function never hashes an unvalidated object. |
| Merged operations break the patch set rules (25.5) | `mergeCandidateOperations` returns the list; `parseContract('PatchSet', …)` on the built patch set returns `TOO_MANY_ITEMS` at `/operations` or `DUPLICATE` at `/operations/{j}/opId` | same with `merge_candidate_operations` and `parse_contract` | The merge never validates or throws on valid operations. The approval endpoint must parse the built patch set before saving it. |
| `operationTargetKey` receives an operation of unknown `type` | throws `TypeError("unknown operation type")` | raises `ValueError("unknown operation type")` | Unreachable for parsed documents. The operation is not included in the message. |
| `projectDeletionExpiresAt` or `utcTimestampToEpochMillis` receives a malformed timestamp | throws `ContractValidationError` carrying `issues` | raises `ContractValidationError` | The timestamp is not included in the message. RF-34 never reaches this path, because it runs after the base shape passes. |
| Unmapped native issue (a Zod issue code or Pydantic error type the adapter does not know) | mapped to `INVARIANT_VIOLATED` at the issue's path | same | A unit test lists every native code the pinned versions can emit and fails if the adapter maps any of them to the fallback by accident. |

Field error messages come from a fixed template per field code. They never contain the rejected input, because the input can be an email, a prompt fragment or an internal identifier. The only variable parts are the JSON Pointer and, for duplicates, the colliding ID, which is already in the path's document. This follows the "no internal details leaked" invariant in `tech.md`. The package writes no logs.

### Build and drift check failures

| Situation | Behaviour |
|---|---|
| `uv` not on PATH, or `uv run --frozen` fails because `uv.lock` is out of date | `generate.js` exits 2 with `GEN-ENV: uv unavailable or lockfile out of date`, printing the command it ran but no environment values. Exit 2 means an environment error, not drift. |
| Zod schema not representable in JSON Schema (`z.toJSONSchema` throws on an unrepresentable type) | Exit 1 with `GEN-SCHEMA <Contract>: <Zod message>`. A new contract with an unrepresentable type fails `build` before anything is written. |
| Bound check fails: a `maxLength`, `maxItems`, `maximum` or `exclusiveMaximum` has no `x-simtj-bound`, or its value differs from the constant | Exit 1 with `GEN-BOUND <schema path>: <reason> (Requirement 20.2)`. This runs during generation and again in the unit tests. |
| A bound fixture over `MAX_COMMITTED_FIXTURE_BYTES` names a growth rule missing from the registry, or its materialized document has a second defect besides the bound | Exit 1 with `GEN-RECIPE <contract> <CONSTANT>: unknown growth rule <name>` or `GEN-RECIPE <contract> <CONSTANT>: extra defect at <path>`. Nothing is written (DC-23). |
| A fixture runner materializes a recipe whose SHA-256 differs from `sha256`, or meets an unknown growth rule | The fixture test fails with `RECIPE-HASH <path>: expected <sha256>, got <sha256>` or `RECIPE-RULE <path>: unknown growth rule <name>`. A hash mismatch in one language only means the two growth rule implementations differ. A mismatch in both means the recipe is stale, and `check:generated` reports it as drift. |
| Non-portable regex | Exit 1 with `GEN-REGEX <schema path>: <construct>`. |
| Generated `models.py` has a bare `str` field or item annotation, with no length or pattern constraint, which pydantic-core would accept with a lone surrogate | Exit 1 with `GEN-STR <model>.<field>: unconstrained str (Requirement 20.12)`. Nothing is written (DC-24). |
| Drift | Exit 1, one line per file: `DRIFT changed <path>`, `DRIFT missing <path>` or `DRIFT extra <path>`, then a hint to run `pnpm --filter @simtj/contracts build` (16.6). |
| Python parity generation fails | Exit 1 with the Python traceback's last line and the corpus name. The committed artifacts are not touched, because generation writes to a temporary directory and moves the files in only when every step succeeded. |

### Errors other specs will see from contract-level checks

- `CONFLICTING_OPERATIONS` (400) is the top-level code whenever RF-02 fails. Every other schema failure is `VALIDATION_ERROR`, except a version failure, which is `UNSUPPORTED_SCHEMA_VERSION`.
- `UNKNOWN_REFERENCE` and `NETWORK_REVISION_MISMATCH` come from `checkPatchSetReferences`, which handlers call after `parseContract` succeeds. `PATCH_SET_MISMATCH` comes from `checkVersionMatchesPatchSet`.
- `NOT_FOUND` versus `FORBIDDEN` comes from `AUTHZ_REASON_ERROR_CODE[reason]`. Handlers must not choose the code themselves.
- `checkReportAgainstComparison` returns `/comparisonKind` for a report whose kind differs from its comparison (15.8). The evaluation product agent treats that as a rejected report, as it does for the other mismatches.
- `PROJECT_HAS_ACTIVE_RUNS` (409) is returned by the `geospatial-persistence` deletion handler, not by any check in this package. `PROJECT_DELETION_FAILED` (503, retryable) is the `failure.code` the deletion worker writes into a `FAILED` `ProjectDeletionRecord`; RF-15 rejects that record if `retryable` is not `true`.
- A `ProjectDeletionRecord` that breaks RF-33 or RF-34 is a `VALIDATION_ERROR`. The API validates the record before returning it (`geospatial-persistence` Requirement 29 criterion 2), so a writer bug surfaces as a 500 at the API, not as a malformed response.

## Testing Strategy

### Approach

`packages/contracts` is pure logic, so PBT applies throughout (`testing.md`). Tests come in five layers:

1. **Fixture-driven tests**, run in both languages from the same files. These cover every valid fixture, every invalid fixture with its expected code and paths, every generated bound fixture, the demand draft fixtures (schema layer) and the fingerprint known values. Each test is parameterized over a directory listing, so adding a fixture adds a test case without code changes.
2. **Property tests**: Properties 1 to 58, as listed above.
3. **Schema-walk tests** over the generated JSON Schema:
   - draft 2020-12 is declared and every object node has `additionalProperties: false` (1.2, 16.3)
   - every string has `maxLength` and every array has `maxItems` (20.3)
   - every bound carries a matching `x-simtj-bound` (20.2)
   - every pattern is portable
   - every property name is camelCase (1.5)
   - no field named `x`, `y`, `sumoX`, `sumoY` or `*LocalXY` exists (2.7)
   - `versionId` appears only inside `ScenarioVersion` (19.3)
   - `correlationId` is required on the contracts listed in 6.7
4. **Example and size tests**:
   - maximum-size builders for `Project`, `StudyArea`, `Scenario`, `ScenarioVersion` and `Run` assert ≤ `MAX_METADATA_ITEM_BYTES` (1.9)
   - maximum-size builders for each `RunEvent` member assert ≤ `MAX_MQTT_PAYLOAD_BYTES` (11.8). This test records the measured byte counts in its output, which is the evidence for DC-3.
   - `RUN_TRANSITIONS` equals the expected list (10.2)
   - the permission matrix equals the table in this design and in `docs/ACCESS_CONTROL.md` (23.6)
   - the `VTYPE_DEFAULTS` snapshot rule (24.24)
   - Key_Builder edge cases: chunk indices 1, 9999, 0 and 10000 (22.3)
   - the template table has no mutable segment (22.7)
   - `docs/CONTRACT_EXAMPLES.md` blocks equal their fixtures (17.7, 19.8)
   - the access and authz modules import no I/O module: no `node:fs`, `process.env` or `Date` in TS, and no `os`, `time` or `datetime.now` in Python (23.16)
   - `CHANGELOG.md` has an entry for every current schema version (18.7)
   - the error code table rows for 6.8 equal the values in that criterion, and `BETTER_DIRECTION`, `COMPARISON_KINDS` and `PLANNING_LOCALES` equal their stated values (6.8, 5.8, 13.7, 14.7)
   - `CreatePlanningRequest` without `scenarioId` fails at `/scenarioId`, and one fixture each for `projectId`, `createdBy`, `role`, `status` and `requestId` fails as an undeclared property (14.8, 14.9)
   - `ProjectMemberView` accepts `null` for each of `email`, `displayName` and `role`, and rejects an omitted key; `ProjectMembership` rejects `role`, `email` and `displayName` (23.31, 23.33)
   - a merge whose result has 201 operations, and a merge where a source and a candidate operation share an `opId` on different targets, both fail `PatchSet` parsing (25.5)
   - `operation-target.ts` and `operation_target.py` import no I/O, clock or environment module (25.4)
   - the error code table rows for 6.10 equal the values in that criterion, and `ERROR_CODES` contains both codes of 6.9
   - `PROJECT_DELETION_RECORD_RETENTION_SECONDS` is 2,592,000 and `MAX_EVALUATION_REPORTS_PAGE` is 50 (20.8)
   - `isProjectDeleting` returns false for an absent `deleting`, and a parsed `Project` without `deleting` serializes without it (26.12, DC-18)
   - `projectDeletionRecordKey` and `projectItemsPartitionValue` return the values in `fixtures/keys/project-deletion-keys.json` in both languages (26.14, 26.15)
   - `projectDeletionExpiresAt` on `deleted.json`'s `finishedAt` equals its `expiresAt`, and on `1970-01-01T00:00:00.999Z` returns exactly the retention constant (26.11)
   - a maximum-size `ProjectDeletionRecord` is ≤ `MAX_METADATA_ITEM_BYTES` (1.9 applied to the new stored item)
   - `project-deletion.ts`, `time.ts` and the Python helpers import no clock or environment module (DC-17)
   - Python `ContractModel` accepts a JSON array for a `tuple` field, rejects one of the wrong length with Pydantic's usual error at the field's path, and leaves `list` fields untouched (DC-22)
   - Zod's string length unit is pinned: `z.string().max(500)` accepts a string of 300 🚦 and rejects 500 ASCII characters followed by 🚦 (DC-21, 20.9)
   - a lone surrogate is rejected with exactly one issue, `INVALID_TYPE` at the field's path, by `boundedString` at String_Length 1 and at `max + 5`, by a patterned ID schema and by a `z.enum` field, and the same three cases each give exactly one `string_unicode` in Python; a bare Pydantic `str` accepts it, which is why `GEN-STR` exists (DC-24, 20.12)
   - no module in `src` other than `primitives/bounded.ts` calls Zod's `string()` constructor (DC-24)
   - `toErrorEnvelope` and `to_error_envelope` given a lone surrogate in `message` and in an undeclared key return an envelope that passes `ErrorEnvelope` validation, with U+FFFD in place of the surrogate (DC-24)
   - Python `to_contract_issues` turns pydantic-core's `string_unicode` at an object's `loc` into one `UNDECLARED_PROPERTY` per non-well-formed key, at the root and in a nested object, with two such keys giving two issues; a `string_unicode` at a string's `loc` still gives `INVALID_TYPE` (DC-24, 1.3)
   - paired residual-difference tests: one document with a non-well-formed key and a missing required field in the same object gives both issues in TS and only the key's `UNDECLARED_PROPERTY` in Python, both with `VALIDATION_ERROR` (DC-24, accepted difference)
   - a too-short tuple gives one `TOO_FEW_ITEMS` at the tuple's path in both languages, and a too-long tuple gives one `TOO_MANY_ITEMS` there (DC-22 addendum)
   - an explicit `null` for an optional field fails at that field in Python, as in Zod (DC-22)
   - each growth rule produces the same canonical bytes in both languages on a small `targetSize`, and a recipe with one changed seed value fails its SHA-256 check (DC-23)
5. **Coverage tests**:
   - every name in `CONTRACTS` has at least one valid fixture, as does every `RunEvent` member and every operation type (17.1)
   - every RF ID appears in at least one `.expected.json` through a `refinements: ["RF-nn"]` tag (16.5)
   - every requirement rejection criterion of Requirements 2 to 15 appears in at least one `.expected.json` through a `criteria: ["4.6"]` tag (17.2)
   - every constant used as a bound has a generated bound fixture, either a committed document or a recipe (20.5, DC-23)
   - at least one string length bound has the non-BMP at-limit valid fixture and the one-code-point-over invalid fixture, both tagged `20.11` (20.11)
   - `invalid/error-envelope/message-lone-surrogate` exists, tagged `20.12`, with `/message` → `INVALID_TYPE` as its only path (20.12)
   - `invalid/error-envelope/undeclared-key-lone-surrogate` exists, tagged `1.3` and `20.12`, with `/k\ud83d` → `UNDECLARED_PROPERTY` as its only path (1.3, 20.12)
   - the demand draft cases of 24.50 exist (24.50)
   - every constant in TS is in `py/constants.json` with an equal value (20.4, 23.7, 24.48)
   - every Contract, constant and helper of the 2026-10-31 amendment has at least one valid fixture, and every rejection criterion among 5.8–5.15, 13.7–13.9, 14.7–14.9, 15.7, 15.8, 23.30–23.33 and 25 has at least one invalid fixture tagged with its criterion (17.8)
   - every Contract, constant and key function of 6.9, 6.10, 20.8, Requirement 26 and Requirement 27 has at least one valid fixture, `valid/project-deletion-record/` holds one fixture per `status`, and every rejection criterion among them has at least one invalid fixture tagged with its criterion and RF ID (17.9)

`testing.md` asks for three tests per requirement: a happy path, an invalid input with its documented code, and a fixture-based boundary test. The fixture layer gives all three for each contract requirement. For the pure functions (Requirements 3, 21, 22, 23 and 25), the three are explicit unit tests next to the properties.

### Property test configuration

- Libraries: `fast-check` under Vitest in `packages/contracts`, and `hypothesis` under pytest in `packages/contracts/python`. Neither is reimplemented.
- Budget: 100 runs per property, set only by repo-scaffold's `vitest.setup.ts` and root `conftest.py`. No test passes `numRuns`, `seed` or `@settings`, which the WS-PBT check enforces. The CI seed and the derandomized CI profile come from the same files.
- The parity corpora (at least 200 documents per contract) are generated by `tools/` scripts with their own fixed seeds and committed. They are not per-test budgets, so WS-PBT does not apply to them, and the property tests that read them iterate the whole corpus.
- Exhaustive properties (29 to 33) loop over the full domain in one test. They need no generator.
- Tagging: each TS test sits in `describe('Feature: data-contracts')` and is titled `Property N: <title> (Validates: Requirements X.Y, …)`. Each Python test's docstring starts `Feature: data-contracts, Property N: <title>` and contains `Validates: Requirements X.Y`.
- Each property is implemented by exactly one property-based test, in the language named in its title. Properties 2, 3, 5, 10, 12, 24, 27, 31, 36, 38, 44, 46, 48, 50, 51, 54, 56 and 58 run in Python. All others run in TypeScript.
- A shrunk counterexample becomes a committed fixture once fixed (`testing.md`).

### Negative checks (run once in a scratch worktree, recorded in the PR)

| Criterion | Mutation | Command | Expected |
|---|---|---|---|
| 16.6 | Edit one character in `schema/PatchSet.schema.json`; separately, delete one `_generated/models.py` class | `pnpm --filter @simtj/contracts check:generated` | exit 1, `DRIFT changed …` |
| 16.6 | Add `.max(7)` with no bound metadata to one schema | `pnpm --filter @simtj/contracts build` | exit 1, `GEN-BOUND` |
| 16.2 | Run `build` twice | `git status --porcelain` | empty |
| 16.7 | Fresh clone, `pnpm install --frozen-lockfile`, `uv sync --locked` | `check:generated` | exit 0 |
| 1.3 | Remove `.strict()` (use `z.object`) from one nested schema | `pnpm --filter @simtj/contracts test` | Property 1 and schema walk fail |
| 16.5 | Comment out one Python refinement (for example RF-06) | `uv run pytest packages/contracts/python` | its invalid fixtures fail |
| 23.6 | Flip one matrix cell | both test commands | Properties 29, 31 and 32 or 33 fail, and the matrix example fails |
| 25.3 | Make `mergeCandidateOperations` keep a source operation whose key a candidate shares | `pnpm --filter @simtj/contracts test` | Properties 43 and 45 fail |
| 13.9 | Change RF-32 in `refinements.py` to treat \|delta\| < 1e-9 as unchanged | `uv run pytest packages/contracts/python` | the outcome invalid fixtures at ±`Number.MIN_VALUE` fail |
| 26.11 | Make `project_deletion_expires_at` in `helpers.py` round milliseconds up | `uv run pytest packages/contracts/python` | Properties 50 and 51 and the `expires-at-millis-rounded-up` fixture fail |
| 26.10 | Make RF-34 compare `finishedAt` and `startedAt` as strings in Zod | `pnpm --filter @simtj/contracts test` | Property 49 fails on a mixed-precision pair |
| 20.10 | Make the Zod length checks count UTF-16 code units: in a scratch copy, replace `util.codePointLength(s)` with `s.length` in the pinned Zod 4.6.7 `$ZodCheckMaxLength` | `pnpm --filter @simtj/contracts test` | Property 57, the Zod unit example test and the `message-non-bmp-at-limit` fixture fail |
| 20.12 | Remove the `isWellFormed` refinement from `contractString()` | `pnpm --filter @simtj/contracts test` | Property 57, the lone-surrogate example test and the `message-lone-surrogate` fixture fail |
| 20.12 | Drop `abort: true` from that refinement | `pnpm --filter @simtj/contracts test` | the lone-surrogate example test at `max + 5` fails with a second `TOO_LONG` issue |
| 6.6 | Remove the too-short tuple collapse from `to_contract_issues` | `uv run pytest packages/contracts/python` | the too-short tuple example test fails with `REQUIRED` at `/position/1` |
| 1.3 | Remove the non-well-formed key rule from `to_contract_issues` | `uv run pytest packages/contracts/python` | the `undeclared-key-lone-surrogate` fixture and Property 5 fail with `INVALID_TYPE` at the root pointer in place of `/k\ud83d` |
| 20.5 | Change one value in the `seed` of a committed recipe | both test commands, then `check:generated` | `RECIPE-HASH` in both runners, then `DRIFT changed …` |

### G1 evidence

The PR records:

- exit codes and summary lines of `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python`, `check:generated`, `pnpm build`, `pnpm lint` and `pnpm typecheck`
- fixture counts per contract
- corpus sizes and the total compressed size of `fixtures/parity/` (R-08)
- the measured maximum `RunEvent` byte counts (DC-3)
- the measured Zod and Pydantic parse times of a `MAX_FRAMES_PER_TRAJECTORY_CHUNK` chunk on the host stated (R-12)
- the pinned versions of Zod, `canonicalize`, Pydantic, `rfc8785` and `datamodel-code-generator`
- the bound fixtures committed as recipes, with the materialized size of each (DC-23)

Numbers are recorded as observed.

## Resolution of open assumptions A-18 to A-27

| Assumption | Resolution in this design |
|---|---|
| A-18 Builder failure codes | **Resolved by the amendment.** Requirement 6 criteria 2 and 8 list the codes with the statuses and retryability of the error code table (DC-2): `DEMAND_BUILD_TIMEOUT` and `DEMAND_PERSIST_FAILED` retryable, the other six not. The HTTP statuses still need confirmation from `geo-agent` (A-25). |
| A-19 Provisional bounds | Kept at the requirement values and marked † in Contract_Constants. `maxDemandTrips` and `maxDemandWindowSeconds` still apply on top as Limits_Parameters. Measurement on Zona Río goes through a contract-change PR. |
| A-20 `bus` code | Implemented as field code `OD_BUS_NOT_ALLOWED` under top-level `VALIDATION_ERROR` through `FIELD_CODE_RULES`. The Demand_Builder may raise top-level `OD_BUS_NOT_ALLOWED`, which is in the enum. |
| A-21 `provenance.inputFingerprint` | Kept, in the `sha256:` form. `synthetic-demand` computes it as its Input_Fingerprint and should use this package's `canonicalJson` (JCS), so the value is reproducible in TS. |
| A-22 Retryability | Kept as specified: `NETWORK_NOT_READY` 409 retryable; `ZONE_SET_NOT_READY` 409 not retryable; `ZONE_SET_CHECKSUM_MISMATCH` 500 not retryable. |
| A-23 Duplicate OD_Key path | Adopted: `/odMatrix/{index}` of the second entry (RF-19). `synthetic-demand` changes its path from `/odMatrix`. |
| A-24 Open `vehicleType` | Implemented: pattern-bounded string, `RENDERED_VEHICLE_TYPES` constant, Property 6. |
| A-25 Post-design amendment pass | Implemented in place: error codes (rows 37–41), `MAX_TELEMETRY_VEHICLES` 200 (DC-3), the `ComparisonResult` extensions (RF-29 to RF-32, Properties 39 and 40), `EvaluationReport.comparisonKind` and `numericDeltasSource` (DC-14, Properties 22 and 41), the member view contracts, `CreatePlanningRequest`, the signal cycle constants and Requirement 25 (Properties 42 to 46). `CreateComparisonRequest`, `ComparisonListResponse` and the planning status contracts stay outside this pass, as A-25 says. |
| A-26 G4 and G6 contract gaps | Implemented in place: error code rows 42 and 43, the 20.8 constants, `ProjectDeletionRecord` with RF-33 and RF-34 (DC-17, DC-20), `Project.deleting` without a schema default (DC-18), the DynamoDB key functions in `storage/keys.ts` (DC-19), `EvaluationReportSummary` and `EvaluationReportList` with RF-35, and Properties 47 to 56. `maxProjectDeletionSeconds` stays an `infrastructure-security` Limits_Parameter, with no constant here. |
| A-27 and decisions 1A, 2Y, 3A | Implemented in place during implementation. 1A: String_Length counts Unicode code points in both languages, corrected from UTF-16 code units after the task 4.3 mismatch report proved wrong. Zod, Pydantic and JSON Schema already agree, so no validator is added on either side (DC-21); Properties 57 and 58, a Zod unit example test and the two `ErrorEnvelope.message` fixtures of 20.11 guard against regression. 2Y: the list-to-tuple before-validator and the 0.87.0 generator configuration are recorded as built, and R-02 is confirmed (DC-22). 3A: bound fixtures over `MAX_COMMITTED_FIXTURE_BYTES` are committed as recipes and materialized by both runners (DC-23). Correction after task 4.8: every Contract string is a Well_Formed_String, and both languages reject an unpaired surrogate with `INVALID_TYPE` only (DC-24, 20.12), guarded by Properties 57 and 58 and the `message-lone-surrogate` fixture; too-short tuples report `TOO_FEW_ITEMS` at the tuple's path in both languages (DC-22 addendum). |

## Cross-spec gaps found

Contract requests from dependent specs that the approved requirements do not cover. This PR does not add them. Each needs its own serialized contract-change PR, or a requirements amendment to this spec before implementation. Rows marked **Resolved (2026-10-31)** were covered by the amendment pass and are kept for traceability.

| Requesting spec | Gap |
|---|---|
| `geospatial-persistence` A-30 | Assumes zone sets under `areas/{areaId}/zones/…`. This spec (24.42) uses `zone-sets/`. `geo-agent` adopts `zone-sets/`. |
| `geospatial-persistence` A-06 | Field codes `OUTSIDE_FIXTURE_BOUNDARY` and `AREA_TOO_LARGE` are not in `FIELD_ERROR_CODES` (24.47). |
| `geospatial-persistence` A-21 | **Resolved (2026-10-31):** `ROLE_CONFLICT` (409, not retryable) is in 6.2 and 6.8. |
| `geospatial-persistence` G6 (project deletion) | **Resolved by Requirement 26** (with 6.9, 6.10 and 20.8): `PROJECT_HAS_ACTIVE_RUNS` (409, not retryable) and `PROJECT_DELETION_FAILED` (503, retryable) are in the enum and the table, `ProjectDeletionRecord` carries the deletion status and the numeric 30-day `expiresAt`, `Project` has `deleting`, and the Key_Builder returns `PROJECTDELETION#<projectId>` / `META` and `PROJECTITEMS#<projectId>`. The GSI name and attribute name stay with `infrastructure-security`, and `maxProjectDeletionSeconds` is a Limits_Parameter there (A-26). |
| `geospatial-persistence` G8 (`transitRoutes`) | `roads.geojson` has no contract in this package, so the `transitRoutes` foreign member (`{ routeId, name?, stopIds, headwayMinutes }`) is defined by `geospatial-persistence`. If `simulation-lifecycle` and `2d-editor` should share one validator for it, it needs a contract here. |
| `ai-planning-agent`, `ai-evaluation-agent` G7 | Recorded_Model ID normalization is internal to the product agents and touches no contract. No change here. |
| `geospatial-persistence` A-31 | Fixture boundary response contract, `Area_Method` value. |
| `geospatial-persistence` A-16 | Pre token trigger ownership: this spec's out-of-scope text names `infrastructure-security`, while geo puts the handler in `services/api`. Text alignment only. |
| `simulation-lifecycle` | **Resolved (2026-10-31):** `Idempotency-Key` is 16 to 128 characters in both specs (SL-3). |
| `simulation-lifecycle` A-03, A-13 | `CreateRunRequest.telemetry`; `DEFAULT_RUN_SEED`, `DEFAULT_RUN_DURATION_SECONDS`, `DEFAULT_TRAJECTORY_SAMPLE_SECONDS`; `ResultManifest.routability` (with `byVehicleClass`), teleport and vehicle counts, stage timings, `measurements`; `TRANSIT_BUS_LENGTH_METERS` (12.0). |
| `realtime-mqtt` A-01, A-03 | `buildRunTopics` in TS and Python is still open. **Resolved (2026-10-31):** `EVENT_INVALID`, `PUBLISH_FAILED`, `EVENT_SEQUENCE_STALE` and `TOPIC_ID_INVALID` are in 6.2 and 6.8, and `MAX_TELEMETRY_VEHICLES` is 200. |
| `2d-editor` A-05 | Editor issue codes are still open. **Resolved (2026-10-31):** `MIN_SIGNAL_CYCLE_SECONDS` and `MAX_SIGNAL_CYCLE_SECONDS` (20.6). `2d-editor` imports `operationTargetKey` instead of its local type-prefixed key (Requirement 25). |
| `scenario-comparison` A-01, A-09, A-13 | **Resolved (2026-10-31):** `comparisonKind`, `disclosures`, `limitations`, `provenance`, `demandTotals`, `betterDirection`, `outcome` and the better-direction map. Still open: `CreateComparisonRequest`, `ComparisonListResponse`, `MAX_LINEAGE_DEPTH`, `COMPARISON_ALGORITHM_VERSION`, Demand_Comparability_Fields and `DEMAND_REVISION_NOT_DIFFERENT`. The contract does not tie `comparisonKind` to which Comparability_Fields may differ, so a `DEMAND` comparison relies on the comparison service not listing `demandRevisionId` as a mismatch until Demand_Comparability_Fields exist. |
| `ai-planning-agent` A-06, A-09, A-14 | **Resolved (2026-10-31):** `CreatePlanningRequest` with `scenarioId` and `locale`, and `MAX_PLANNING_NOTE_LENGTH`. Still open: proposal `risks`, `expectedDirection`, `locale`; the status enum; `AI_OUTPUT_INVALID`; the banned-wording fixture. |
| `ai-evaluation-agent` A-02 | **Resolved (2026-10-31):** `comparisonKind`, and `numericDeltasSource` kept. Still open: `numericDeltasRef`, `goal`, `locale`, `scenarioVersionIds`, `comparabilityNotes`, `caveats`, `recommendation`, `modelId`, `promptVersion`, `toolSetVersion`, finding `outcome`, the request contract, the status enum and `evaluationReportKey`. The G4 list route (`?comparisonId=`) is **resolved by Requirement 27** (`EvaluationReportSummary`, `EvaluationReportList`, `MAX_EVALUATION_REPORTS_PAGE`). The `ai-evaluation-agent` design proposes an `evreq-` request ID prefix, while 27.2 fixes `requestId` to the `req-` pattern, so that spec adopts `req-` or requests a contract change. |
| `infrastructure-security` A-09, A-40 | `PRECOMPUTED` label; Runtime_Config schema owner. |
| Requirements text | A-16 says D-14 is not in the `docs/AIDLC_SPEC_MAP.md` register, and A-17 says `docs/ACCESS_CONTROL.md` still shows `demand.build`. Both docs are already updated, so those notes are stale. |

Most of the open additions above are optional fields or new enum members. Under Requirement 18, adding them after 1.0.0 ships costs only a MINOR bump. Required fields are cheaper to add before the first release, which is why the amendment made `comparisonKind` required now.

## Risks and Mitigations

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | Hand-written Python refinements drift from Zod. Zod also runs nested refinements when a sibling field fails, and Pydantic does not. | One defect per invalid fixture. Every RF has a fixture tagged with its ID, enforced by a coverage test. Properties 2, 12, 36 and 38 exercise the Python refinements on generated input. |
| R-02 | Generator behaviour: `datamodel-code-generator` may emit unions without a discriminator, tuples as lists, or a different flag set in the pinned version. Zod 4 output can change between minors. | Exact pins in both lockfiles. The drift check flags any output change after an upgrade. The bundle declares the discriminator, with a documented override in `models.py` as fallback. Fixture parity is the acceptance test; nobody reviews generated code by reading it. **Confirmed for 0.87.0 (DC-22):** `discriminator` is honoured, guarded at generate time; tuples are emitted as `tuple[...]` and handled by the `ContractModel` before-validator. |
| R-03 | Float tolerance near RF-06 boundaries | A relative tolerance (1e-9 × max(1, \|baseline\|)). Fixtures sit at 0.5× and 2× the tolerance on both sides. Both languages use IEEE doubles, and JCS formatting is shared. |
| R-04 | Serialized merge bottleneck: about 20 open contract requests (see "Cross-spec gaps") | Batch them into at most two follow-up contract PRs ordered by wave. Loosen bounds first (A-09). |
| R-05 | Strict readers reject newer writers during rolling deploys | `UNSUPPORTED_SCHEMA_VERSION` is explicit. Deploy order is readers first. Retained fixtures prove old documents still parse. |
| R-06 | SUMO IDs outside the allowed character set | Run the Zona Río reference network's `network-id-index.json` through `SumoIdSchema` before merge, as part of `geospatial-persistence` G2. Widening the set is a MINOR change. |
| R-07 | Timestamps are pattern-checked only, so `2026-02-30T00:00:00Z` is accepted | Accepted consistently in both languages. All writers produce timestamps from a clock, never from user text. A calendar check can be added later as a refinement. That is a tightening, so it is a MAJOR change, and it is cheaper before 1.0.0 if wanted. |
| R-08 | Committed parity corpora grow large | Corpus generators cap arrays at 3 items and strings at 32 characters. Files are gzipped deterministically. The size is measured at implementation, and if the total exceeds 5 MB the corpora shrink to the 200-document minimum. Bound fixtures over 256 KiB are committed as recipes (DC-23), so they do not count against this budget either. |
| R-09 | Union and discriminator error paths differ natively between Zod and Pydantic | The adapter normalization table, fixtures for an unknown `type` per union, and Property 5. |
| R-10 | `pnpm build` now needs `uv` and Python 3.12 | Both are G0 prerequisites. `generate.js` exits 2 with an explicit environment message, distinct from drift. |
| R-11 | Python callers bypass `load_json` and use `json.loads` or `model_validate_json`, so integral floats behave differently | Only `parse_contract` is documented. `model_validate_json` on public models is overridden to route through `load_json`. A ruff `banned-api` rule forbids `json.loads` in `simtj_contracts` outside `validation.py`. |
| R-12 | Zod parsing of a 200,000-frame trajectory chunk is slow in the browser | Measure (G1 evidence). If it is too slow, `3d-playback` validates the header and samples frames. That needs its own decision, because it weakens 12.3 and 12.4 at the client. |
| R-13 | The provisional `SERVICE_REGION_BBOX_WGS84` clips a real Tijuana location | Verify against the INEGI municipal boundary at implementation. Loosening is a MINOR change. |
| R-14 | A merged patch set is saved without being re-parsed, so an `opId` collision between source and candidate operations reaches S3 | `mergeCandidateOperations` documents that it does not validate, the 25.5 example tests show the collision is rejected by `PatchSet` parsing, and `geospatial-persistence` Requirement 23 runs `validatePatchSet` on the merged set before writing. |
| R-15 | `ComparisonResult` grew from 11 to 16 top-level fields, and `provenance` carries up to 5 S3 keys, which raises the document size | The document lives in S3 (`comparisonResultKey`), not DynamoDB, so the 32 KB metadata limit (1.9) does not apply. A maximum-size example is still built in the size tests and its byte count recorded. |
| R-16 | The deletion worker computes `expiresAt` its own way (for example `Date.now()` or rounding milliseconds up), so the stored record fails RF-34 and the deletion status cannot be returned | The worker calls the exported `projectDeletionExpiresAt(finishedAt)`, which RF-34 itself uses. The `expires-at-*` fixtures and Properties 49 to 52 pin the arithmetic in both languages. |
