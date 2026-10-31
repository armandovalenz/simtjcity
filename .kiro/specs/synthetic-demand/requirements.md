# Requirements Document

## Introduction

`synthetic-demand` builds an immutable, seeded and documented synthetic demand revision for one `READY` network revision. The build uses SUMO `randomTrips.py` and `duarouter` through `sumolib`, so that the same inputs always produce byte-identical route files with the same checksum. Every demand revision is labeled synthetic, records the assumptions behind it, and reports unroutable trips instead of hiding them. Baseline and candidate runs of one scenario reuse the same demand revision, which keeps their comparison fair.

- **Owner:** `geo-agent` (development agent).
- **Owned paths (per `structure.md`):** `packages/demand/**`. The Zona Río demand fixture is written under `fixtures/zona-rio/demand/`, a path owned by `geo-agent` through `geospatial-persistence`.
- **Consumes read-only:** `.kiro/steering/*.md`, `docs/DATA_MODEL.md`, `docs/AIDLC_SPEC_MAP.md`, `packages/contracts` (`DemandRevisionManifest`, `NetworkRevisionManifest`, Contract_Constants, Key_Builder, Error_Envelope), the network revision artifacts and Network_Manifest produced by `geospatial-persistence`, and the Projects_Table, Artifact_Bucket and Limits_Parameters provisioned by `infrastructure-security`.
- **Depends on:** `data-contracts` (gate G1), `geospatial-persistence` (a `READY` network revision, gate G2 work in the same wave).
- **AI-DLC wave:** Wave 2 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G2:** a seeded demand revision is rebuilt with the identical checksum.
- **Merge rule:** this spec edits no shared file directly. Contract fields it needs (A-02) go through `data-contracts`, and new Limits_Parameters (A-03) go through the `infrastructure-security` Request_Register. Both merge before the code that depends on them.

**Out of scope:**

- Observed or measured demand data. This is post-MVP (`product.md`).
- Starting, running or rerouting SUMO simulation runs, and the run-time handling of unroutable trips on a candidate network. These belong to `simulation-lifecycle`.
- Transit vehicles generated from scenario transit routes, stops and headways. These are scenario content, not demand, and belong to `simulation-lifecycle`.
- Network preparation, network revision manifests and the scenario version API that references a `demandRevisionId`. These belong to `geospatial-persistence`.
- The `DemandRevisionManifest` schema itself. This belongs to `data-contracts`.
- Displaying the synthetic-demand label in the UI and in AI output. This belongs to `3d-playback`, `scenario-comparison`, `ai-planning-agent` and `ai-evaluation-agent`.
- Buckets, tables, IAM and parameter resources. These belong to `infrastructure-security`.

## Glossary

- **Demand_Builder**: The Python 3.12 package and CLI in `packages/demand` that takes a Demand_Request, generates trips with `randomTrips.py`, routes them with `duarouter`, validates the result and writes a demand revision.
- **Demand_Request**: The validated input to the Demand_Builder: `projectId`, `networkRevisionId`, `seed`, `timeWindow` (`startSeconds`, `endSeconds`), and Trip_Parameters.
- **Trip_Parameters**: The generation settings passed to `randomTrips.py` and `duarouter`: trip period in seconds, `fringeFactor`, minimum trip distance in meters, and the vehicle mix (vehicle class to share mapping).
- **Generator_Version**: The pair `generator.name` `simtj-demand` and `generator.version`, the semantic version of `packages/demand`, recorded in the Demand_Manifest.
- **Input_Fingerprint**: The `sha256:<64 hex>` hash of the canonical JSON of `networkRevisionId`, Generator_Version, the SUMO version, `seed`, `timeWindow` and Trip_Parameters.
- **Demand_Manifest**: The `DemandRevisionManifest` Contract document stored as `manifest.json` under the demand revision prefix.
- **Demand_Pointer**: The Projects_Table item for one demand revision, holding `demandRevisionId`, `networkRevisionId`, `inputFingerprint`, `manifestS3Key`, `manifestChecksum`, `synthetic` and `status`.
- **Routability_Checker**: The function in `packages/demand` that counts, for a given route file and SUMO network, how many trips have a valid route.
- **Unroutable_Trip**: A generated trip for which `duarouter` finds no connected route between its origin and destination edges on the target network.
- **Synthetic_Label**: The Contract_Constants value `SYNTHETIC_DEMAND` that marks demand as generated, not observed.
- **Zona_Rio_Demand_Fixture**: The small committed baseline demand revision for the Zona Río fixture network, stored under `fixtures/zona-rio/demand/` with its Demand_Manifest and checksums.
- **Projects_Table**, **Artifact_Bucket**, **Limits_Parameters**, **Request_Register**: As defined in `.kiro/specs/infrastructure-security/requirements.md`.
- **Contract**, **Contract_Constants**, **Key_Builder**, **Error_Envelope**: As defined in `.kiro/specs/data-contracts/requirements.md`.
- **Network_Manifest**: As defined in `.kiro/specs/geospatial-persistence/requirements.md`.
- **study area**, **network revision**, **demand revision**, **scenario**, **scenario version**, **patch set**, **run**, **baseline**, **candidate**, **result manifest**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`.

## Requirements

### Requirement 1: Build a demand revision for a READY network revision (REQ-SYNTHETIC-DEMAND-01, P0)

**User Story:** As a simulation pipeline, I want a demand revision built against one exact network revision, so that every run has traffic that fits the network it runs on.

#### Acceptance Criteria

1. WHEN the Demand_Builder receives a Demand_Request, THE Demand_Builder SHALL validate the Demand_Request against its Contract in `packages/contracts` before reading any network artifact.
2. IF the Demand_Request contains an undeclared property, a missing field or a value outside its declared bounds, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and a `fieldErrors` entry naming the JSON path of each invalid field.
3. IF the network revision named by `networkRevisionId` does not belong to a study area with `status` `READY`, THEN THE Demand_Builder SHALL reject the Demand_Request with code `NETWORK_NOT_READY` and write no artifact.
4. WHEN the Demand_Builder reads the `network.net.xml` artifact, THE Demand_Builder SHALL verify the artifact's SHA-256 against the `checksum` in the Network_Manifest before generating trips.
5. IF the network artifact checksum does not match the Network_Manifest, THEN THE Demand_Builder SHALL stop the build with code `NETWORK_CHECKSUM_MISMATCH` and `retryable` `false`.
6. WHEN a build succeeds, THE Demand_Builder SHALL assign a server-generated `demandRevisionId` with prefix `demand-` and record the input `networkRevisionId` in the Demand_Manifest.
7. THE Demand_Builder SHALL accept `seed` as an integer from 0 to 2147483647 inclusive and `timeWindow` with `startSeconds` at least 0 and `endSeconds` greater than `startSeconds`.

### Requirement 2: Deterministic generation (REQ-SYNTHETIC-DEMAND-02, P0)

**User Story:** As a planner comparing runs, I want the same inputs to produce the same demand byte for byte, so that a difference between runs never comes from the traffic generator.

#### Acceptance Criteria

1. WHEN two builds use the same `networkRevisionId`, Generator_Version, SUMO version, `seed`, `timeWindow` and Trip_Parameters, THE Demand_Builder SHALL produce byte-identical `trips.trips.xml` and `routes.rou.xml` artifacts with equal `sha256:` checksums.
2. THE Demand_Builder SHALL pass the Demand_Request `seed` to both `randomTrips.py` and `duarouter` and use no other source of randomness.
3. THE Demand_Builder SHALL write route artifacts in a canonical form that excludes generation timestamps, host names, absolute file paths and any other value that differs between machines or executions.
4. WHEN two builds differ only in `seed`, THE Demand_Builder SHALL produce different Input_Fingerprint values.
5. THE Demand_Builder SHALL compute the Input_Fingerprint from canonical JSON with sorted keys, so that reordering Trip_Parameters keys yields the same Input_Fingerprint.
6. THE `packages/demand` test suite SHALL include a test that builds the Zona_Rio_Demand_Fixture inputs twice in separate processes and asserts equal checksums for every artifact.
7. FOR ALL valid Demand_Requests generated by Hypothesis within the Requirement 1 and Requirement 5 bounds (`seed` from 0 to 2147483647, the `networkRevisionId` of the committed Zona Río network fixture, a `timeWindow` with `startSeconds` at least 0 and a length of at most `maxDemandWindowSeconds`, and Trip_Parameters whose expected trip count is at most `maxDemandTrips`), building the demand twice with the same Demand_Request SHALL produce byte-identical `trips.trips.xml` and `routes.rou.xml` artifacts with equal `sha256:` checksums (property test, Hypothesis under pytest in `packages/demand`, default budget of 100 examples; `randomTrips.py` and `duarouter` run against the small Zona Río fixture network so the property stays fast).
8. FOR ALL pairs of valid Demand_Requests drawn from the same generators that differ only in `seed`, each resulting Demand_Manifest SHALL record the `seed` of its own Demand_Request, and every `artifacts` entry `checksum` SHALL equal the SHA-256 of the bytes written for that artifact (property test, same generators, fixture network and 100-example budget as criterion 7).

### Requirement 3: Assumptions recorded in the Demand_Manifest (REQ-SYNTHETIC-DEMAND-03, P0)

**User Story:** As a user reading a result, I want to see how the demand was made, so that I can answer "where did this traffic come from?".

#### Acceptance Criteria

1. WHEN a build succeeds, THE Demand_Builder SHALL write a Demand_Manifest containing `demandRevisionId`, `networkRevisionId`, `generator` (`name`, `version`), `seed`, `timeWindow`, `tripCount`, `artifacts`, `synthetic` and `createdAt`.
2. WHEN a build succeeds, THE Demand_Builder SHALL record in the Demand_Manifest `assumptions` object the generation method `RANDOM_TRIPS_DUAROUTER`, the trip period in seconds, the `fringeFactor`, the minimum trip distance in meters, the vehicle mix, and the SUMO version used (A-02).
3. THE Demand_Builder SHALL reject a vehicle mix whose shares do not sum to 1.0 within 0.0001 with code `VALIDATION_ERROR` and path `/tripParameters/vehicleMix`.
4. WHEN a build succeeds, THE Demand_Builder SHALL list each artifact in `artifacts` as `{ "role", "s3Key", "checksum", "bytes" }`, with roles `trips` and `routes`.
5. WHEN the Demand_Builder writes a Demand_Manifest, THE Demand_Builder SHALL validate the Demand_Manifest against the `DemandRevisionManifest` Contract before upload.

### Requirement 4: Routability validation and failure threshold (REQ-SYNTHETIC-DEMAND-04, P0)

**User Story:** As a planner, I want unroutable trips counted and reported, so that broken demand never passes as valid.

#### Acceptance Criteria

1. WHEN `duarouter` finishes, THE Routability_Checker SHALL count `requestedTrips`, `routedTrips` and `unroutableTrips`, with `requestedTrips` equal to `routedTrips` plus `unroutableTrips`.
2. WHEN a build succeeds, THE Demand_Builder SHALL record `requestedTrips`, `routedTrips`, `unroutableTrips` and the ID list of Unroutable_Trips in the Demand_Manifest `routability` object (A-02).
3. IF `unroutableTrips` divided by `requestedTrips` exceeds the Limits_Parameters value `maxUnroutableFraction`, THEN THE Demand_Builder SHALL mark the build `FAILED` with code `DEMAND_UNROUTABLE_THRESHOLD`, `retryable` `false`, and the three counts in the error details.
4. WHILE `unroutableTrips` is greater than 0 and within `maxUnroutableFraction`, THE Demand_Builder SHALL keep the counts in the Demand_Manifest and exclude only the listed Unroutable_Trips from `routes.rou.xml`.
5. THE Demand_Builder SHALL set `tripCount` in the Demand_Manifest equal to `routedTrips`.
6. IF `routedTrips` is 0, THEN THE Demand_Builder SHALL mark the build `FAILED` with code `DEMAND_EMPTY`.

### Requirement 5: Trip count cap and bounded inputs (REQ-SYNTHETIC-DEMAND-05, P0)

**User Story:** As an operator, I want demand size bounded, so that one build cannot produce a run that exceeds compute or cost limits.

#### Acceptance Criteria

1. IF the expected trip count, computed as (`endSeconds` minus `startSeconds`) divided by the trip period, exceeds the Limits_Parameters value `maxDemandTrips`, THEN THE Demand_Builder SHALL reject the Demand_Request with code `DEMAND_TRIP_CAP_EXCEEDED` before calling `randomTrips.py`.
2. IF `endSeconds` minus `startSeconds` exceeds the Limits_Parameters value `maxDemandWindowSeconds`, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and path `/timeWindow`.
3. IF `randomTrips.py` or `duarouter` runs longer than the Limits_Parameters value `maxDemandBuildSeconds`, THEN THE Demand_Builder SHALL stop the subprocess, mark the build `FAILED` with code `DEMAND_BUILD_TIMEOUT` and `retryable` `true`, and write no Demand_Pointer.
4. IF `randomTrips.py` or `duarouter` exits with a non-zero code, THEN THE Demand_Builder SHALL mark the build `FAILED` with code `DEMAND_TOOL_FAILED` and the tool name, without including raw tool output in the error message.
5. THE Demand_Builder SHALL record the measured build duration in milliseconds and the routed trip count in its completion log entry.

### Requirement 6: Immutable persistence, S3 first then DynamoDB pointer (REQ-SYNTHETIC-DEMAND-06, P0)

**User Story:** As a run pipeline, I want a demand revision that cannot change after it is published, so that a referenced revision always means the same traffic.

#### Acceptance Criteria

1. WHEN a build passes validation, THE Demand_Builder SHALL upload `trips.trips.xml`, `routes.rou.xml` and then `manifest.json` to the Artifact_Bucket at Key_Builder keys under `projects/{projectId}/demand/{demandRevisionId}/` before writing the Demand_Pointer.
2. WHEN all three uploads succeed, THE Demand_Builder SHALL write the Demand_Pointer with `status` `READY` using a conditional write that requires no existing item with the same `demandRevisionId`.
3. THE Demand_Builder SHALL upload each S3 object with a condition that the key does not already exist, so that no demand artifact is overwritten.
4. WHEN a Demand_Request has an Input_Fingerprint equal to that of an existing `READY` Demand_Pointer for the same project, THE Demand_Builder SHALL return the existing `demandRevisionId` and write no new artifact.
5. IF any upload or the Demand_Pointer write fails, THEN THE Demand_Builder SHALL delete the objects it uploaded under the new `demandRevisionId` prefix and report code `DEMAND_PERSIST_FAILED` with `retryable` `true`.
6. THE Demand_Builder SHALL keep each Demand_Pointer item under 400KB by storing route data and Unroutable_Trip ID lists only in S3.

### Requirement 7: Synthetic label on every output (REQ-SYNTHETIC-DEMAND-07, P0)

**User Story:** As a user, I want demand always labeled synthetic, so that I never mistake generated traffic for observed city conditions.

#### Acceptance Criteria

1. THE Demand_Builder SHALL set `synthetic` to `true` in every Demand_Manifest and every Demand_Pointer.
2. THE Demand_Builder SHALL write the Synthetic_Label `SYNTHETIC_DEMAND` as `dataLabel` in every Demand_Manifest and every Demand_Pointer (A-02).
3. IF a Demand_Request or CLI option attempts to set `synthetic` to `false` or supply observed counts, THEN THE Demand_Builder SHALL reject the input with code `VALIDATION_ERROR` and path `/synthetic`.
4. THE Demand_Builder SHALL write an XML comment `SYNTHETIC_DEMAND: generated, not observed` as the first child of `routes.rou.xml`, using the same fixed text in every build so that determinism holds.
5. THE `packages/demand` public read function SHALL return `synthetic` and `dataLabel` with every demand revision it returns, so that each consumer receives the Synthetic_Label without a second lookup.

### Requirement 8: Committed Zona Río baseline demand fixture (REQ-SYNTHETIC-DEMAND-08, P0)

**User Story:** As a development agent, I want a small committed demand fixture for Zona Río, so that tests and the end-to-end slice run without a live build.

#### Acceptance Criteria

1. THE Zona_Rio_Demand_Fixture SHALL contain `trips.trips.xml`, `routes.rou.xml`, `manifest.json` and a `CHECKSUMS` file listing the `sha256:` checksum of each artifact.
2. THE Zona_Rio_Demand_Fixture `manifest.json` SHALL validate against the `DemandRevisionManifest` Contract and reference the `networkRevisionId` of the committed Zona Río network fixture.
3. THE Zona_Rio_Demand_Fixture SHALL total less than 1 MB across all files.
4. THE `packages/demand` test suite SHALL include a test that rebuilds the Zona_Rio_Demand_Fixture from the inputs in its `manifest.json` and asserts that every rebuilt checksum equals the value in `CHECKSUMS`.
5. IF the rebuilt checksum differs from `CHECKSUMS`, THEN THE test SHALL fail and print the artifact role and both checksums.

### Requirement 9: Demand reuse across baseline and candidate runs (REQ-SYNTHETIC-DEMAND-09, P0)

**User Story:** As a planner comparing a candidate to its baseline, I want both runs to use the same demand revision, so that measured differences come from the patch set and not from different traffic.

#### Acceptance Criteria

1. THE Demand_Builder SHALL build demand revisions only against network revisions, so that a patch set or scenario version never triggers a new demand revision.
2. WHEN a caller reads a demand revision by `demandRevisionId`, THE `packages/demand` read function SHALL return the same artifact checksums for every read.
3. WHEN the Routability_Checker is called with a demand revision route file and a candidate network, THE Routability_Checker SHALL return `requestedTrips`, `routedTrips`, `unroutableTrips` and the Unroutable_Trip IDs without modifying the demand revision's S3 objects, Demand_Manifest or Demand_Pointer.
4. THE Routability_Checker SHALL return every Unroutable_Trip ID it finds, so that `simulation-lifecycle` can report the count instead of dropping trips silently.
5. IF the Routability_Checker cannot parse the candidate network, THEN THE Routability_Checker SHALL raise code `NETWORK_PARSE_FAILED` instead of returning zero unroutable trips.

### Requirement 10: Errors, correlation and sanitized logs (REQ-SYNTHETIC-DEMAND-10, P1)

**User Story:** As an operator, I want build failures that are machine-readable and traceable, so that I can find and fix a failed build without leaking data.

#### Acceptance Criteria

1. IF a build fails, THEN THE Demand_Builder SHALL return an Error_Envelope with a stable `code`, a `message`, the `correlationId` and `retryable`.
2. WHEN a Demand_Request carries a `correlationId`, THE Demand_Builder SHALL include the `correlationId` in every log entry and in the Demand_Manifest `provenance.correlationId` field (A-02).
3. IF a Demand_Request carries no `correlationId`, THEN THE Demand_Builder SHALL generate one and use the generated value for the rest of the build.
4. THE Demand_Builder SHALL log only `correlationId`, `projectId`, `networkRevisionId`, `demandRevisionId`, `seed`, durations, trip counts and failure code, and exclude credentials, presigned URLs and raw tool output.
5. WHEN a build fails after the Demand_Builder assigned a `demandRevisionId`, THE Demand_Builder SHALL record a Demand_Pointer with `status` `FAILED` and the failure `code`, so that a failed build is visible and never reported as a success.

## Assumptions and open decisions

- **A-01 Execution host.** The Demand_Builder runs as a step after the Network_Preparer marks a network revision `READY`, on the same SUMO-capable ARM64 image. Whether that is the Network_Preparer task or a separate Fargate task is decided with `infrastructure-security`; this spec defines no public API.
- **A-02 Contract additions.** The current `DemandRevisionManifest` Contract has no `assumptions`, `routability`, `dataLabel` or `provenance` fields and is a Strict_Object. This spec requires `data-contracts` to add them, plus the Contract_Constants value `SYNTHETIC_DEMAND` and a Demand_Request Contract, before implementation.
- **A-03 Limits_Parameters.** `maxDemandTrips` (proposed 20000), `maxDemandWindowSeconds` (proposed 7200), `maxDemandBuildSeconds` (proposed 600) and `maxUnroutableFraction` (proposed 0.02) are requested through the Request_Register. The defaults are hypotheses until measured on Zona Río.
- **A-04 Seed bounds.** `data-contracts` defines no seed range for demand. This spec proposes 0 to 2147483647, the range SUMO accepts; the user must confirm.
- **A-05 Key layout.** S3 keys `projects/{projectId}/demand/{demandRevisionId}/` assume a Key_Builder function for demand. This matches A-08 in `geospatial-persistence`.
- **A-06 Default vehicle mix.** The fixture uses passenger cars only unless the user specifies another mix. Transit vehicles are excluded by scope.

## Risks

- **R-01 Hidden nondeterminism in SUMO output.** `duarouter` writes a header comment with date and options. If canonicalization misses a field, checksums differ across machines and gate G2 fails. Mitigation: the two-process rebuild test in Requirement 2 and the fixture rebuild test in Requirement 8.
- **R-02 SUMO version drift.** A SUMO upgrade can change routes for the same seed. The SUMO version is part of the Input_Fingerprint, so a new version yields a new demand revision, and runs on different versions are disclosed as incomparable.
- **R-03 Unroutable trips on candidates.** A street direction change can disconnect many trips. If `simulation-lifecycle` does not surface Routability_Checker counts, users could see a falsely improved candidate.
- **R-04 Synthetic demand mistaken for reality.** If any downstream UI or AI output omits the Synthetic_Label, the product breaks truthfulness rule 1.
