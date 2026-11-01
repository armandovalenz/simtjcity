# Design Document: data-contracts

## Overview

`data-contracts` builds `@simtj/contracts` (TypeScript) and `simtj_contracts` (Python): every shape that crosses a boundary in SimTJ City, the pure functions that every enforcement point must agree on, and the evidence that both languages agree. Gate G1 is the output: `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python` and `pnpm --filter @simtj/contracts check:generated` all exit 0, and the ambiguities listed in `glossary.md` are resolved in `packages/contracts/DECISIONS.md`.

The design rests on five mechanisms:

1. **Zod is the only hand-written schema.** Each contract family has one module under `packages/contracts/src/`. Zod 4 `z.toJSONSchema()` produces draft 2020-12 JSON Schema, and `datamodel-code-generator` turns that schema into Pydantic v2 models. Nobody edits generated files.
2. **Refinements are listed once, in both languages.** JSON Schema cannot carry cross-field rules such as delta arithmetic, duplicate `opId` or routability sums. Every rule of this kind has an ID (`RF-nn`), one Zod implementation, one hand-written Python implementation, and at least one invalid fixture.
3. **One validation adapter per language.** `parseContract(name, input)` in TS and `parse_contract(name, data)` in Python return the same top-level code and the same set of JSON Pointer paths. Fixtures and parity tests compare these results, not the native Zod or Pydantic error objects.
4. **Parity artifacts are committed and checked for drift.** Each language writes its generated corpora and function outputs to `fixtures/parity/`. The other language reads them in its normal single-shot test run. `check:generated` regenerates everything into a temporary directory and fails on any byte difference. Cross-language tests therefore never need to start the other runtime from inside a test.
5. **Constants are the only source of numbers.** Every bound is a named constant in `src/constants/bounds.ts`. Zod schemas attach the constant's name to the schema as metadata, and a test walks the generated JSON Schema to prove that every `maxLength`, `maxItems` and numeric bound carries a constant name whose value matches.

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
| DC-2 | Builder failure codes of `synthetic-demand` (A-18) | **Added to `ERROR_CODES` in this PR** with the statuses in "Error code table". `DEMAND_PERSIST_FAILED` is retryable, following `synthetic-demand` Requirement 7 criterion 5, which contradicts the A-18 recommendation that only the timeout is retryable. | Leaving them out blocks `synthetic-demand`, because `DemandBuild.failure.code` only accepts `ErrorEnvelope` codes (24.28). **Requirement 6 criterion 2 lists a closed set, so this needs a one-line amendment to 6.2 that the orchestrator makes.** |
| DC-3 | `MAX_TELEMETRY_VEHICLES` | **200**, not 300. With `vehicleId` at `MAX_SUMO_ID_LENGTH` (128) and full-precision doubles, one telemetry vehicle serializes to about 259 bytes, so 300 vehicles need about 78 KB. That breaks the 65,536-byte limit of 11.8. 200 vehicles fit in about 52 KB. | Keep 300 and add a shorter telemetry-only `vehicleId` bound of 64 characters (about 58 KB). That contradicts 19.4. **Requirements 11.8, 19.4 and 20.1 cannot all hold together, so the user picks one.** The number must be measured by the 11.8 test either way. |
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
    bounds["fixtures/invalid/<contract>/bound-*.json"]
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
2. Generated fixtures (`bound-*.json`).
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
├── DECISIONS.md                 ambiguity decisions (19.10) and DC-1..DC-13
├── CHANGELOG.md                 every schemaVersion change with reason (18.7)
├── src/
│   ├── index.ts                 public barrel (no tools, no testing)
│   ├── constants/
│   │   ├── bounds.ts            Contract_Constants (every numeric bound)
│   │   ├── labels.ts            SIMULATED, SYNTHETIC_DEMAND, DATA_LABELS, SYNTHETIC_DEMAND_LIMITATION
│   │   └── service-region.ts    SERVICE_REGION_BBOX_WGS84
│   ├── primitives/
│   │   ├── bounded.ts           boundedString / boundedArray / boundedInt / boundedNumber (attach bound metadata)
│   │   ├── ids.ts               ID_PATTERNS, id schemas, SumoId, VersionId, Uuid, IdempotencyKey
│   │   ├── time.ts              UtcTimestamp
│   │   ├── checksum.ts          Sha256Checksum
│   │   ├── geo.ts               Position, Polygon, AxisAlignedBox, BboxWgs84
│   │   └── schema-version.ts    CURRENT_SCHEMA_VERSION, schemaVersionField(), isReadable()
│   ├── errors/
│   │   ├── codes.ts             ERROR_CODES, ERROR_CODE_TABLE, FIELD_ERROR_CODES, SCHEMA_ISSUE_CODES
│   │   ├── envelope.ts          ErrorEnvelope, FieldError
│   │   └── adapter.ts           toContractIssues, toErrorEnvelope, FIELD_CODE_RULES
│   ├── access/                  roles.ts, permissions.ts, authorize.ts, membership.ts, allowlist.ts
│   ├── project/                 project.ts, study-area.ts
│   ├── network/                 network-manifest.ts, network-id-index.ts, reference-checker.ts
│   ├── scenario/                operations.ts, patch-set.ts, scenario.ts, scenario-version.ts
│   ├── demand/                  vehicle-class.ts, zones.ts, demand-inputs.ts, demand-build.ts,
│   │                            demand-manifest.ts, fixtures-path.ts
│   ├── run/                     lifecycle.ts, run.ts, result-manifest.ts, fingerprint.ts
│   ├── realtime/                run-event.ts
│   ├── playback/                trajectory-chunk.ts
│   ├── comparison/              comparison-result.ts
│   ├── ai/                      planning-proposal.ts, evaluation-report.ts
│   ├── storage/                 keys.ts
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
        ├── refinements.py       RF-nn checks as pure functions
        ├── validation.py        load_json, parse_contract, to_wire, to_contract_issues
        ├── schema_version.py, keys.py, fingerprint.py, authz.py,
        ├── reference_checker.py, helpers.py, canonical_json.py, fixtures.py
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
| Zod missing key (`invalid_type`, input `undefined`) / Pydantic `missing` | pointer to the missing key, `REQUIRED` |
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

**Public Python models (`models.py`).** Each generated class whose contract has refinements is subclassed under the same name with a `@model_validator(mode="after")`. The validator calls the pure checks in `refinements.py` and raises one `ValidationError` built with `ValidationError.from_exception_data` that holds every issue found, each carrying `path`, `field_code` and optional `top_code` in its context. `simtj_contracts.__init__` re-exports only the public classes, so callers cannot reach a model without its refinements.

### Refinement register

Each row is implemented once in Zod (`.superRefine` on the schema named) and once in `refinements.py`, and has at least one invalid fixture. The issue path is listed so both sides emit the same pointer.

| ID | Contract | Rule | Path / code |
|---|---|---|---|
| RF-01 | PatchSet, PlanningProposal candidate | unique `opId` | `/operations/{j}/opId` of the second occurrence, `DUPLICATE` (4.6) |
| RF-02 | PatchSet, PlanningProposal candidate | at most one direction op per `edgeId`; one `SET_SIGNAL_PHASE` per (`junctionId`, `phaseId`); one transit op per `routeId` | `/operations/{j}` of the second, top code `CONFLICTING_OPERATIONS` (4.8) |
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
| RF-13 | EvaluationReport | `comparable` false ⇒ `findings` empty; `evidenceRunIds` ⊇ {baselineRunId, candidateRunId}; `limitations` contains `SYNTHETIC_DEMAND_LIMITATION`; every `candidateRunId` in `comparisonRunIds` | `/findings`, `/findings/{k}/evidenceRunIds`, `/limitations` (15.2–15.4) |
| RF-14 | PlanningProposal | unique `candidateId`; RF-01 and RF-02 per candidate | `/candidates/{c}/candidateId`, `/candidates/{c}/operations/{j}…` (14.5, 14.6) |
| RF-15 | ErrorEnvelope, DemandBuild.failure, Run.failure | `retryable` = `ERROR_CODE_TABLE[code].retryable` (Run.failure carries no `retryable`, so only the code enum applies) | `/retryable`, `/failure/retryable` (6.3, 24.28) |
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

// ai/evaluation-report.ts (15.5)
export type ReportMismatch = { path: string; reason: 'COMPARISON_ID' | 'COMPARABLE' | 'FINDING_NOT_IN_COMPARISON' | 'VALUE_MISMATCH' };
export function checkReportAgainstComparison(r: EvaluationReport, c: ComparisonResult): ReportMismatch | null;
// findings matched to deltas by (candidateRunId, metric); baseline, candidate, delta, unit must be equal
// (exact equality: the report copies numbers, it does not recompute them); first difference wins

// run/lifecycle.ts (10.2)
export const RUN_TRANSITIONS: ReadonlyArray<readonly [RunStatus, RunStatus]>;
export function isAllowedTransition(from: RunStatus, to: RunStatus): boolean;
```

`RUN_TRANSITIONS` contains the forward chain `CREATED→VALIDATING→QUEUED→PREPARING→RUNNING→FINALIZING→SUCCEEDED`, plus `X→FAILED` and `X→CANCELLED` for every non-terminal X. Terminal states have no outgoing transition.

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

`parseKey(key: string): ParsedKey | null` exists in TS only (22.6). It matches the key against one anchored pattern per kind, built from the same template table as the builders, and returns `{ kind, args }`. No template contains `latest`, a date or any mutable segment (22.7). A test checks the template table for that.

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

`tools/python-constants.ts` writes `_generated/constants.py` from the TS values. That file holds: `BOUNDS` entries as module-level `UPPER_SNAKE` names, `ERROR_CODES`, `ERROR_CODE_TABLE`, `FIELD_ERROR_CODES`, `SCHEMA_ISSUE_CODES`, `FIELD_CODE_RULES`, `ROLES`, `ROLE_RANK`, `PERMISSIONS`, `PERMISSION_KIND`, `PERMISSION_MATRIX`, `AUTHZ_REASON_ERROR_CODE`, `COMPARABILITY_FIELDS`, `D02_METRICS`, `METRIC_UNITS`, `RUN_STATUSES`, `RUN_TRANSITIONS`, `FAILURE_CATEGORIES`, `VEHICLE_CLASSES`, `VTYPE_DEFAULTS`, `RENDERED_VEHICLE_TYPES`, `SYNTHETIC_DEMAND`, `SIMULATED`, `SYNTHETIC_DEMAND_LIMITATION`, `SERVICE_REGION_BBOX_WGS84`, `CURRENT_SCHEMA_VERSION`, `ID_PATTERNS` and the Key_Builder template table. Values are emitted as literal `tuple` and `MappingProxyType` structures in TS declaration order. The Python modules import these constants and never redefine them.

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
| Document (with `schemaVersion`, start `1.0.0`) | `Project`, `StudyArea`, `NetworkRevisionManifest`, `NetworkIdIndex`, `DemandRevisionManifest`, `Scenario`, `ScenarioVersion`, `PatchSet`, `Run`, `ResultManifest`, `RunMetrics`, `RunEvent` (each member), `TrajectoryChunk`, `ComparisonResult`, `PlanningProposal`, `EvaluationReport`, `ProjectMembership`, `ZoneSet`, `ZoneSetManifest`, `DemandRequest`, `DemandBuild` |
| Request (API body, no `schemaVersion`) | `CreateProjectRequest`, `CreateScenarioVersionRequest`, `CreateRunRequest`, `CreateAllowlistUserRequest`, `ChangeRoleRequest`, `CreateZoneSetRequest`, `CreateDemandBuildRequest`, `DemandSwitchRequest` |
| View / response (no `schemaVersion`) | `ErrorEnvelope`, `AllowlistUser` |
| Embedded (no `schemaVersion`) | `TelemetrySample`, `Zone`, `ZoneInput`, `TrafficInput`, `OdCell`, `OdMatrix`, `TimeProfile`, `DemandSwitch`, operation schemas, `ArtifactEntry` |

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
| `MAX_FAILURE_REASONS` / `MAX_REASON_IDS` | 50 / 100 | `StudyArea.failure.reasons` |
| `MAX_CODE_LENGTH` | 64 | open code strings (`run.warning.code`, study area failure codes) |
| `MAX_DELTAS` / `MAX_MISMATCHES` | `MAX_COMPARISON_RUNS × 5` = 20 | `ComparisonResult` |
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

`ERROR_CODE_TABLE: Record<ErrorCode, { http: number; retryable: boolean }>`. Rows 1–18 are 6.2 and 6.3. Rows 19–28 are 24.45 and 24.46. Rows 29–36 are DC-2.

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

Rationale for the statuses the requirements leave open:

- `UNAUTHENTICATED` is not retryable because repeating the same request with the same token cannot succeed. The client refreshes the token first.
- `VERSION_CONFLICT` is not retryable because the client must reload the head version.
- `PATCH_SET_MISMATCH` is 500 because `operationCount` and the network revision are set server-side, so a mismatch means stored data is inconsistent. This follows the A-22 reasoning for `ZONE_SET_CHECKSUM_MISMATCH`.
- `INTERNAL_ERROR` is not retryable because the server does not know that a retry is safe.
- The builder codes report asynchronous build results in `DemandBuild.failure`. Their HTTP status applies only when a handler reports one synchronously, for example `DEMAND_TRIP_CAP_EXCEEDED` at request time.

`FIELD_ERROR_CODES` (24.47) maps each of `NOT_A_BOX`, `INVALID_POLYGON`, `SELF_INTERSECTING`, `OUTSIDE_SERVICE_REGION`, `INTERNAL_ZONE_OUTSIDE_STUDY_AREA`, `SURROUNDING_ZONE_INSIDE_STUDY_AREA`, `GATEWAY_EDGE_UNKNOWN`, `GATEWAY_EDGE_NOT_ON_BOUNDARY`, `DUPLICATE_ZONE_ID`, `DUPLICATE_ZONE_NAME`, `TOO_MANY_ZONES`, `ZONE_HAS_NO_EDGES`, `DEMAND_SWITCH_REQUIRED`, `DEMAND_REVISION_UNCHANGED` and `OD_BUS_NOT_ALLOWED` to `{ retryable: false }`.

### Errors and access shapes

| Contract | Fields |
|---|---|
| `FieldError` | `path` (JSON Pointer ≤ `MAX_JSON_POINTER_LENGTH`), `code` (`ERROR_CODES ∪ FIELD_ERROR_CODES ∪ SCHEMA_ISSUE_CODES`), `message` ≤ `MAX_MESSAGE_LENGTH` |
| `ErrorEnvelope` | `code` (ErrorCode), `message` ≤ `MAX_MESSAGE_LENGTH`, `correlationId` (UUID), `retryable` (= table, RF-15), `fieldErrors?` […]≤`MAX_FIELD_ERRORS` |
| `ProjectMembership` (doc) | `schemaVersion`, `projectId`, `userSub` (UUID), `addedBy` (UUID), `addedAt` (UtcTimestamp). No `role` (23.9) |
| `AllowlistUser` (view) | `userSub`, `email`, `role`, `enabled`, `createdAt`, `lastSignInAt?` |
| `CreateAllowlistUserRequest` | `email`, `role` |
| `ChangeRoleRequest` | `role` |
| `Email` | `^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$`, length ≤ `MAX_EMAIL_LENGTH`, local part ≤ 64 (RF-26). An uppercase letter fails the pattern at `/email` (23.28) |

### Project, study area, network

| Contract | Fields |
|---|---|
| `Project` (doc) | `schemaVersion`, `projectId`, `createdBy` (UUID, audit only, 9.1a), `name` 1..`MAX_NAME_LENGTH`, `createdAt` |
| `CreateProjectRequest` | `name` |
| `StudyArea` (doc) | `schemaVersion`, `areaId`, `projectId`, `name`, `boundary` (AxisAlignedBox, DC-4), `bboxWgs84`, `networkRevisionId?` (iff READY), `boundaryS3Key`, `status` (`PENDING`, `PREPARING`, `VALIDATING`, `READY`, `FAILED`; DC-5), `failure?` (iff FAILED) `{ code: ^[A-Z][A-Z0-9_]*$ ≤ MAX_CODE_LENGTH, reasons: [{ reason, ids: SumoId[]≤MAX_REASON_IDS, count }]≤MAX_FAILURE_REASONS }` |
| `ArtifactEntry` | `role` (enum per manifest), `s3Key`, `checksum` (Sha256), `bytes` 0..`MAX_ARTIFACT_BYTES` |
| `NetworkRevisionManifest` (doc) | `schemaVersion`, `networkRevisionId`, `projectId`, `areaId`, `source { provider, extractDate (YYYY-MM-DD), license: "ODbL-1.0", attribution }`, `extractionOptions { highwayTypes: string[]≤32, includeTransit: boolean }`, `bufferMeters` 0..5,000, `projection`, `netconvertVersion`, `edgeCount`, `junctionCount`, `bboxWgs84`, `idMappingS3Key`, `idMappingChecksum`, `artifacts` (roles `boundary`, `sourceOsm`, `roads`, `network`, `conversionSettings`, `idMapping`, `networkIdIndex`, `featureIndex`), `createdAt` |
| `NetworkIdIndex` (doc) | `schemaVersion`, `networkRevisionId`, `edgeIds`, `junctionIds`, `signalizedJunctionIds: [{ junctionId, phaseIds: SumoId[]≤MAX_PHASES_PER_SIGNAL }]`, `transitStopIds`, `transitRouteIds` |

`extractionOptions` is a closed object with the two fields `geospatial-persistence` records. Adding an option later is a MINOR bump. `bufferMeters` keeps the 300 m default (geo A-10) inside its range.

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
| `ComparisonResult` (doc) | `schemaVersion`, `comparisonId` (`cmp-`), `projectId`, `baselineRunId`, `comparisonRunIds` 1..4, `comparable`, `mismatches: [{ runId, field: ComparabilityField, baselineValue, candidateValue }]≤MAX_MISMATCHES`, `deltas: [{ candidateRunId, metric, unit, baseline, candidate, delta, deltaPercent \| null }]≤MAX_DELTAS`, `labels`, `correlationId`, `createdAt` (RF-05, RF-06) |
| `COMPARABILITY_FIELDS` | `['networkRevisionId', 'demandRevisionId', 'seed', 'durationSeconds', 'sumoVersion']`. Mismatch values are typed as `string \| integer`, each bounded by the field's own schema. |
| `PlanningProposal` (doc) | `schemaVersion`, `proposalId` (`prop-`), `projectId`, `sourceScenarioVersionId`, `baseNetworkRevisionId`, `goal` (5 values of 14.2), `candidates: [{ candidateId, operations (Operation[] 0..200), rationale ≤ MAX_RATIONALE_LENGTH, assumptions: string[]≤MAX_ASSUMPTIONS, validated: boolean }]` 1..5, `requiresUserApproval: true`, `correlationId`, `createdAt` (RF-14) |
| `EvaluationReport` (doc) | `schemaVersion`, `reportId` (`rep-`), `projectId`, `comparisonId`, `baselineRunId`, `comparisonRunIds`, `comparable`, `findings: [{ metric, candidateRunId, baseline, candidate, delta, unit, evidenceRunIds (unique, 2..MAX_COMPARISON_RUNS+1) }]≤MAX_FINDINGS`, `narrative` ≤ `MAX_NARRATIVE_LENGTH`, `limitations` 1..`MAX_LIMITATIONS`, `correlationId`, `createdAt` (RF-06 on findings, RF-13) |

`numericDeltasSource` is gone, as A-07 says. `comparisonId` together with `checkReportAgainstComparison` replaces it.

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
├── fingerprint/known-values.json                                           (21.5)
├── vtype-defaults.snapshot.json                                            (24.24)
├── demand-drafts/<case>/request.json, zone-set.json, expected.json         (24.49–24.52)
└── parity/
    ├── ts/<name>.jsonl.gz      written by TS: corpora + function outputs
    └── py/<name>.jsonl.gz      written by Python: Hypothesis corpora; py/constants.json
```

`<case>.expected.json` has the form `{ "code": "<ErrorCode>", "paths": ["/…"], "fieldCodes": { "/…": "<code>" } }`. `fieldCodes` is optional and may cover only some paths. Paths are compared as sets.

`demand-drafts/<case>/expected.json` has the form `{ "schema": { "accepted": true } | { "accepted": false, "code", "paths", "fieldCodes" }, "builder": null | { "code", "path" } }`. The schema layer runs in this package (24.51). The builder layer is asserted by `2d-editor` (`validateDemandDraft`) and `synthetic-demand` (Demand_Builder). Cases and expected outcomes:

| Case | Schema layer | Builder layer |
|---|---|---|
| `valid-default` (07:00–08:00, four slices 0.2/0.3/0.3/0.2, D-14) | accepted | `null` |
| `od-unknown-zone` | accepted | `OD_UNKNOWN_ZONE` at `/odMatrix/0/originZoneId` |
| `od-bus` | `VALIDATION_ERROR`, `/odMatrix/0/vehicleClass` → `OD_BUS_NOT_ALLOWED` | not reached |
| `od-surrounding-self-pair` | accepted | `OD_SURROUNDING_SELF_PAIR` at `/odMatrix/0` |
| `zone-no-source` | accepted | `ZONE_HAS_NO_SOURCE` at `/odMatrix/0/originZoneId` |
| `zone-no-sink` | accepted | `ZONE_HAS_NO_SINK` at `/odMatrix/0/destinationZoneId` |
| `traffic-input-not-gateway` | accepted | `TRAFFIC_INPUT_NOT_GATEWAY` at `/trafficInputs/0/edgeId` |
| `od-duplicate-key` | `VALIDATION_ERROR`, `/odMatrix/1` → `DUPLICATE` | not reached |
| `vph-negative`, `vph-fractional` | `VALIDATION_ERROR`, `/odMatrix/0/vehiclesPerHour` | not reached |
| `window-not-hour-multiple` | accepted | `VALIDATION_ERROR` at `/timeProfile/timeWindow` |
| `slice-count-mismatch` | accepted | `VALIDATION_ERROR` at `/timeProfile/sliceShares` |
| `slice-sum-not-one` | accepted | `VALIDATION_ERROR` at `/timeProfile/sliceShares` |

The builder-layer paths for `OD_UNKNOWN_ZONE`, `ZONE_HAS_NO_SOURCE`, `ZONE_HAS_NO_SINK` and `TRAFFIC_INPUT_NOT_GATEWAY` are fixed here, because `synthetic-demand` names a code and a `zoneId` or `edgeId` but no pointer. Both consumers adopt these fixtures.

### Parity artifacts

| File | Writer | Content | Reader asserts |
|---|---|---|---|
| `ts/reference-checker.jsonl.gz` | TS, `fc.sample` with a fixed seed, 200 cases plus all fixture cases | `{ patchSet, index, errors }` | Python `check_patch_set_references` equals `errors` (3.6) |
| `ts/fingerprint.jsonl.gz` | TS, 200 cases | `{ inputs, fingerprint }` | Python equals (21.3) |
| `ts/keys.jsonl.gz` | TS, 200 cases spread across every builder | `{ fn, args, key }` | Python equals (22.5, 24.44) |
| `ts/authorize.jsonl.gz` | TS, exhaustive 440 | `{ input, result }` | Python equals (23.20) |
| `ts/resolve-role.jsonl.gz` | TS, exhaustive 32 | `{ groups, result }` | Python equals (23.21) |
| `ts/corpus-<Contract>.jsonl.gz` | TS, `fc.sample(validArb, { seed, numRuns: 200 })` | valid documents | Python accepts, `canonical(to_wire(parse))` = `canonical(input)` (17.6, 24.53) |
| `ts/invalid-paths.jsonl.gz` | TS, every invalid fixture | `{ fixture, code, paths }` | Python equals (6.6) |
| `py/corpus-<Contract>.jsonl.gz` | Python, Hypothesis `derandomize=True`, `database=None`, 200 examples per D-14 contract | valid documents | TS accepts and round-trips (24.53) |
| `py/constants.json` | Python `dump_constants` | every exported constant | TS equals (20.4, 23.7, 24.48) |

Corpus generators bound arrays to at most 3 items and strings to at most 32 characters. Maximum-size documents are covered by the bound fixtures and the size tests instead. A rough estimate puts the total compressed size under 5 MB. That is a hypothesis to measure at implementation (R-08). Generators live in `src/testing/` and `tools/gen_parity.py`, not in test files, so repo-scaffold's WS-PBT check, which forbids per-test budgets, is not affected.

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

**`docs/CONTRACT_EXAMPLES.md`.** Every example is rewritten to validate against its contract and committed as `valid/<contract>/1.0.0/example-*.json`. A test checks that each JSON block in the doc equals its fixture byte for byte after canonicalization.

- `schemaVersion` becomes `1.0.0` (A-06).
- `ownerId` becomes `createdBy`.
- `networkRevisionId` on the patch set becomes `baseNetworkRevisionId`.
- `v002` becomes `v000002`.
- `VALIDATED` becomes `READY`.
- The `stage` field is removed (A-05).
- `RECORD_ACTUAL_VERSION` and `ACTUAL_HASH` become well-formed sample values, marked "example" in prose.
- `numericDeltasSource` becomes `comparisonId` (A-07).
- Missing required fields are added.

**`.kiro/steering/glossary.md`.** Each item under "Known contract ambiguities" becomes "Resolved: <form>, recorded in `packages/contracts/DECISIONS.md` and `<Contract>`" (19.9). `.kiro/steering/**` is a shared file, so this PR is the only open PR touching it (A-01).

**`packages/contracts/DECISIONS.md`** records D-04, D-05, `baseNetworkRevisionId` (19.6), `VERSION#v000001` (19.7), the `run.stage` status pair (A-05) and DC-1 to DC-13, each with the losing alternative.


## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Every `FOR ALL` criterion in the requirements is covered below. Where several criteria state the same law, one property covers them. Some criteria require both fast-check and Hypothesis (24.54, 24.56, 24.57), or a check in both languages (1.3, 1.4). Those get one property per language, so the `testing.md` rule "one property test per property" holds literally. Each property names the pure function or schema it targets.

Properties marked **exhaustive** run over the whole finite domain (440 or 32 cases) in one deterministic test instead of sampling 100 cases. Enumerating the full domain is stronger than sampling it. Properties marked **parity** read the other language's parity artifact (see "Parity artifacts"), so their input set is fixed by the committed corpus, not drawn per run.

### Property 1: Undeclared and missing fields are rejected at their path (TypeScript)

*For any* valid document of any contract in `CONTRACTS`, and any object node in it, adding a property not declared at that node, or deleting a required property of that node, makes `parseContract` return `ok: false` with a field error whose path is that property's JSON Pointer.

Targets `parseContract` over arbitraries from `@simtj/contracts/testing`.

**Validates: Requirements 1.3, 1.4, 6.5**

### Property 2: Undeclared and missing fields are rejected at their path (Python)

*For any* document drawn from the TS-written corpora, and any object node in it, the same injection or deletion makes `parse_contract` fail with a field error at that property's JSON Pointer. Hypothesis draws the corpus document with `sampled_from` and draws the node and key.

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

Targets `to_contract_issues` and `toContractIssues`.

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

*For any* valid patch set, every permutation of its `operations` is also accepted. *For any* valid patch set and any one of its operations, appending a second operation on the same `edgeId`, the same (`junctionId`, `phaseId`) or the same `routeId` makes `parseContract` fail with code `CONFLICTING_OPERATIONS`. The same holds for each `PlanningProposal` candidate.

Targets `PatchSetSchema` and RF-01 to RF-03.

**Validates: Requirements 4.8, 14.6**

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

*For any* `ErrorCode` and boolean `b`, an otherwise valid `ErrorEnvelope`, or `DemandBuild.failure`, with that code and `retryable: b` is accepted exactly when `b === ERROR_CODE_TABLE[code].retryable`.

**Validates: Requirements 6.3, 24.28**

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

*For any* valid comparable `ComparisonResult` and the `EvaluationReport` built by copying its deltas into findings, `checkReportAgainstComparison` returns null. Changing `comparisonId`, `comparable`, or one value (`baseline`, `candidate`, `delta`, `unit`) of finding k, where no earlier finding was changed, returns the path of that field.

**Validates: Requirements 15.5**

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

*For any* Key_Builder function, any one of its arguments, and any replacement value that contains `/`, `..`, whitespace or a control character, or fails the argument's ID pattern, the call throws `KeyBuilderError` whose `argument` is that parameter's name.

**Validates: Requirements 22.4**

### Property 27: Key_Builder parity (parity)

*For any* case in `ts/keys.jsonl.gz` (at least 200, covering every builder including the zone set, demand build and demand artifact builders), the Python function of the same name returns the identical key.

**Validates: Requirements 22.5, 24.44**

### Property 28: `parseKey` inverts every builder

*For any* Key_Builder function and any valid arguments, `parseKey(build(args))` returns `{ kind: <that builder>, args }`.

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

### Property 33: The 3D Player never gets a write (exhaustive)

*For all* Permissions p with `PERMISSION_KIND[p] = WRITE`, and all `isProjectMember` and `isRunCreator` values, `authorize({ role: 'simtj-player', permission: p, … }).allowed` is false.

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

## Error Handling

### Runtime errors raised by the package

| Situation | TypeScript | Python | Notes |
|---|---|---|---|
| Document fails its contract | `parseContract` returns `{ ok: false, issues }`. It never throws for bad input. | `parse_contract` returns `ParseResult(ok=False, issues=…)`. `Model.model_validate` raises `ValidationError`, which `to_contract_issues` converts. | Callers wrap issues with `toErrorEnvelope(issues, correlationId)`. That function sets `retryable` from the table, so a handler cannot get it wrong. |
| Unsupported `schemaVersion` | `code: UNSUPPORTED_SCHEMA_VERSION` with one field error at `/schemaVersion` | same | Readers deploy before writers (R-05). |
| Bad Key_Builder argument | throws `KeyBuilderError` with `code: 'VALIDATION_ERROR'` and `argument` | raises `KeyBuilderError(ValueError)` with `.argument` | Argument values never appear in the message, which is "invalid <argument>". |
| Bad fingerprint input | throws `ContractValidationError` carrying `issues` | raises `ContractValidationError` | The function never hashes an unvalidated object. |
| Unmapped native issue (a Zod issue code or Pydantic error type the adapter does not know) | mapped to `INVARIANT_VIOLATED` at the issue's path | same | A unit test lists every native code the pinned versions can emit and fails if the adapter maps any of them to the fallback by accident. |

Field error messages come from a fixed template per field code. They never contain the rejected input, because the input can be an email, a prompt fragment or an internal identifier. The only variable parts are the JSON Pointer and, for duplicates, the colliding ID, which is already in the path's document. This follows the "no internal details leaked" invariant in `tech.md`. The package writes no logs.

### Build and drift check failures

| Situation | Behaviour |
|---|---|
| `uv` not on PATH, or `uv run --frozen` fails because `uv.lock` is out of date | `generate.js` exits 2 with `GEN-ENV: uv unavailable or lockfile out of date`, printing the command it ran but no environment values. Exit 2 means an environment error, not drift. |
| Zod schema not representable in JSON Schema (`z.toJSONSchema` throws on an unrepresentable type) | Exit 1 with `GEN-SCHEMA <Contract>: <Zod message>`. A new contract with an unrepresentable type fails `build` before anything is written. |
| Bound check fails: a `maxLength`, `maxItems`, `maximum` or `exclusiveMaximum` has no `x-simtj-bound`, or its value differs from the constant | Exit 1 with `GEN-BOUND <schema path>: <reason> (Requirement 20.2)`. This runs during generation and again in the unit tests. |
| Non-portable regex | Exit 1 with `GEN-REGEX <schema path>: <construct>`. |
| Drift | Exit 1, one line per file: `DRIFT changed <path>`, `DRIFT missing <path>` or `DRIFT extra <path>`, then a hint to run `pnpm --filter @simtj/contracts build` (16.6). |
| Python parity generation fails | Exit 1 with the Python traceback's last line and the corpus name. The committed artifacts are not touched, because generation writes to a temporary directory and moves the files in only when every step succeeded. |

### Errors other specs will see from contract-level checks

- `CONFLICTING_OPERATIONS` (400) is the top-level code whenever RF-02 fails. Every other schema failure is `VALIDATION_ERROR`, except a version failure, which is `UNSUPPORTED_SCHEMA_VERSION`.
- `UNKNOWN_REFERENCE` and `NETWORK_REVISION_MISMATCH` come from `checkPatchSetReferences`, which handlers call after `parseContract` succeeds. `PATCH_SET_MISMATCH` comes from `checkVersionMatchesPatchSet`.
- `NOT_FOUND` versus `FORBIDDEN` comes from `AUTHZ_REASON_ERROR_CODE[reason]`. Handlers must not choose the code themselves.

## Testing Strategy

### Approach

`packages/contracts` is pure logic, so PBT applies throughout (`testing.md`). Tests come in five layers:

1. **Fixture-driven tests**, run in both languages from the same files. These cover every valid fixture, every invalid fixture with its expected code and paths, every generated bound fixture, the demand draft fixtures (schema layer) and the fingerprint known values. Each test is parameterized over a directory listing, so adding a fixture adds a test case without code changes.
2. **Property tests**: Properties 1 to 38, as listed above.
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
5. **Coverage tests**:
   - every name in `CONTRACTS` has at least one valid fixture, as does every `RunEvent` member and every operation type (17.1)
   - every RF ID appears in at least one `.expected.json` through a `refinements: ["RF-nn"]` tag (16.5)
   - every requirement rejection criterion of Requirements 2 to 15 appears in at least one `.expected.json` through a `criteria: ["4.6"]` tag (17.2)
   - every constant used as a bound has a generated bound fixture (20.5)
   - the demand draft cases of 24.50 exist (24.50)
   - every constant in TS is in `py/constants.json` with an equal value (20.4, 23.7, 24.48)

`testing.md` asks for three tests per requirement: a happy path, an invalid input with its documented code, and a fixture-based boundary test. The fixture layer gives all three for each contract requirement. For the pure functions (Requirements 3, 21, 22 and 23), the three are explicit unit tests next to the properties.

### Property test configuration

- Libraries: `fast-check` under Vitest in `packages/contracts`, and `hypothesis` under pytest in `packages/contracts/python`. Neither is reimplemented.
- Budget: 100 runs per property, set only by repo-scaffold's `vitest.setup.ts` and root `conftest.py`. No test passes `numRuns`, `seed` or `@settings`, which the WS-PBT check enforces. The CI seed and the derandomized CI profile come from the same files.
- The parity corpora (at least 200 documents per contract) are generated by `tools/` scripts with their own fixed seeds and committed. They are not per-test budgets, so WS-PBT does not apply to them, and the property tests that read them iterate the whole corpus.
- Exhaustive properties (29 to 33) loop over the full domain in one test. They need no generator.
- Tagging: each TS test sits in `describe('Feature: data-contracts')` and is titled `Property N: <title> (Validates: Requirements X.Y, …)`. Each Python test's docstring starts `Feature: data-contracts, Property N: <title>` and contains `Validates: Requirements X.Y`.
- Each property is implemented by exactly one property-based test, in the language named in its title. Properties 3, 5, 10, 12, 24, 27, 31, 36 and 38 run in Python. All others run in TypeScript.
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

### G1 evidence

The PR records:

- exit codes and summary lines of `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python`, `check:generated`, `pnpm build`, `pnpm lint` and `pnpm typecheck`
- fixture counts per contract
- corpus sizes and the total compressed size of `fixtures/parity/` (R-08)
- the measured maximum `RunEvent` byte counts (DC-3)
- the measured Zod and Pydantic parse times of a `MAX_FRAMES_PER_TRAJECTORY_CHUNK` chunk on the host stated (R-12)
- the pinned versions of Zod, `canonicalize`, Pydantic, `rfc8785` and `datamodel-code-generator`

Numbers are recorded as observed.

## Resolution of open assumptions A-18 to A-24

| Assumption | Resolution in this design |
|---|---|
| A-18 Builder failure codes | Added (DC-2) with HTTP and retryability in the error code table. `DEMAND_PERSIST_FAILED` is retryable per `synthetic-demand` 7.5, and `DEMAND_BUILD_TIMEOUT` is retryable. Needs a one-line amendment to Requirement 6.2 and confirmation from `geo-agent`. |
| A-19 Provisional bounds | Kept at the requirement values and marked † in Contract_Constants. `maxDemandTrips` and `maxDemandWindowSeconds` still apply on top as Limits_Parameters. Measurement on Zona Río goes through a contract-change PR. |
| A-20 `bus` code | Implemented as field code `OD_BUS_NOT_ALLOWED` under top-level `VALIDATION_ERROR` through `FIELD_CODE_RULES`. The Demand_Builder may raise top-level `OD_BUS_NOT_ALLOWED`, which is in the enum. |
| A-21 `provenance.inputFingerprint` | Kept, in the `sha256:` form. `synthetic-demand` computes it as its Input_Fingerprint and should use this package's `canonicalJson` (JCS), so the value is reproducible in TS. |
| A-22 Retryability | Kept as specified: `NETWORK_NOT_READY` 409 retryable; `ZONE_SET_NOT_READY` 409 not retryable; `ZONE_SET_CHECKSUM_MISMATCH` 500 not retryable. |
| A-23 Duplicate OD_Key path | Adopted: `/odMatrix/{index}` of the second entry (RF-19). `synthetic-demand` changes its path from `/odMatrix`. |
| A-24 Open `vehicleType` | Implemented: pattern-bounded string, `RENDERED_VEHICLE_TYPES` constant, Property 6. |

## Cross-spec gaps found

Contract requests from dependent specs that the approved requirements do not cover. This PR does not add them. Each needs its own serialized contract-change PR, or a requirements amendment to this spec before implementation.

| Requesting spec | Gap |
|---|---|
| `geospatial-persistence` A-30 | Assumes zone sets under `areas/{areaId}/zones/…`. This spec (24.42) uses `zone-sets/`. `geo-agent` adopts `zone-sets/`. |
| `geospatial-persistence` A-06 | Field codes `OUTSIDE_FIXTURE_BOUNDARY` and `AREA_TOO_LARGE` are not in `FIELD_ERROR_CODES` (24.47). |
| `geospatial-persistence` A-21 | Top-level code `ROLE_CONFLICT` (409) is not in the enum. |
| `geospatial-persistence` A-31 | Fixture boundary response contract, `Area_Method` value. |
| `geospatial-persistence` A-16 | Pre token trigger ownership: this spec's out-of-scope text names `infrastructure-security`, while geo puts the handler in `services/api`. Text alignment only. |
| `simulation-lifecycle` | `Idempotency-Key` is 8 to 128 characters there and 16 to 128 here (19.5). One side must change. |
| `simulation-lifecycle` A-03, A-13 | `CreateRunRequest.telemetry`; `DEFAULT_RUN_SEED`, `DEFAULT_RUN_DURATION_SECONDS`, `DEFAULT_TRAJECTORY_SAMPLE_SECONDS`; `ResultManifest.routability` (with `byVehicleClass`), teleport and vehicle counts, stage timings, `measurements`; `TRANSIT_BUS_LENGTH_METERS` (12.0). |
| `realtime-mqtt` A-01, A-03 | `buildRunTopics` in TS and Python; codes `EVENT_INVALID`, `PUBLISH_FAILED`, `EVENT_SEQUENCE_STALE`, `TOPIC_ID_INVALID`. |
| `2d-editor` A-05 | `MIN_SIGNAL_CYCLE_SECONDS` and `MAX_SIGNAL_CYCLE_SECONDS`; editor issue codes. |
| `scenario-comparison` A-01, A-09, A-13 | Delta and result extras: `disclosures`, `limitations`, `provenance`, `comparisonKind`, `demandTotals`; `CreateComparisonRequest`; `ComparisonListResponse`; `MAX_LINEAGE_DEPTH`; better-direction map; `COMPARISON_ALGORITHM_VERSION`; Demand_Comparability_Fields; `DEMAND_REVISION_NOT_DIFFERENT`. A required `comparisonKind` is a MAJOR-level addition and should land before 1.0.0 ships, if at all. |
| `ai-planning-agent` A-06, A-09, A-14 | Proposal `risks`, `expectedDirection`, `locale`; request contract and status enum; `MAX_PLANNING_NOTE_LENGTH`; `AI_OUTPUT_INVALID`; banned-wording fixture. |
| `ai-evaluation-agent` A-02 | Report additions (`numericDeltasRef`, `goal`, `locale`, `scenarioVersionIds`, `comparabilityNotes`, `caveats`, `recommendation`, `modelId`, `promptVersion`, `toolSetVersion`, finding `outcome`), request contract, status enum, `evaluationReportKey`. |
| `infrastructure-security` A-09, A-40 | `PRECOMPUTED` label; Runtime_Config schema owner. |
| Requirements text | A-16 says D-14 is not in the `docs/AIDLC_SPEC_MAP.md` register, and A-17 says `docs/ACCESS_CONTROL.md` still shows `demand.build`. Both docs are already updated, so those notes are stale. |

Most of the additions above are optional fields or new enum members. Under Requirement 18, adding them after 1.0.0 ships costs only a MINOR bump. Required fields, such as a required `comparisonKind`, are cheaper to add before the first release.

## Risks and Mitigations

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | Hand-written Python refinements drift from Zod. Zod also runs nested refinements when a sibling field fails, and Pydantic does not. | One defect per invalid fixture. Every RF has a fixture tagged with its ID, enforced by a coverage test. Properties 2, 12, 36 and 38 exercise the Python refinements on generated input. |
| R-02 | Generator behaviour: `datamodel-code-generator` may emit unions without a discriminator, tuples as lists, or a different flag set in the pinned version. Zod 4 output can change between minors. | Exact pins in both lockfiles. The drift check flags any output change after an upgrade. The bundle declares the discriminator, with a documented override in `models.py` as fallback. Fixture parity is the acceptance test; nobody reviews generated code by reading it. |
| R-03 | Float tolerance near RF-06 boundaries | A relative tolerance (1e-9 × max(1, \|baseline\|)). Fixtures sit at 0.5× and 2× the tolerance on both sides. Both languages use IEEE doubles, and JCS formatting is shared. |
| R-04 | Serialized merge bottleneck: about 20 open contract requests (see "Cross-spec gaps") | Batch them into at most two follow-up contract PRs ordered by wave. Loosen bounds first (A-09). |
| R-05 | Strict readers reject newer writers during rolling deploys | `UNSUPPORTED_SCHEMA_VERSION` is explicit. Deploy order is readers first. Retained fixtures prove old documents still parse. |
| R-06 | SUMO IDs outside the allowed character set | Run the Zona Río reference network's `network-id-index.json` through `SumoIdSchema` before merge, as part of `geospatial-persistence` G2. Widening the set is a MINOR change. |
| R-07 | Timestamps are pattern-checked only, so `2026-02-30T00:00:00Z` is accepted | Accepted consistently in both languages. All writers produce timestamps from a clock, never from user text. A calendar check can be added later as a refinement. That is a tightening, so it is a MAJOR change, and it is cheaper before 1.0.0 if wanted. |
| R-08 | Committed parity corpora grow large | Corpus generators cap arrays at 3 items and strings at 32 characters. Files are gzipped deterministically. The size is measured at implementation, and if the total exceeds 5 MB the corpora shrink to the 200-document minimum. |
| R-09 | Union and discriminator error paths differ natively between Zod and Pydantic | The adapter normalization table, fixtures for an unknown `type` per union, and Property 5. |
| R-10 | `pnpm build` now needs `uv` and Python 3.12 | Both are G0 prerequisites. `generate.js` exits 2 with an explicit environment message, distinct from drift. |
| R-11 | Python callers bypass `load_json` and use `json.loads` or `model_validate_json`, so integral floats behave differently | Only `parse_contract` is documented. `model_validate_json` on public models is overridden to route through `load_json`. A ruff `banned-api` rule forbids `json.loads` in `simtj_contracts` outside `validation.py`. |
| R-12 | Zod parsing of a 200,000-frame trajectory chunk is slow in the browser | Measure (G1 evidence). If it is too slow, `3d-playback` validates the header and samples frames. That needs its own decision, because it weakens 12.3 and 12.4 at the client. |
| R-13 | The provisional `SERVICE_REGION_BBOX_WGS84` clips a real Tijuana location | Verify against the INEGI municipal boundary at implementation. Loosening is a MINOR change. |
