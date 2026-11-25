# Implementation Plan: data-contracts

> **Owner:** `contracts-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `contracts-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`@simtj/contracts` is built in TypeScript (Zod 4, Node 24 ESM) with a generated Python twin `simtj_contracts` (Pydantic v2, Python 3.12), as fixed by `design.md`. Tasks run in dependency order, and each task leaves the package in a state where its "Verify" commands exit 0:

1. Land the shared root-manifest changes (DC-1 uv member, pnpm catalog) and the package skeleton.
2. Build the constants and primitives, then the validation adapter, the error envelope and the fixture runners.
3. Build the generation pipeline (JSON Schema, Python constants, bound fixtures, Pydantic models) and prove it end to end with `ErrorEnvelope`.
4. Add the contract families one at a time: access control, project and network, zones and demand, scenario and patch set, run and events, comparison and AI, project deletion and report list, then the key builders and fingerprint.
5. Add the parity artifacts, the cross-language property tests and the `check:generated` drift check.
6. Update `docs/DATA_MODEL.md`, `docs/CONTRACT_EXAMPLES.md`, the glossary ambiguities and `DECISIONS.md`.
7. Run gate G1 on a clean clone, run the negative checks and record the evidence.

**Contract-family checklist.** Every task that adds a Contract applies these steps, and the task text does not repeat them:

- Define the Zod schema as a Strict_Object (every nested object strict), with every bound taken from `constants/bounds.ts` through the `bounded*` helpers. Implement its RF-nn refinements with `.superRefine`, emitting the paths listed in the design's refinement register.
- Register the Contract in `registry.ts` (`CONTRACTS`), export it from `src/index.ts`, and add its fast-check arbitraries to `src/testing/`. Arbitraries are bounded by Contract_Constants and cap arrays at 3 items and strings at 32 characters for corpus use.
- Run `pnpm --filter @simtj/contracts build` and commit the regenerated `schema/`, `python/src/simtj_contracts/_generated/` and `bound-*.json` files. Never edit generated files by hand.
- Write each RF-nn twin as a pure function in `python/src/simtj_contracts/refinements.py`, add the public subclass with a `@model_validator(mode="after")` in `models.py`, and re-export it from `simtj_contracts/__init__.py`. Add the Hypothesis strategies for the Contract to `simtj_contracts/tools/gen_parity.py`.
- Add fixtures: at least one `valid/<contract-kebab>/1.0.0/<case>.json` (or `unversioned/` for non-document contracts), and one `invalid/<contract-kebab>/<case>.json` with exactly one defect per rejection criterion and per RF-nn. Each `<case>.expected.json` holds `code`, `paths`, optional `fieldCodes`, and the tags `criteria` and `refinements`.
- Verify: `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python`, `pnpm --filter @simtj/contracts typecheck` and `pnpm --filter @simtj/contracts lint` exit 0.

**Property tests.** All 58 Correctness Properties are required, never optional (`testing.md`). Each has exactly one test in the language its title or the design's language list names. TypeScript tests sit in `describe('Feature: data-contracts')` with the title `Property N: <title> (Validates: Requirements X.Y)`. Python test docstrings start `Feature: data-contracts, Property N: <title>` and contain `Validates: Requirements X.Y`. The budget of 100 runs and the deterministic CI seed come only from repo-scaffold's `vitest.setup.ts` (`PBT_NUM_RUNS`, `PBT_CI_SEED`) and the root `conftest.py` `ci` profile (`derandomize=True`, `database=None`). No test passes `numRuns`, `seed` or `@settings`, which the WS-PBT check enforces. Exhaustive properties iterate their whole finite domain, and parity properties iterate the whole committed corpus.

**Path ownership.** `contracts-agent` edits `packages/contracts/**` plus `docs/DATA_MODEL.md`, `docs/CONTRACT_EXAMPLES.md` and the "Known contract ambiguities" section of `.kiro/steering/glossary.md` (Requirement 19, A-01). Tasks 1.1 and 1.3 change root workspace manifests owned by `infra-agent` (`repo-scaffold`). They are shared-file tasks under the serialized-merge rule and need `infra-agent` coordination before the commit lands.

No task starts a watch process or a dev server. Every test command is single-shot.

## Tasks

- [x] 1. Shared root manifests and package skeleton
  - [x] 1.1 Add `zod` and `canonicalize` to the pnpm catalog (shared-file task, `infra-agent` coordination)
    - Edit only the `catalog` block of `pnpm-workspace.yaml`: `zod` (latest 4.x) and `canonicalize`, each one exact version with no range operator. Record both in the PR description.
    - `pnpm-workspace.yaml` is a root workspace manifest owned by `infra-agent`. Get `infra-agent` agreement before committing, confirm no other open PR touches root manifests, and land this change with or before the contracts PR. Follow the `agent-coordination` steering for branch naming (`feat/data-contracts-<task>`).
    - _Requirements: 16.1, 21.2; design "package.json scripts"_

  - [x] 1.2 Create the `packages/contracts` TypeScript and Python skeleton
    - `package.json` (`@simtj/contracts`): scripts `build: tsc -p tsconfig.build.json && node dist/tools/generate.js`, `check:generated: tsc -p tsconfig.build.json && node dist/tools/generate.js --check`, `test: vitest run`, `typecheck`, `lint`. Dependencies `zod` and `canonicalize` (`catalog:`). Exports `.` and `./testing`; the `./testing` subpath declares `fast-check` as a peer dependency.
    - Empty barrel `src/index.ts` and `src/testing/index.ts`; `src/tools/` placeholder for task 4.
    - `python/pyproject.toml`: distribution `simtj-contracts`, `src/` layout, `uv_build` backend, `dependencies = ["pydantic==2.<x>", "rfc8785==<x>"]` pinned exactly, and a `[tool.datamodel-codegen]` block with the flags listed in design "Validation adapter" (`--base-class simtj_contracts._base.ContractModel`, `--output-model-type pydantic_v2.BaseModel`, `--snake-case-field`, `--use-annotated`, `--field-constraints`, `--use-standard-collections`, `--use-union-operator`, `--enum-field-as-literal all`, `--disable-timestamp`, `--target-python-version 3.12`, `--extra-fields forbid`). Check each flag name against the pinned version.
    - `python/src/simtj_contracts/__init__.py`, `_base.py` with `ContractModel` and the shared `ConfigDict` (`extra="forbid"`, `populate_by_name=True`, `strict=True`, `allow_inf_nan=False`, `validate_by_alias=True`, `serialize_by_alias=True`, `regex_engine="rust-regex"`, `frozen=True`).
    - `CHANGELOG.md` with a heading for `1.0.0`; entries are filled in task 17.4.
    - _Requirements: 16.1, 16.4, 16.8, 18.7_

  - [x] 1.3 Add `packages/contracts/python` as the fifth uv workspace member (DC-1, shared-file task, `infra-agent` coordination)
    - One commit to the root `pyproject.toml`: the member path in `[tool.uv.workspace] members`, `simtj-contracts = { workspace = true }` in `[tool.uv.sources]`, the root dependency, the `packages/contracts/python/src` entry in pytest `testpaths`, `datamodel-code-generator` pinned exactly in the `dev` dependency group, a ruff `per-file-ignores` entry for `**/_generated/*.py`, and a ruff `banned-api` rule forbidding `json.loads` inside `simtj_contracts` outside `validation.py` (R-11).
    - Run `pnpm install` and `uv lock`, and commit `pnpm-lock.yaml` and `uv.lock`.
    - The root `pyproject.toml`, `uv.lock` and `pnpm-lock.yaml` are owned by `infra-agent`. Same coordination rule as 1.1; this change merges with or before the contracts PR (A-03).
    - Verify: `pnpm install --frozen-lockfile`, `uv sync --locked`, `uv run python -c "import simtj_contracts"`, `pnpm --filter @simtj/contracts typecheck`, `uv run ruff check .` exit 0.
    - _Requirements: 16.8; design DC-1, R-11_

- [x] 2. Constants and primitives
  - [x] 2.1 Implement `constants/bounds.ts`, `constants/labels.ts` and `constants/service-region.ts`
    - Every Contract_Constant of the design tables with its exact value, including the derived constants (`MAX_OD_CELLS`, `MAX_DISCLOSURES`, `MAX_COMPARISON_PARTICIPANTS`, `MAX_DELTAS`, `MAX_MISMATCHES`, `MAX_EPOCH_SECONDS`) computed from their source constants, `MIN_SIGNAL_CYCLE_SECONDS`/`MAX_SIGNAL_CYCLE_SECONDS`, `PROJECT_DELETION_RECORD_RETENTION_SECONDS` and `MAX_EVALUATION_REPORTS_PAGE`. Export `BOUNDS` and the `BoundName` type.
    - `SIMULATED`, `SYNTHETIC_DEMAND`, `DATA_LABELS`, `SYNTHETIC_DEMAND_LIMITATION` (exact `en-US` text from the design), and `SERVICE_REGION_BBOX_WGS84 = [-117.13, 32.27, -116.55, 32.58]`.
    - _Requirements: 2.5, 10.10, 15.4, 20.1, 20.6, 20.7, 20.8, 24.3, 24.4_

  - [x] 2.2 Implement `demand/vehicle-class.ts` and the `VTYPE_DEFAULTS` snapshot
    - `VEHICLE_CLASSES` in 24.2 order, `RENDERED_VEHICLE_TYPES = [...VEHICLE_CLASSES, 'bus']`, `VTYPE_DEFAULTS` version `1.0.0` with the design table values. Check the values against the SUMO vClass defaults of the pinned SUMO version and note any difference in the PR.
    - Commit `fixtures/vtype-defaults.snapshot.json` and a test that fails when any value differs from the snapshot while `version` is unchanged, and that asserts no `bus` key exists.
    - _Requirements: 12.9, 24.2, 24.23, 24.24, 24.55_

  - [x] 2.3 Implement the primitives under `src/primitives/`
    - `bounded.ts`: `boundedString`, `boundedArray`, `boundedInt`, `boundedNumber` (finite only), each attaching `.meta({ 'x-simtj-bound': name })`. Only the type floors 0, 1 and 2 may be literal.
    - `ids.ts`: `ID_PATTERNS` for all 14 prefixes, `VersionIdSchema` with RF-27, `SumoIdSchema`, `CandidateIdSchema`, `UuidSchema`, `IdempotencyKeySchema`, `scenarioVersionSortKey`, `compareVersionIds`. Portable regex constructs only.
    - `time.ts`: `UtcTimestampSchema` and `utcTimestampToEpochMillis` using days-from-civil integer arithmetic, with no `Date` (DC-17). `checksum.ts`: `Sha256ChecksumSchema`.
    - `geo.ts`: `PositionSchema`, `PolygonSchema` (RF-11), `AxisAlignedBoxSchema` (RF-11b, field code `NOT_A_BOX`), `BboxWgs84Schema` (RF-11c).
    - `schema-version.ts`: `CURRENT_SCHEMA_VERSION`, `schemaVersionField(contract)` building the reader pattern, `isReadable`.
    - _Requirements: 1.7, 2.1, 2.2, 2.3, 2.4, 2.6, 2.7, 18.1, 18.2, 19.1, 19.2, 19.4, 19.5, 19.7, 20.2, 20.3, 24.41, 26.10_

  - [x] 2.4 Implement canonical JSON and the Python time helpers
    - `src/canonical-json.ts`: `canonicalJson` (JCS through `canonicalize`) and `sha256Hex` (`node:crypto`).
    - `python/src/simtj_contracts/canonical_json.py` (JCS through `rfc8785`) and `helpers.py` with `utc_timestamp_to_epoch_millis` using the same integer arithmetic as TS, raising `ContractValidationError` on a malformed string.
    - _Requirements: 17.5, 21.2, 26.10, 26.11; design DC-17_

  - [x] 2.5 Write unit tests for the primitives and helpers in both languages
    - `utcTimestampToEpochMillis` / `utc_timestamp_to_epoch_millis` on fixed values: `1970-01-01T00:00:00Z`, `1970-01-01T00:00:00.999Z`, a pre-1970 date, `9999-12-31T23:59:59.999Z`, and a date the pattern accepts but the calendar does not (R-07), with identical results in both languages.
    - `scenarioVersionSortKey('v000001') === 'VERSION#v000001'`, `compareVersionIds` ordering, `isReadable` examples, `v000000` rejected.
    - `time.ts` and `helpers.py` import no clock or environment module.
    - _Requirements: 1.7, 18.3, 19.2, 19.7, 26.10_

- [x] 3. Validation adapter, error envelope and fixture runners
  - [x] 3.1 Implement `errors/codes.ts` and `errors/envelope.ts`
    - `ERROR_CODES` with all 43 codes, `ERROR_CODE_TABLE` with the HTTP status and `retryable` of each row of the design table, `FIELD_ERROR_CODES` (15 codes, all `retryable: false`), `SCHEMA_ISSUE_CODES`.
    - `FieldErrorSchema` and `ErrorEnvelopeSchema` (strict; `message` and `fieldErrors` bounded; `fieldErrors[].code` accepts `ERROR_CODES ∪ FIELD_ERROR_CODES ∪ SCHEMA_ISSUE_CODES`) with RF-15.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.7, 6.8, 6.9, 6.10, 24.45, 24.46, 24.47_

  - [x] 3.2 Implement the TypeScript adapter, registry and `parseContract`
    - `errors/adapter.ts`: `toContractIssues` implementing the path-normalization table (unrecognized keys, missing keys, discriminator failures, `~0`/`~1` escaping), the `FIELD_CODE_RULES` table (`OD_BUS_NOT_ALLOWED`, `TOO_MANY_ZONES`, schema issue codes), `reportInput: true`, and the `INVARIANT_VIOLATED` fallback. `toErrorEnvelope` sets `retryable` from the table. Field error messages come from fixed templates and never contain the rejected input.
    - `registry.ts` (`CONTRACTS`: name → schema, kind, current version) and `validate.ts` (`parseContract`). A well-formed but unreadable `schemaVersion` returns only `UNSUPPORTED_SCHEMA_VERSION` at `/schemaVersion`; a malformed one returns `VALIDATION_ERROR`. Refinement `topCode` (for example `CONFLICTING_OPERATIONS`) becomes the top-level code.
    - Register `ErrorEnvelope` as the first Contract and export everything from `src/index.ts`.
    - _Requirements: 1.3, 1.4, 6.6, 18.4_

  - [x] 3.3 Implement the Python adapter in `validation.py`
    - `load_json` with JS number semantics (integral literal below 2^53 becomes `int`), `parse_contract`, `to_wire` (`by_alias`, `exclude_unset`, `mode="json"`), `to_contract_issues` with the same normalization table (including removal of the discriminator tag segment from Pydantic `loc`), `to_error_envelope`, `ContractValidationError`, and `ParseResult`.
    - `refinements.py` skeleton holding RF-15, and the `models.py` public-subclass pattern that raises one `ValidationError.from_exception_data` with every issue. Override `model_validate_json` on public models to route through `load_json` (R-11).
    - _Requirements: 1.5, 1.6, 6.6, 16.4, 16.5_

  - [x] 3.4 Implement the fixture runners and exported fixture paths
    - `CONTRACT_FIXTURES_DIR` (TS, from `import.meta.url`) and `FIXTURES_DIR` (Python).
    - `src/fixtures.test.ts` and `python/src/simtj_contracts/test_fixtures.py`, both parameterized over a directory listing of `valid/<contract>/<version|unversioned>/` and `invalid/<contract>/`. Valid fixtures must parse; invalid fixtures must fail with the expected `code`, the expected path set (compared as sets) and any `fieldCodes`. Retained versions under `valid/<contract>/<version>/` are read by the current reader.
    - `ErrorEnvelope` fixtures: valid envelopes including `project-has-active-runs.json` and `project-deletion-failed.json`; invalid envelopes with `stack`, `cause`, `exception`, a `retryable` mismatch for each of the two deletion codes, an over-long `message` and too many `fieldErrors`.
    - _Requirements: 6.5, 6.10, 17.2, 17.3, 17.4, 18.6_

- [x] 4. Generation pipeline
  - [x] 4.1 Implement `tools/json-schema.ts`
    - `z.toJSONSchema` with target `draft-2020-12`: one `schema/<Name>.schema.json` per registered Contract and `schema/_bundle.schema.json` with every Contract under `$defs`. Emit `discriminator: { propertyName }` on the operation, `RunEvent` and disclosure unions; strip `format: date-time` from timestamps.
    - Sorted keys, LF endings, trailing newline, no timestamps.
    - Fail with `GEN-SCHEMA <Contract>`, `GEN-BOUND <schema path>: <reason> (Requirement 20.2)` when a `maxLength`, `maxItems`, `maximum` or `exclusiveMaximum` lacks a matching `x-simtj-bound`, and `GEN-REGEX <schema path>: <construct>` for a non-portable pattern.
    - _Requirements: 16.1, 16.2, 16.3, 20.2, 20.3_

  - [x] 4.2 Implement `tools/python-constants.ts` and `tools/bound-fixtures.ts`
    - `_generated/constants.py`: every constant listed in design "Python constants generation", as literal `tuple` and `MappingProxyType` values in TS declaration order. Python modules import these and never redefine them.
    - `invalid/<contract>/bound-<CONSTANT>.json` plus `.expected.json`: one per bound, each exceeding the bound by exactly one element or character with no other defect. Skip the constants that bound no field (`MIN_SIGNAL_CYCLE_SECONDS`, `MAX_SIGNAL_CYCLE_SECONDS`, `PROJECT_DELETION_RECORD_RETENTION_SECONDS`).
    - _Requirements: 20.1, 20.4, 20.5, 20.6, 20.8_

  - [x] 4.3 Implement `tools/generate.ts` and run the first full build
    - Fixed order: JSON Schema, Python constants, bound fixtures, Pydantic models (spawn `uv run --frozen datamodel-codegen` on `_bundle.schema.json` into `_generated/models.py`), then `uv run --frozen ruff format` on both generated Python files. Parity steps are added in task 16.
    - `--out <dir>` writes under `<dir>`. Every run writes to a temporary directory and moves files in only when every step succeeded. A missing `uv` or stale `uv.lock` exits 2 with `GEN-ENV: uv unavailable or lockfile out of date`, printing the command but no environment values.
    - If the pinned generator ignores the discriminator keyword, override the union aliases in `models.py` with `Annotated[Union[...], Field(discriminator="type")]` (R-02).
    - Run `pnpm --filter @simtj/contracts build`, add the public `ErrorEnvelope` model, and commit the outputs.
    - Verify: running `build` twice leaves `git status --porcelain` empty, and `uv run ruff format --check .` and `uv run ruff check .` exit 0.
    - _Requirements: 16.1, 16.2, 16.4, 16.5_

  - [x] 4.4 Write the adapter mapping and error table unit tests
    - TS and Python: a list of every native Zod issue code and Pydantic error type the pinned versions can emit, asserting none falls to `INVARIANT_VIOLATED` by accident.
    - The error code table rows for 6.3, 6.8 and 6.10 equal the criterion values, and `ERROR_CODES` contains both codes of 6.9. Field error messages never contain the rejected input.
    - _Requirements: 6.3, 6.6, 6.8, 6.9, 6.10_

  - [x] 4.5 Write the schema-walk tests
    - Over `schema/*.schema.json`: draft 2020-12 declared; `additionalProperties: false` on every object node; `maxLength` on every string and `maxItems` on every array; every bound carries a matching `x-simtj-bound`; every pattern is portable; every property name is camelCase; no field named `x`, `y`, `sumoX`, `sumoY` or `*LocalXY`; `versionId` only inside `ScenarioVersion`; `correlationId` required on every Contract listed in 6.7.
    - Python: every generated model sets `extra="forbid"` and `populate_by_name=True` and aliases every snake_case attribute to its Wire_Name.
    - These tests walk whatever is registered, so they cover each family as it is added.
    - _Requirements: 1.2, 1.5, 2.7, 6.7, 16.3, 16.4, 19.3, 20.2, 20.3_

  - [x] 4.6 Add the String_Length fixtures and pin Zod's counting unit (DC-21)
    - No new validator in either language. Zod 4.6.7 `$ZodCheckMinLength` / `$ZodCheckMaxLength` count code points through `util.codePointLength`, and Pydantic `min_length` / `max_length` count Python `str` code points, so both already agree with the generated JSON Schema. `_base.py` gains no length check and `generate.ts` gains no `minLength` `GEN-BOUND` guard.
    - Hand-written fixtures on `ErrorEnvelope.message`, tagged `criteria: ["20.9", "20.11"]` and `refinements: []`, with U+1F6A6 written as the `\ud83d\udea6` escape pair so the file stays ASCII: `valid/error-envelope/unversioned/message-non-bmp-at-limit.json` (499 ASCII characters plus 🚦, String_Length 500) and `invalid/error-envelope/message-non-bmp-over-limit.json` (500 ASCII characters plus 🚦, String_Length 501) with `.expected.json` `VALIDATION_ERROR`, `/message` → `TOO_LONG`.
    - TS example test pinning Zod's counting unit: a string of 300 🚦 (String_Length 300, UTF-16 length 600) is accepted by `z.string().max(500)`, and 500 ASCII characters plus 🚦 is rejected. If a Zod upgrade changes the unit, this test fails.
    - Python example test that `len` semantics agree: `len` of the 300 🚦 string is 300, of 500 ASCII plus 🚦 is 501, and a lone surrogate (`"\ud83d"`) counts as 1, matching `[...s].length` in JavaScript.
    - Verify: `pnpm --filter @simtj/contracts build` leaves the bound fixtures unchanged, and the contract tests in both languages exit 0.
    - _Requirements: 20.9, 20.11; design DC-21_

  - [x] 4.7 Write property test for String_Length bounds (TypeScript)
    - **Property 57: String length bounds count Unicode code points (TypeScript)**
    - **Validates: Requirements 20.9, 20.10**
    - TS, over the unpatterned string nodes with `minLength` or `maxLength` found by the schema walk over the generated JSON Schema, with each field's bound fixture seed and `s` built from ASCII, other BMP, non-BMP characters and lone surrogates, String_Length concentrated on `bound - 2` to `bound + 2`, including strings whose UTF-16 length is over the bound while their code point count is within it. Reference predicate `[...s].length`. On reject, the only field error is at the field's pointer with `TOO_SHORT` or `TOO_LONG`.

  - [x] 4.8 Write property test for String_Length bounds (Python)
    - **Property 58: String length bounds count Unicode code points (Python)**
    - **Validates: Requirements 20.9, 20.10**
    - Python, over the same field set read from the committed `schema/`, with Hypothesis drawing the field and the string under the rules of Property 57. Reference predicate: accept exactly when `s` contains no surrogate code point (U+D800 to U+DFFF, which in a Python `str` is always unpaired, because `load_json` joins an escaped pair into one code point) and `min ≤ len(s) ≤ max`. A string with an unpaired surrogate is rejected with only `INVALID_TYPE` at the field's pointer, at any length (20.12, DC-24); any other reject has only `TOO_SHORT` or `TOO_LONG` there. The test reads only committed files, never TS source.

  - [x] 4.9 Record DC-22 in code and add the missing tuple regression tests
    - Check that the `ContractModel` docstring states why the list-to-tuple `mode="before"` validator exists (strict Pydantic rejects a JSON list for `tuple[...]`; only the container changes; a wrong length or shape passes through unchanged), and that the `[tool.datamodel-codegen]` comments in `python/pyproject.toml` give the reason for `collapse-root-models`, `use-type-alias`, `use-missing-sentinel` with `target-pydantic-version = "2.14"`, `formatters = ["builtin"]` and `skip-root-model` against the pinned 0.87.0. Add whatever is missing.
    - Check that `generate.ts` fails when a discriminated union in the bundle comes out without `Field(discriminator=…)` (R-02), with a unit test.
    - Add any regression test not yet present: a `Position`-like `tuple` field accepted from a JSON list through `parse_contract`, a list of the wrong length rejected with Pydantic's usual error at the field's path, a `list` field left as a list, and an explicit `null` for an optional field rejected at that field.
    - _Requirements: 16.4, 16.5; design DC-22, R-02_

  - [x] 4.10 Implement bound fixture recipes (DC-23)
    - `tools/bound-fixtures.ts`: the tooling constant `MAX_COMMITTED_FIXTURE_BYTES = 262144`, not a Contract_Constant, so it is not in `BOUNDS`, `constants.py` or `py/constants.json`. When a serialized bound fixture exceeds it, write `bound-<CONSTANT>.recipe.json` (`recipeVersion`, `contract`, inline `seed`, `pointer`, `bound`, `growth`, `targetSize`, `sha256` over `canonicalJson` of the materialized document) and the usual `.expected.json` in place of `bound-<CONSTANT>.json`. Run the single-defect check on the materialized document.
    - Growth rule registry in `src/tools/growth-rules.ts` and `simtj_contracts/fixtures.py`: `pad-ascii`, `repeat-last-item`, `distinct-ids` (`params.idPointer`, ID `<prefix><n>` with `n` the zero-padded item index) and `append-frames` (`params.stepSeconds`, last frame copied with its time increased). Materialization is pure: no random source, clock or file other than the recipe.
    - Both fixture runners treat a recipe as one invalid fixture: materialize it, check its SHA-256, then run the normal invalid assertions, without writing the document to disk. The 20.5 coverage test counts a recipe as the bound fixture of its constant. `check:generated` group 2 compares `bound-*.recipe.json` like `bound-*.json`.
    - Failures: `GEN-RECIPE <contract> <CONSTANT>: unknown growth rule <name>` and `GEN-RECIPE <contract> <CONSTANT>: extra defect at <path>` exit 1 and write nothing; the runners fail with `RECIPE-HASH <path>: expected <sha256>, got <sha256>` and `RECIPE-RULE <path>: unknown growth rule <name>`.
    - Unit tests in both languages, on a test-local large Contract because `TrajectoryChunk` is not registered until task 10.3: a fixture over the limit becomes a recipe and one under it stays a document; each growth rule gives the same canonical bytes in both languages on a small `targetSize`; a recipe with one changed seed value fails with `RECIPE-HASH`; an unknown rule fails with `GEN-RECIPE` in TS and `RECIPE-RULE` in Python; a rule that adds a second defect fails with `GEN-RECIPE … extra defect`.
    - Verify: `pnpm --filter @simtj/contracts build` produces no recipe for the current registry, and `check:generated` exits 0.
    - _Requirements: 17.2, 17.3, 20.5; design DC-23_

  - [x] 4.12 Reject non-well-formed strings in both languages and collapse short-tuple errors (DC-24, DC-22)
    - TS: add a shared `wellFormed()` wrapper in `src/primitives/` that applies `String.prototype.isWellFormed()` to a string schema as its first check, aborting on failure so it is the only issue for that value, with a fixed message template that never echoes the input. Apply it to every string primitive: `boundedString`, every `ID_PATTERNS` schema, `VersionIdSchema`, `SumoIdSchema`, `CandidateIdSchema`, `UuidSchema`, `IdempotencyKeySchema`, `UtcTimestampSchema`, `Sha256ChecksumSchema`, `Email`, the JSON pointer and S3 key strings, the `schemaVersionField` string and any other `z.string()` the registry reaches. Extend the schema-walk test (4.5) or add a unit test that fails when a registered string node is built without the wrapper. In `errors/adapter.ts` map the failure to `INVALID_TYPE` at the field's pointer, and nothing else at that path.
    - Python: add a `@model_validator(mode="before")` to `ContractModel` that walks the raw input of each string-typed field (including list items, tuple items and dict values, but not into nested models, which run their own validator), collects every value containing a surrogate code point, and raises them together as `PydanticCustomError("string_not_well_formed", …)` at each value's `loc`. Map both `string_not_well_formed` and pydantic's own `string_unicode` to `INVALID_TYPE` in `to_contract_issues`. Before relying on `string_unicode` for any field, check every string kind the generated models contain (length-bounded, pattern-constrained, `Literal`/enum, discriminator tag, dict key, nullable and optional) against the pinned Pydantic and record which ones need the before-validator; where both could fire, the result is still one `INVALID_TYPE` at the path, never a second `TOO_LONG`, `TOO_SHORT`, `INVALID_FORMAT` or `INVALID_ENUM` issue. Document the reason in the `ContractModel` docstring.
    - Fixture: `invalid/error-envelope/message-lone-surrogate.json`, a `message` within `MAX_MESSAGE_LENGTH` holding a lone `\ud83d` escape so the file stays ASCII, with `.expected.json` `VALIDATION_ERROR`, `/message` → `INVALID_TYPE`, tagged `criteria: ["20.12"]` and `refinements: []`. Exclude non-well-formed strings from the parity corpora and Hypothesis strategies outside Property 58, because `rfc8785` and `canonicalize` cannot serialize them.
    - Python adapter (DC-22): when Pydantic reports `missing` at integer indices under a field whose annotation is a `tuple[...]`, collapse those issues into one `TOO_FEW_ITEMS` at the tuple's path, matching Zod's single `too_small` issue. A tuple that is too long keeps `TOO_MANY_ITEMS` at the tuple's path.
    - Regression tests in both languages: a one-element `Position` gives exactly one `TOO_FEW_ITEMS` at the position's pointer, an empty `Position` the same, a three-element `Position` gives `TOO_MANY_ITEMS`, and a lone surrogate in an ID, a timestamp, a checksum, an enum field and a bounded free-text field each give only `INVALID_TYPE` at that field, including when the string is also over its length bound. Update the 4.9 wrong-length tuple test to expect `TOO_FEW_ITEMS`.
    - Update the Property 57 test (4.7) and the Property 58 test (4.8) to the predicate of DC-24: accept exactly when the string is a Well_Formed_String and `min ≤ String_Length ≤ max`; reject a non-well-formed string with only `INVALID_TYPE` at the field's pointer, at any length. In TS the well-formedness test is `s.isWellFormed()` and String_Length is `[...s].length`; in Python it is "no code point in U+D800 to U+DFFF" and `len(s)`. Both generators keep drawing lone surrogates. Make both properties pass.
    - Verify: `pnpm --filter @simtj/contracts build` leaves the bound fixtures unchanged, and `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python`, `pnpm --filter @simtj/contracts typecheck` and `pnpm --filter @simtj/contracts lint` exit 0.
    - _Requirements: 20.10, 20.12; design DC-22, DC-24_

  - [x] 4.11 Checkpoint: String_Length, DC-22 and recipes
    - Run `pnpm --filter @simtj/contracts build` twice (then `git status --porcelain` is empty), `pnpm --filter @simtj/contracts check:generated`, `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `uv run ruff check .` and `uv run ruff format --check .`. Ensure all pass, and ask the user if questions arise.

- [x] 5. Checkpoint: pipeline end to end
  - Run `pnpm --filter @simtj/contracts build` twice (then `git status --porcelain` is empty), `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python`, `pnpm lint`, `pnpm typecheck` and `uv run ruff check .`. Ensure all pass, and ask the user if questions arise.

- [x] 6. Access control (Requirement 23)
  - [x] 6.1 Implement roles, permissions, `authorize` and `resolveRole` in both languages
    - `access/roles.ts`, `permissions.ts`, `authorize.ts`: `ROLES`, `ROLE_RANK`, `PERMISSIONS` (22 values in 23.3 order), `PERMISSION_KIND`, `PERMISSION_MATRIX` per the design table (DC-8 for the two `admin.*` permissions), `AUTHZ_REASON_ERROR_CODE`, `authorize` with the five-step decision order, and `resolveRole`.
    - `python/src/simtj_contracts/authz.py`: `authorize` and `resolve_role` reading the generated constants.
    - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 23.10, 23.11, 23.12, 23.13, 23.14, 23.15, 23.16, 23.17, 23.18, 23.19_

  - [x] 6.2 Add the membership, allowlist and member-view Contracts
    - Apply the contract-family checklist to `ProjectMembership` (document), `AllowlistUser`, `CreateAllowlistUserRequest`, `ChangeRoleRequest`, `ProjectMemberView` (nullable `email`, `displayName`, `role` as required keys) and `ProjectMemberListResponse` (`nextCursor` bounded by `MAX_CURSOR_LENGTH`), with the `Email` primitive and RF-26.
    - Invalid fixtures: `ProjectMembership` with `role`, `email`, `displayName`; uppercase email, over-long email and over-long local part at `/email`; unknown `role` at `/role`; `ProjectMemberView` with an omitted nullable key.
    - _Requirements: 1.1, 23.8, 23.9, 23.24, 23.25, 23.26, 23.27, 23.28, 23.29, 23.30, 23.31, 23.32, 23.33_

  - [x] 6.3 Write unit tests for access control in both languages
    - The matrix equals the design table and the matrix in `docs/ACCESS_CONTROL.md` (parsed from the doc). `AUTHZ_REASON_ERROR_CODE` values. One happy path and one denial with its documented reason for `authorize` and `resolveRole`, in TS and Python.
    - `access/` and `authz.py` import no I/O, clock or environment module (no `node:fs`, `process.env`, `Date`; no `os`, `time`, `datetime.now`).
    - _Requirements: 23.6, 23.16, 23.19_

  - [x] 6.4 Write property test for `authorize`
    - **Property 29: `authorize` follows the decision rules (exhaustive)**
    - **Validates: Requirements 23.11, 23.12, 23.13, 23.14, 23.15**
    - TS, all 440 inputs against reference rules written independently in the test.

  - [x] 6.5 Write property test for `resolveRole`
    - **Property 30: `resolveRole` returns the highest recognized role (exhaustive)**
    - **Validates: Requirements 23.17, 23.18**
    - TS, all 32 subsets with and without one unrecognized group name, in generated orders.

  - [x] 6.6 Write property test for role monotonicity
    - **Property 32: Higher roles are never denied what lower roles are allowed (exhaustive)**
    - **Validates: Requirements 23.22**

  - [x] 6.7 Write property test for the 3D Player write invariant
    - **Property 33: The 3D Player never gets a write (exhaustive)**
    - **Validates: Requirements 23.23**

  - [x] 6.8 Write property test for schema version compatibility
    - **Property 23: Schema version compatibility**
    - **Validates: Requirements 18.3, 18.4**
    - TS, over `isReadable` and over `parseContract('ProjectMembership', …)` with a well-formed unreadable version: only `UNSUPPORTED_SCHEMA_VERSION` at `/schemaVersion`.

- [x] 7. Project, study area and network manifests (Requirements 2, 3, 9, 26.12, 26.13)
  - [x] 7.1 Add the `Project`, `CreateProjectRequest` and `StudyArea` Contracts
    - Apply the contract-family checklist. `Project` has optional `deleting` with no default (DC-18); export `isProjectDeleting` (TS) and `is_project_deleting` (Python `helpers.py`). `CreateProjectRequest` holds only `name`.
    - `StudyArea` with an `AxisAlignedBox` boundary (DC-4), status values `PENDING`, `PREPARING`, `VALIDATING`, `READY`, `FAILED` (DC-5), and RF-12 (service region, bbox equals extent, `networkRevisionId` iff `READY`, `failure` iff `FAILED`).
    - Fixtures include `deleting-true`, `deleting-false`, a project without `deleting`, `deleting-string`, `CreateProjectRequest` with `createdBy`, `role`, `status` or `deleting`, and a study area outside the service region.
    - _Requirements: 1.1, 1.8, 2.5, 9.1, 9.2, 26.12, 26.13_

  - [x] 7.2 Add the `NetworkRevisionManifest`, `ArtifactEntry` and `NetworkIdIndex` Contracts
    - Apply the contract-family checklist, with RF-28 (unique `artifacts[].s3Key`), `license` fixed to `ODbL-1.0`, `idMappingS3Key` and `idMappingChecksum`, and the eight artifact roles of the design.
    - _Requirements: 1.1, 3.2, 3.7, 9.3, 9.4_

  - [x] 7.3 Write unit tests for project helpers
    - `isProjectDeleting` / `is_project_deleting` return false for an absent `deleting`, and a parsed `Project` without `deleting` serializes without it in both languages.
    - _Requirements: 26.12_

  - [x] 7.4 Write property test for swapped coordinates
    - **Property 8: Swapped Tijuana coordinates are rejected**
    - **Validates: Requirements 2.5**

- [x] 8. Zones and demand (Requirement 24)
  - [x] 8.1 Add the zone Contracts
    - Apply the contract-family checklist to `Zone`, `ZoneInput` (via `.omit` of the source and sink lists, kept strict), `CreateZoneSetRequest`, `ZoneSet` and `ZoneSetManifest`, with RF-16, RF-17, RF-18, RF-28 and the `TOO_MANY_ZONES` field code rule on the `features` array.
    - _Requirements: 24.1, 24.5, 24.6, 24.7, 24.8, 24.9, 24.10, 24.11, 24.12, 24.13_

  - [x] 8.2 Add the demand input Contracts
    - Apply the contract-family checklist to `TrafficInput`, `OdCell`, `OdMatrix`, `TimeProfile`, `CreateDemandBuildRequest`, `DemandRequest` (document, DC-9), `DemandSwitch` and `DemandSwitchRequest`, with RF-19, RF-20, RF-21, RF-23 and the `OD_BUS_NOT_ALLOWED` field code rule and message.
    - Invalid fixtures include each forbidden `CreateDemandBuildRequest` field (`projectId`, `networkRevisionId`, `demandRevisionId`, `status`, `synthetic`, `vTypes`).
    - _Requirements: 24.1, 24.14, 24.15, 24.16, 24.17, 24.18, 24.19, 24.20, 24.21, 24.22, 24.29, 24.30, 24.31_

  - [x] 8.3 Add the `DemandBuild` and `DemandRevisionManifest` Contracts
    - Apply the contract-family checklist. `DemandBuild` with RF-22, RF-15 on `failure` and the optional `failure.details` (DC-10). `DemandRevisionManifest` with `synthetic: true`, `dataLabel: "SYNTHETIC_DEMAND"`, `assumptions`, `routability`, `provenance`, the `PerClassCounts` strict object, RF-25 and RF-28.
    - _Requirements: 1.1, 9.5, 9.6, 24.25, 24.26, 24.27, 24.28, 24.33, 24.34, 24.35, 24.36, 24.37, 24.38, 24.39, 24.40_

  - [x] 8.4 Add the shared demand draft fixtures
    - `fixtures/demand-drafts/<case>/request.json`, `zone-set.json`, `expected.json` for every case in the design table, with the fixed builder-layer paths.
    - `od-bus` builder layer is top-level `OD_BUS_NOT_ALLOWED` with field code `OD_BUS_NOT_ALLOWED` at `/odMatrix/0/vehicleClass` (schema layer unchanged); add `od-bus-mixed` (bus cell plus a negative `vehiclesPerHour`, `VALIDATION_ERROR` with both field errors at both layers) and `slice-not-minute-aligned` (schema accepted, builder `VALIDATION_ERROR` at `/timeProfile`).
    - `DEMAND_DRAFT_FIXTURES_DIR` in `demand/fixtures-path.ts` and in Python `fixtures.py`.
    - TS and Python tests: every `ZoneSet` is accepted, and each request is accepted or rejected at the schema layer exactly as its `expected.json` states; every `expected.json` `builder` value matches one of the three design forms.
    - _Requirements: 24.49, 24.50, 24.51, 24.52, 24.58, 24.59, 24.60_

  - [x] 8.5 Write property test for zone kind rules
    - **Property 34: Zone kind rules**
    - **Validates: Requirements 24.7, 24.8**

  - [x] 8.6 Write property test for `bus` rejection (TypeScript)
    - **Property 35: `bus` is never an accepted vehicle class (TypeScript)**
    - **Validates: Requirements 24.54, 24.55**

  - [x] 8.7 Write property test for routability counts (TypeScript)
    - **Property 37: Routability counts cannot drop a trip (TypeScript)**
    - **Validates: Requirements 24.57**

- [x] 9. Scenario, patch set, version and reference checker (Requirements 3, 4, 7, 8, 25)
  - [x] 9.1 Add the operation and `PatchSet` Contracts with `operationTargetKey` and `mergeCandidateOperations`
    - `scenario/operations.ts`: the five operation schemas as a union on `type`, with `expectedEdgeRevision` in the Sha256 form and the signal and headway bounds.
    - `scenario/operation-target.ts`: `OPERATION_TARGET_KEY_SEPARATOR`, `operationTargetKey` (exhaustive `switch`, `TypeError` for an unknown type without the operation in the message) and `mergeCandidateOperations`, which returns the same objects in a new array. Python `operation_target.py` mirrors both and raises `ValueError` for an unknown type.
    - Apply the contract-family checklist to `PatchSet` with RF-01, RF-02 (calling `operationTargetKey`, top code `CONFLICTING_OPERATIONS`) and RF-03. Invalid fixtures include an unknown operation `type` per union.
    - _Requirements: 1.1, 3.1, 4.5, 4.6, 4.7, 4.8, 7.1, 7.2, 7.3, 7.4, 7.5, 8.1, 8.2, 8.3, 8.4, 8.5, 25.1, 25.2, 25.3, 25.4_

  - [x] 9.2 Add the `Scenario`, `ScenarioVersion` and `CreateScenarioVersionRequest` Contracts
    - Apply the contract-family checklist. `ScenarioVersion` with the `CreatedBy` union, `status: "READY"` (DC-6), optional `demandSwitch`, RF-04 and RF-24. `checkVersionMatchesPatchSet` in TS and Python (`helpers.py`), network mismatch first, then count mismatch.
    - _Requirements: 1.1, 1.8, 4.1, 4.2, 4.3, 4.4, 4.9, 4.10, 9.7, 19.2, 24.32_

  - [x] 9.3 Implement the Reference_Checker in both languages
    - `network/reference-checker.ts` `checkPatchSetReferences` and Python `reference_checker.py` `check_patch_set_references`, with the field order of the design and JSON Pointer `path` on each `UNKNOWN_REFERENCE`.
    - _Requirements: 3.1, 3.3, 3.4, 3.5_

  - [x] 9.4 Write unit tests for the scenario helpers in both languages
    - Happy path and documented error code for `checkPatchSetReferences` and `checkVersionMatchesPatchSet`.
    - Merge examples: a merged result of 201 operations fails `PatchSet` parsing with `TOO_MANY_ITEMS` at `/operations`, and a source and candidate operation sharing an `opId` on different targets fails with `DUPLICATE` at `/operations/{j}/opId`.
    - `operation-target.ts` and `operation_target.py` import no I/O, clock or environment module.
    - _Requirements: 3.3, 3.4, 4.9, 4.10, 25.4, 25.5_

  - [x] 9.5 Write property test for the Reference_Checker
    - **Property 9: The Reference_Checker reports exactly the unresolved targets**
    - **Validates: Requirements 3.3, 3.4, 3.5**

  - [x] 9.6 Write property test for version and patch set consistency
    - **Property 14: Version and patch set consistency**
    - **Validates: Requirements 4.9, 4.10**

  - [x] 9.7 Write property test for operation target keys
    - **Property 42: Operation target keys identify the target and nothing else**
    - **Validates: Requirements 25.1**

  - [x] 9.8 Write property test for candidate merge (TypeScript)
    - **Property 43: Merging a candidate keeps every candidate operation and replaces only shared targets (TypeScript)**
    - **Validates: Requirements 25.3, 25.4, 25.6**

  - [x] 9.9 Write property test for candidate merge (Python)
    - **Property 44: Merging a candidate keeps every candidate operation and replaces only shared targets (Python)**
    - **Validates: Requirements 25.4, 25.6**
    - Hypothesis, with the operation strategies from `tools/gen_parity.py`; assert identity of the returned model instances.

  - [x] 9.10 Write property test for merge idempotence
    - **Property 45: Merging is idempotent and an empty candidate changes nothing**
    - **Validates: Requirements 25.7**

- [x] 10. Run, results, events and trajectories (Requirements 10, 11, 12)
  - [x] 10.1 Add the run lifecycle, `Run`, `CreateRunRequest`, `ResultManifest` and `RunMetrics` Contracts
    - `run/lifecycle.ts`: `RUN_STATUSES`, `RUN_TRANSITIONS`, `isAllowedTransition`, `FAILURE_CATEGORIES`.
    - Apply the contract-family checklist. `Run` with `createdBy` (DC-7) and RF-07; `ResultManifest` with the `sumoVersion` pattern and RF-08; `RunMetrics` with `D02_METRICS` and `METRIC_UNITS`.
    - _Requirements: 1.1, 1.8, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11_

  - [x] 10.2 Add the `RunEvent` union and `TelemetrySample`
    - Apply the contract-family checklist to the five `RunEvent` members (discriminated on `type`) and `TelemetrySample`, with RF-09. `isNewerEvent` in TS and `is_newer_event` in Python.
    - _Requirements: 1.1, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.9_

  - [x] 10.3 Add the `TrajectoryChunk` Contract
    - Apply the contract-family checklist with the open `vehicleType` pattern and RF-10. Name fixture files `chunk-*.json`, because `.gitignore` blocks `**/trajectories-*.json`.
    - _Requirements: 1.1, 12.1, 12.2, 12.3, 12.4, 12.5, 12.7, 12.8_

  - [x] 10.4 Write size and lifecycle example tests
    - Maximum-size `Project`, `StudyArea`, `Scenario`, `ScenarioVersion` and `Run` each serialize to at most `MAX_METADATA_ITEM_BYTES`.
    - Maximum-size documents of each `RunEvent` member serialize to at most `MAX_MQTT_PAYLOAD_BYTES`; the test prints the measured byte counts as DC-3 evidence.
    - `RUN_TRANSITIONS` equals the expected list.
    - _Requirements: 1.9, 10.2, 11.8_

  - [x] 10.5 Write property test for status-coupled fields
    - **Property 18: Status-coupled fields**
    - **Validates: Requirements 10.3, 10.4, 10.8, 11.6, 24.26, 24.27**

  - [x] 10.6 Write property test for `run.stage` transitions
    - **Property 19: `run.stage` carries only allowed transitions**
    - **Validates: Requirements 11.4**

  - [x] 10.7 Write property test for `isNewerEvent`
    - **Property 20: `isNewerEvent` orders by sequence only**
    - **Validates: Requirements 11.9**

  - [x] 10.8 Write property test for trajectory time defects
    - **Property 21: Trajectory time defects are rejected**
    - **Validates: Requirements 12.3, 12.4**

  - [x] 10.9 Write property test for string format primitives
    - **Property 6: String format primitives match their reference predicates**
    - **Validates: Requirements 1.7, 12.7, 12.8, 19.1, 19.2, 19.4**
    - Covers `UtcTimestampSchema`, every `ID_PATTERNS` schema, `VersionIdSchema`, `SumoIdSchema` and the `vehicleType` schema against reference predicates written in the test.

  - [x] 10.10 Write property test for positions and bounding boxes
    - **Property 7: Positions and bounding boxes follow the coordinate rules**
    - **Validates: Requirements 2.2, 2.4**

- [x] 11. Comparison and AI (Requirements 5, 13, 14, 15)
  - [x] 11.1 Add the `ComparisonResult` Contract
    - `COMPARABILITY_FIELDS`, `COMPARISON_KINDS`, `BETTER_DIRECTION`, `DELTA_OUTCOMES`, `DISCLOSURE_CODES`.
    - Apply the contract-family checklist to `ComparisonResult`, `DeltaEntry`, `ComparisonDisclosure`, `ComparisonLimitation`, `ComparisonProvenanceEntry` and `DemandTotalsEntry`, with RF-05, RF-06 (`DELTA_RELATIVE_TOLERANCE`), RF-29, RF-30, RF-31 and RF-32 (exact sign, `-0` equals 0, DC-15).
    - RF-06 fixtures sit at 0.5× and 2× the tolerance on both sides (R-03); RF-32 fixtures include ±`Number.MIN_VALUE`.
    - _Requirements: 1.1, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13, 5.14, 5.15, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9_

  - [x] 11.2 Add the `PlanningProposal` and `CreatePlanningRequest` Contracts
    - Apply the contract-family checklist, with `PLANNING_GOALS`, `PLANNING_LOCALES`, `requiresUserApproval: true`, candidates using the `PatchSet` operation schemas, and RF-14.
    - _Requirements: 1.1, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9_

  - [x] 11.3 Add the `EvaluationReport` Contract and `checkReportAgainstComparison`
    - Apply the contract-family checklist with `numericDeltasSource: "computed-tool"`, `comparisonKind`, RF-06 on findings and RF-13 (prefix match of `SYNTHETIC_DEMAND_LIMITATION`).
    - `checkReportAgainstComparison` in TS and Python with the DC-14 order (`/comparisonId`, `/comparisonKind`, `/comparable`, then findings) and exact value equality.
    - _Requirements: 1.1, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8_

  - [x] 11.4 Write unit tests for comparison and AI constants and requests
    - `BETTER_DIRECTION`, `COMPARISON_KINDS` and `PLANNING_LOCALES` equal their stated values.
    - `CreatePlanningRequest` without `scenarioId` fails at `/scenarioId`; one fixture each for `projectId`, `createdBy`, `role`, `status`, `requestId` fails as an undeclared property.
    - A maximum-size `ComparisonResult` is built and its byte count printed (R-15).
    - _Requirements: 5.8, 13.7, 14.7, 14.8, 14.9_

  - [x] 11.5 Write property test for operation-order independence
    - **Property 13: Patch set acceptance does not depend on operation order**
    - **Validates: Requirements 4.8, 14.6, 25.2**

  - [x] 11.6 Write property test for comparability coupling
    - **Property 15: Comparability coupling**
    - **Validates: Requirements 5.4, 5.5, 5.6, 5.7, 13.5**

  - [x] 11.7 Write property test for delta arithmetic
    - **Property 16: Delta arithmetic**
    - **Validates: Requirements 13.2, 13.3, 13.4**

  - [x] 11.8 Write property test for better direction and outcome
    - **Property 39: Better direction and outcome follow the metric and the delta sign**
    - **Validates: Requirements 13.7, 13.8, 13.9**

  - [x] 11.9 Write property test for comparison run-list coupling
    - **Property 40: Comparison provenance, disclosures and demand totals are coupled to the run lists**
    - **Validates: Requirements 5.10, 5.13, 5.15**

  - [x] 11.10 Write property test for the report check
    - **Property 22: Report check finds the first difference**
    - **Validates: Requirements 15.5, 15.8**

  - [x] 11.11 Write property test for the synthetic-demand limitation
    - **Property 41: The synthetic-demand limitation is matched by prefix**
    - **Validates: Requirements 15.4**

  - [x] 11.12 Write property test for duplicate keys (TypeScript)
    - **Property 11: Duplicate keys are rejected at the second occurrence (TypeScript)**
    - **Validates: Requirements 4.6, 8.3, 14.5, 24.17, 24.21, 24.56**

- [x] 12. Project deletion record and evaluation report list (Requirements 26, 27)
  - [x] 12.1 Add the `ProjectDeletionRecord` Contract
    - `PROJECT_DELETION_STATUSES` and `projectDeletionExpiresAt` in `project/project-deletion.ts`; `project_deletion_expires_at` in Python `helpers.py`. Both validate their argument and use the DC-17 integer arithmetic; refinements call the internal unchecked variant.
    - Apply the contract-family checklist with `expiresAt` as Epoch_Seconds (0..`MAX_EPOCH_SECONDS`), the strict two-field `failure` with RF-15, RF-33 (three independent checks, DC-20) and RF-34 (epoch-millisecond comparison, not string comparison).
    - Fixtures: every valid and invalid case in the design table "Project deletion and report list fixtures", including one valid fixture per `status` and `deleted.json` with a millisecond `finishedAt`.
    - _Requirements: 26.1, 26.2, 26.3, 26.4, 26.5, 26.6, 26.7, 26.8, 26.9, 26.10, 26.11, 17.9_

  - [x] 12.2 Add the `EvaluationReportSummary` and `EvaluationReportList` Contracts
    - Apply the contract-family checklist, with `goal` as a required nullable key, no `nextCursor`, and RF-35.
    - Fixtures: `with-goal`, `goal-null`, `empty`, `three-items`, `max-items` (50); one undeclared-property fixture each for `createdBy`, `resultS3Key`, `status`, `narrative`, `findings`; `goal-missing`; `request-id-bad-prefix`; `duplicate-request-id`. The generated `bound-MAX_EVALUATION_REPORTS_PAGE.json` has 51 items with distinct `requestId` values.
    - _Requirements: 27.1, 27.2, 27.3, 27.4, 27.5, 27.6, 17.9_

  - [x] 12.3 Write unit tests for the deletion helpers in both languages
    - `projectDeletionExpiresAt` on `deleted.json`'s `finishedAt` equals its `expiresAt`, and on `1970-01-01T00:00:00.999Z` returns exactly `PROJECT_DELETION_RECORD_RETENTION_SECONDS`. A malformed timestamp throws or raises `ContractValidationError` without the value in the message.
    - A maximum-size `ProjectDeletionRecord` is at most `MAX_METADATA_ITEM_BYTES`. `PROJECT_DELETION_RECORD_RETENTION_SECONDS` is 2,592,000 and `MAX_EVALUATION_REPORTS_PAGE` is 50.
    - `project-deletion.ts` and the Python helpers import no clock or environment module.
    - _Requirements: 1.9, 20.8, 26.11_

  - [x] 12.4 Write property test for deletion record status coupling (TypeScript)
    - **Property 49: Deletion record acceptance follows the status coupling (TypeScript)**
    - **Validates: Requirements 26.7, 26.8, 26.9, 26.10, 26.11, 26.18**
    - The reference predicate is written in the test without calling the package's helpers.

  - [x] 12.5 Write property test for deletion record status coupling (Python)
    - **Property 50: Deletion record acceptance follows the status coupling (Python)**
    - **Validates: Requirements 26.7, 26.8, 26.9, 26.10, 26.11, 26.18**
    - Hypothesis, with the candidate strategy from `tools/gen_parity.py` and an independent Python reference predicate.

  - [x] 12.6 Write property test for relabelled deleted records (TypeScript)
    - **Property 53: A deleted record relabelled to another status is rejected (TypeScript)**
    - **Validates: Requirements 26.21**

  - [x] 12.7 Write property test for relabelled deleted records (Python)
    - **Property 54: A deleted record relabelled to another status is rejected (Python)**
    - **Validates: Requirements 26.21**

  - [x] 12.8 Write property test for deletion record and report list round-trip (TypeScript)
    - **Property 55: Deletion records and report lists round-trip (TypeScript)**
    - **Validates: Requirements 26.20, 27.7**

  - [x] 12.9 Write property test for deletion record and report list round-trip (Python)
    - **Property 56: Deletion records and report lists round-trip (Python)**
    - **Validates: Requirements 26.20, 27.7**

  - [x] 12.10 Write property test for `retryable` against the error code table
    - **Property 17: `retryable` always equals the error code table**
    - **Validates: Requirements 6.3, 6.8, 6.10, 24.28, 26.5**
    - TS, over `ErrorEnvelope`, `DemandBuild.failure` and `ProjectDeletionRecord.failure`, drawing codes from the full enum.

- [x] 13. Key builders and run fingerprint (Requirements 21, 22, 24.42 to 24.44, 26.14 to 26.17)
  - [x] 13.1 Implement the Key_Builder in both languages
    - `storage/keys.ts` and Python `keys.py`: one template table, every S3 builder in the design table (including the DC-11 network extras, the zone set, demand build and demand artifact keys, with the `{scenarioVersionId}` parameter of DC-13), `projectDeletionRecordKey`, `projectItemsPartitionValue`, and the prefix constants. Every argument is checked against its pattern and for `/`, `..`, whitespace and control characters; failures throw or raise `KeyBuilderError` naming the argument, without its value.
    - `parseKey` in TS only, over the S3 templates (DC-19).
    - Commit `fixtures/keys/project-deletion-keys.json` with at least 3 `projectId` values, one a string prefix of another.
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.6, 22.7, 24.42, 24.43, 24.44, 26.14, 26.15, 26.16_

  - [x] 13.2 Implement `computeRunFingerprint` in both languages
    - `run/fingerprint.ts` with the strict 8-field `RunFingerprintInputsSchema`, JCS and SHA-256; Python `fingerprint.py` with `rfc8785` and `hashlib`. Invalid input throws or raises `ContractValidationError` before hashing.
    - Commit `fixtures/fingerprint/known-values.json` with at least 3 inputs and their expected values.
    - _Requirements: 21.1, 21.2, 21.5_

  - [x] 13.3 Write unit tests for keys and fingerprint in both languages
    - Chunk indices 1 and 9999 format as `0001` and `9999`; 0 and 10000 fail. The template table contains no `latest`, date or other mutable segment. `fixtures/keys/project-deletion-keys.json` and `fixtures/fingerprint/known-values.json` match in TS and Python. One happy path and one `KeyBuilderError` per language.
    - _Requirements: 21.5, 22.3, 22.4, 22.7, 26.14, 26.15_

  - [x] 13.4 Write property test for fingerprint sensitivity
    - **Property 25: Fingerprint changes when any input changes**
    - **Validates: Requirements 21.4**

  - [x] 13.5 Write property test for Key_Builder argument rejection
    - **Property 26: Key_Builder rejects bad arguments and names them**
    - **Validates: Requirements 22.4, 26.16**

  - [x] 13.6 Write property test for `parseKey`
    - **Property 28: `parseKey` inverts every builder**
    - **Validates: Requirements 22.6, 24.44**

  - [x] 13.7 Write property test for deletion key values (TypeScript)
    - **Property 47: Deletion key values are distinct and strip back to the project ID (TypeScript)**
    - **Validates: Requirements 26.14, 26.15, 26.17**

  - [x] 13.8 Write property test for deletion key values (Python)
    - **Property 48: Deletion key values are distinct and strip back to the project ID (Python)**
    - **Validates: Requirements 26.14, 26.15, 26.17**

- [x] 14. Cross-contract checks
  - [x] 14.1 Write property test for undeclared and missing fields (TypeScript)
    - **Property 1: Undeclared and missing fields are rejected at their path (TypeScript)**
    - **Validates: Requirements 1.3, 1.4, 6.5**
    - Over every name in `CONTRACTS`, using the arbitraries from `@simtj/contracts/testing`.

  - [x] 14.2 Write the fixture coverage tests
    - Every name in `CONTRACTS`, every `RunEvent` member and every operation type has at least one valid fixture.
    - Every RF ID appears in at least one `.expected.json` `refinements` tag; every rejection criterion of Requirements 2 to 15 appears in at least one `criteria` tag; every bound constant has a generated bound fixture; the 24.50 and 24.58 to 24.60 demand draft cases exist.
    - The 17.8 and 17.9 coverage rules hold, including one valid `ProjectDeletionRecord` fixture per `status`.
    - _Requirements: 16.5, 17.1, 17.2, 17.8, 17.9, 20.5, 24.50, 24.58, 24.59, 24.60_

- [x] 15. Checkpoint: every contract family in place
  - Run `pnpm --filter @simtj/contracts build` (then `git status --porcelain` is empty), `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python`, `pnpm lint`, `pnpm typecheck`, `uv run ruff check .` and `uv run ruff format --check .`. Ensure all pass, and ask the user if questions arise.

- [x] 16. Parity artifacts and drift check
  - [x] 16.1 Implement the TypeScript parity writer `tools/parity.ts`
    - Write every `fixtures/parity/ts/*.jsonl.gz` file of the design "Parity artifacts" table: `reference-checker` (200 plus fixture cases), `fingerprint`, `keys` (every builder, including the two DynamoDB key functions), `authorize` (440), `resolve-role` (32), `operation-merge` (at least 200, about half replacing a source operation), `corpus-<Contract>` (200 per Contract), `invalid-paths` (every invalid fixture) and `project-deletion-candidates` (200 from the Property 49 generator).
    - Use `fc.sample` with fixed seeds in the tool, not in tests. Sorted keys, LF, gzip with `mtime` 0 and a fixed level. Wire the step into `generate.ts` after the bound fixtures.
    - _Requirements: 3.6, 17.6, 21.3, 22.5, 23.20, 23.21, 24.53, 25.8, 26.19_

  - [x] 16.2 Implement the Python parity writers `tools/gen_parity.py` and `tools/dump_constants.py`
    - `gen_parity` writes `py/corpus-<Contract>.jsonl.gz` (200 Hypothesis examples per D-14 Contract with `derandomize=True`, `database=None`) and `py/project-deletion-candidates.jsonl.gz` (200 from the Property 50 strategy). `dump_constants` writes `py/constants.json` from the imported package.
    - Wire both into `generate.ts` after the Pydantic models, spawned through `uv run --frozen python -m …`. A failure exits 1 with the last traceback line and the corpus name, leaving committed artifacts untouched.
    - Run `pnpm --filter @simtj/contracts build` and commit `fixtures/parity/`. Record the total compressed size for R-08; shrink corpora to the 200-document minimum if it exceeds 5 MB.
    - _Requirements: 20.4, 24.53, 26.19_

  - [x] 16.3 Implement `check:generated` (`tools/check-generated.ts`)
    - `generate.js --check` regenerates into a temporary directory and compares byte for byte in three groups: `schema/` and `_generated/`; `bound-*.json`; `fixtures/parity/`. Print `DRIFT changed|missing|extra <path>` per file and the `pnpm --filter @simtj/contracts build` hint, exit 1 on any difference, and skip group 3 when group 1 differs. Exit 2 for `GEN-ENV`.
    - Verify: `pnpm --filter @simtj/contracts check:generated` exits 0 on the committed tree.
    - _Requirements: 16.2, 16.6, 16.7_

  - [x] 16.4 Write the constants parity test
    - `src/constants-parity.test.ts` compares every TS constant export with `fixtures/parity/py/constants.json`: Contract_Constants, `COMPARABILITY_FIELDS`, `CURRENT_SCHEMA_VERSION`, `RENDERED_VEHICLE_TYPES`, Role, `ROLE_RANK`, Permission, `PERMISSION_KIND`, `PERMISSION_MATRIX`, `VehicleClass`, `VTYPE_DEFAULTS`, `SYNTHETIC_DEMAND`, `FIELD_ERROR_CODES` and the error code table, with identical names, members, order and values.
    - _Requirements: 5.1, 12.9, 18.2, 20.4, 23.7, 24.48_

  - [x] 16.5 Write property test for undeclared and missing fields (Python)
    - **Property 2: Undeclared and missing fields are rejected at their path (Python)**
    - **Validates: Requirements 1.3, 1.4, 6.5**
    - Hypothesis draws a TS-written corpus document with `sampled_from`, then the node and key.

  - [x] 16.6 Write property test for Python reading TS-written documents
    - **Property 3: Python reads every TS-written document and round-trips it (parity)**
    - **Validates: Requirements 1.6, 12.6, 17.5, 17.6, 24.53**

  - [x] 16.7 Write property test for TypeScript reading Python-written documents
    - **Property 4: TypeScript reads every Python-written document and round-trips it (parity)**
    - **Validates: Requirements 12.6, 17.5, 24.53**

  - [x] 16.8 Write property test for invalid fixture parity
    - **Property 5: Invalid fixtures fail identically in both languages (parity)**
    - **Validates: Requirements 6.6, 17.3, 17.4**

  - [x] 16.9 Write property test for Reference_Checker parity
    - **Property 10: Reference_Checker parity (parity)**
    - **Validates: Requirements 3.6**

  - [x] 16.10 Write property test for duplicate keys (Python)
    - **Property 12: Duplicate keys are rejected at the second occurrence (Python)**
    - **Validates: Requirements 24.56, 4.6, 8.3, 24.21**

  - [x] 16.11 Write property test for fingerprint parity
    - **Property 24: Fingerprint parity (parity)**
    - **Validates: Requirements 21.3**

  - [x] 16.12 Write property test for Key_Builder parity
    - **Property 27: Key_Builder parity (parity)**
    - **Validates: Requirements 22.5, 24.44, 26.16**

  - [x] 16.13 Write property test for authorization parity
    - **Property 31: Authorization parity (exhaustive, parity)**
    - **Validates: Requirements 23.20, 23.21**

  - [x] 16.14 Write property test for `bus` rejection (Python)
    - **Property 36: `bus` is never an accepted vehicle class (Python)**
    - **Validates: Requirements 24.54, 24.55**

  - [x] 16.15 Write property test for routability counts (Python)
    - **Property 38: Routability counts cannot drop a trip (Python)**
    - **Validates: Requirements 24.57**

  - [x] 16.16 Write property test for target key and merge parity
    - **Property 46: Target key and merge parity (parity)**
    - **Validates: Requirements 25.8**

  - [x] 16.17 Write property test for deletion decisions, TS-written
    - **Property 51: Deletion record decisions match, TS-written (parity)**
    - **Validates: Requirements 26.19**

  - [x] 16.18 Write property test for deletion decisions, Python-written
    - **Property 52: Deletion record decisions match, Python-written (parity)**
    - **Validates: Requirements 26.19**

- [x] 17. Documentation and decision records
  - [x] 17.1 Update `docs/DATA_MODEL.md`
    - Apply every item of design "Documentation updates → docs/DATA_MODEL.md": `createdBy`, GSI1 and membership items, `VERSION#v000001`, `scenarioVersionId`, study area statuses (DC-5), the new S3 keys (demand, demand build, zone set, comparison, DC-11 extras), `{scenarioVersionId}` placeholders, the new ID prefixes, `baseNetworkRevisionId` and `1.0.0` in the patch set example, the 8-field JCS fingerprint, and the project deletion item, `deleting` attribute and `PROJECTITEMS#<projectId>` value without naming the GSI.
    - _Requirements: 19.6, 19.7, 19.8, 22.2, 26.14, 26.15_

  - [x] 17.2 Rewrite `docs/CONTRACT_EXAMPLES.md` and commit the examples as fixtures
    - Apply every item of design "Documentation updates → docs/CONTRACT_EXAMPLES.md", commit each example as `valid/<contract>/1.0.0/example-*.json`, and add a test asserting each JSON block in the doc equals its fixture after canonicalization. Run `pnpm --filter @simtj/contracts build` to refresh the parity artifacts.
    - _Requirements: 17.7, 19.8_

  - [x] 17.3 Mark the glossary ambiguities resolved (shared-file task)
    - In `.kiro/steering/glossary.md`, change only the "Known contract ambiguities" items to "Resolved: <form>, recorded in `packages/contracts/DECISIONS.md` and `<Contract>`".
    - `.kiro/steering/**` is a shared path under the serialized-merge rule. Confirm before opening the PR that no other open PR touches `.kiro/steering/**` (A-01).
    - _Requirements: 19.9_

  - [x] 17.4 Write `DECISIONS.md` and complete `CHANGELOG.md`
    - `packages/contracts/DECISIONS.md`: D-04, D-05, `baseNetworkRevisionId` (19.6), `VERSION#v000001` (19.7), the `run.stage` status pair (A-05) and DC-1 to DC-20, each with the losing alternative and the compatibility policy of 18.5.
    - `CHANGELOG.md`: one `1.0.0` entry per document Contract with its reason, and a test that every `CURRENT_SCHEMA_VERSION` value has an entry.
    - _Requirements: 18.5, 18.7, 19.10_

- [x] 18. Gate G1 evidence
  - [x] 18.1 Run the G1 commands twice on a clean clone
    - Fresh `git clone` of the branch into a scratch directory with no `node_modules/`, `.venv/`, `dist/` or caches. Run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm --filter @simtj/contracts build`, `git status --porcelain` (empty), `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python`, `pnpm --filter @simtj/contracts check:generated`, `pnpm lint`, `pnpm typecheck`, `uv run ruff check .` and `uv run ruff format --check .`, with and without `CI=1`. Capture each exit code and summary line.
    - Run the sequence a second time with no file change and confirm `git status --porcelain` is empty.
    - _Requirements: 16.2, 16.7, 17.3, 17.4_

  - [x] 18.2 Run the negative checks in a scratch worktree
    - Use `git worktree add` on a scratch branch. Apply each mutation of design "Negative checks" one at a time, run its command, record the exit code and relevant output, then revert. Commit none of it, and remove the worktree with `git worktree remove`. Do not run `git reset --hard` on the main checkout.
    - _Requirements: 1.3, 13.9, 16.2, 16.5, 16.6, 16.7, 23.6, 25.3, 26.10, 26.11_

  - [x] 18.3 Record the G1 evidence in the PR description
    - Fill in every item of design "G1 evidence": exit codes and summary lines from 18.1, fixture counts per Contract, corpus sizes and the total compressed size of `fixtures/parity/`, the measured maximum `RunEvent` byte counts (DC-3), the measured Zod and Pydantic parse times of a `MAX_FRAMES_PER_TRAJECTORY_CHUNK` chunk with the host stated (R-12), the pinned versions of Zod, `canonicalize`, Pydantic, `rfc8785` and `datamodel-code-generator`, and each negative check from 18.2.
    - Enter only observed values. If a check failed or could not run, say so, with the reason and what unblocks it.
    - _Requirements: 11.8, 16.6, 16.7_

- [x] 19. Gate G1 checkpoint
  - Run `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python` and `pnpm --filter @simtj/contracts check:generated`. Ensure all three exit 0 and the G1 evidence is complete, and ask the user if questions arise.

- [x] 20. Network geometry (Requirement 28, DC-41)
  - [x] 20.1 Add the `NetworkGeometry` Contract in both languages
    - Apply the contract-family checklist. `network/network-geometry.ts` holds the schema, `SUMO_VEHICLE_CLASSES`, `NETWORK_JUNCTION_TYPES`, `CONNECTION_DIRECTIONS` and `CONNECTION_STATES`; the refinements (unique ids, TLS coupling, `signalized`) have the Python twin `check_network_geometry`; add the nine bounds of DC-41 to `constants/bounds.ts` and the seed to `bound-fixture-seeds.ts`.
    - _Requirements: 28.1, 28.2, 28.3, 28.4, 28.5, 28.6, 28.7, 28.8_

  - [x] 20.2 Add the key builder and the manifest role
    - `networkGeometryKey` / `network_geometry_key`, the `networkGeometry` `S3KeyKind` with its `parseKey` round trip, and the optional `networkGeometry` role in `NETWORK_ARTIFACT_ROLES`.
    - _Requirements: 28.9_

  - [x] 20.3 Add fixtures and parity artifacts
    - Valid `empty` and `signalized-junction`, one invalid fixture per criterion 28.2 to 28.7, the generated bound fixtures and the `corpus-NetworkGeometry` parity artifact.
    - _Requirements: 28.10_

  - [x] 20.4 Record DC-41 and the changelog entry
    - `DECISIONS.md` DC-41 (bounds from the measured real network, the unenforced rules, dependents' changes) and the `CHANGELOG.md` entry.
    - _Requirements: 28.8, 28.9_

- [x] 21. Default synthetic demand contracts (Requirement 29, DC-43)
  - [x] 21.1 Add the constants, error codes and shared pieces
    - `constants/default-demand.ts` (`DEFAULT_DEMAND_ASSUMPTIONS_VERSION`, `DEFAULT_DEMAND_SEED`, `DEMAND_ORIGINS`, `SYSTEM_ACTOR_ID`, `ASSUMPTIONS_VERSION_PATTERN`), the two error codes with their table rows, and the Python constants.
    - _Requirements: 29.1, 29.3, 29.7_

  - [x] 21.2 Add `origin`, `assumptionsVersion` and the new Contracts in both languages
    - `demand/default-demand.ts` holds `refineOrigin` (RF-37), `DefaultProfile` (RF-38), `DefaultDemandInputs` (RF-39), `DefaultDemand` (RF-40) and `defaultDemandIdempotencyKey`; the six carriers of criterion 1 gain the optional fields; `StudyArea.defaultDemand` is optional and only valid on a READY study area. Python twins in `refinements.py` and `models.py`.
    - _Requirements: 29.1, 29.2, 29.3, 29.4, 29.5, 29.6, 29.8_

  - [x] 21.3 Add fixtures, seeds and parity artifacts
    - Valid and invalid fixtures per criterion, bound seeds, arbitraries with the `DEFAULT` variant and the regenerated corpora.
    - _Requirements: 29.9, 29.10_

  - [x] 21.4 Record DC-43 and the changelog entry
    - `DECISIONS.md` DC-43 (the system actor, optionality, dependents' changes) and the `CHANGELOG.md` entry.
    - _Requirements: 29.1 to 29.10_

## Notes

- No task is marked optional. `testing.md` forbids optional property tests, and the unit, size and coverage tests are the acceptance evidence for the non-`FOR ALL` criteria and the `testing.md` "three tests per requirement" rule.
- Property language follows each property's title and the design's language list. The design's list of Python properties omits Property 2, whose title says "(Python)", so task 16.5 implements it in Python. Properties 4 and 52 read Python-written artifacts and run in TypeScript.
- Python property tests that draw from TS-written corpora (Properties 2, 12, 36, 38) sit in task 16 because they need the committed parity artifacts. Python properties with their own Hypothesis strategies (44, 48, 50, 54, 56, 58) sit next to their family.
- Tasks 4.6 to 4.11 were added during implementation, after tasks 1 to 5, for A-27 and user decisions 1A, 2Y and 3A (DC-21 to DC-23, Properties 57 and 58). They extend group 4 rather than add a new group, so the numbering of tasks 5 onward is unchanged. Task 4.12 was added later for DC-24 (Well_Formed_String, 20.12) and the DC-22 short-tuple rule. It sits before checkpoint 4.11 in file order and in the dependency graph, so its number does not reflect its order. Properties 57 and 58 walk whatever is registered, so they cover each family as it is added.
- Tasks 1.1, 1.3 and 17.3 change shared files (root workspace manifests, `.kiro/steering/**`). They need `infra-agent` agreement for the root manifests and the serialized-merge check for steering. The whole spec is one contracts PR with no feature code; dependent specs rebase after it merges.
- Cross-spec gaps listed in the design stay out of this PR. Each needs its own contract-change PR.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3"] },
    { "id": 2, "tasks": ["2.1"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["2.3"] },
    { "id": 5, "tasks": ["2.4"] },
    { "id": 6, "tasks": ["2.5", "3.1"] },
    { "id": 7, "tasks": ["3.2"] },
    { "id": 8, "tasks": ["3.3"] },
    { "id": 9, "tasks": ["3.4"] },
    { "id": 10, "tasks": ["4.1"] },
    { "id": 11, "tasks": ["4.2"] },
    { "id": 12, "tasks": ["4.3"] },
    { "id": 13, "tasks": ["4.4", "4.5"] },
    { "id": 14, "tasks": ["4.6"] },
    { "id": 15, "tasks": ["4.7", "4.8", "4.9", "4.10"] },
    { "id": 16, "tasks": ["4.12"] },
    { "id": 17, "tasks": ["4.11"] },
    { "id": 18, "tasks": ["6.1"] },
    { "id": 19, "tasks": ["6.2"] },
    { "id": 20, "tasks": ["6.3", "6.4", "6.5", "6.6", "6.7", "6.8"] },
    { "id": 21, "tasks": ["7.1"] },
    { "id": 22, "tasks": ["7.2"] },
    { "id": 23, "tasks": ["7.3", "7.4"] },
    { "id": 24, "tasks": ["8.1"] },
    { "id": 25, "tasks": ["8.2"] },
    { "id": 26, "tasks": ["8.3"] },
    { "id": 27, "tasks": ["8.4"] },
    { "id": 28, "tasks": ["8.5", "8.6", "8.7"] },
    { "id": 29, "tasks": ["9.1"] },
    { "id": 30, "tasks": ["9.2"] },
    { "id": 31, "tasks": ["9.3"] },
    { "id": 32, "tasks": ["9.4", "9.5", "9.6", "9.7", "9.8", "9.9", "9.10"] },
    { "id": 33, "tasks": ["10.1"] },
    { "id": 34, "tasks": ["10.2"] },
    { "id": 35, "tasks": ["10.3"] },
    { "id": 36, "tasks": ["10.4", "10.5", "10.6", "10.7", "10.8", "10.9", "10.10"] },
    { "id": 37, "tasks": ["11.1"] },
    { "id": 38, "tasks": ["11.2"] },
    { "id": 39, "tasks": ["11.3"] },
    { "id": 40, "tasks": ["11.4", "11.5", "11.6", "11.7", "11.8", "11.9", "11.10", "11.11", "11.12"] },
    { "id": 41, "tasks": ["12.1"] },
    { "id": 42, "tasks": ["12.2"] },
    { "id": 43, "tasks": ["12.3", "12.4", "12.5", "12.6", "12.7", "12.8", "12.9", "12.10"] },
    { "id": 44, "tasks": ["13.1"] },
    { "id": 45, "tasks": ["13.2"] },
    { "id": 46, "tasks": ["13.3", "13.4", "13.5", "13.6", "13.7", "13.8"] },
    { "id": 47, "tasks": ["14.1", "14.2"] },
    { "id": 48, "tasks": ["16.1"] },
    { "id": 49, "tasks": ["16.2"] },
    { "id": 50, "tasks": ["16.3"] },
    { "id": 51, "tasks": ["16.4", "16.5", "16.6", "16.7", "16.8", "16.9", "16.10", "16.11", "16.12", "16.13", "16.14", "16.15", "16.16", "16.17", "16.18"] },
    { "id": 52, "tasks": ["17.1", "17.2", "17.3", "17.4"] },
    { "id": 53, "tasks": ["18.1"] },
    { "id": 54, "tasks": ["18.2"] },
    { "id": 55, "tasks": ["18.3"] },
    { "id": 56, "tasks": ["20.1"] },
    { "id": 57, "tasks": ["20.2", "20.3"] },
    { "id": 58, "tasks": ["20.4"] },
    { "id": 59, "tasks": ["21.1"] },
    { "id": 60, "tasks": ["21.2", "21.3"] },
    { "id": 61, "tasks": ["21.4"] }
  ]
}
```
