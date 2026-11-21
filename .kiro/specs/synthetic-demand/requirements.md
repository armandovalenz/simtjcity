# Requirements Document

## Introduction

`synthetic-demand` builds an immutable, seeded and documented synthetic demand revision for one `READY` network revision and one zone set revision of that network revision. The build follows decision D-14: a Zone_Set of SUMO traffic assignment zones (TAZ), an OD_Matrix of vehicles per hour per Vehicle_Class per Time_Slice, SUMO `od2trips` to turn the OD_Matrix into trips, and SUMO `duarouter` to route them, all driven through `sumolib`. The same inputs always produce byte-identical artifacts with the same checksum. Every demand revision is labeled synthetic, because the OD volumes are assumptions and not observations. Each demand revision records the assumptions behind it and reports unroutable trips instead of hiding them. Baseline and candidate runs of one scenario reuse the same demand revision, which keeps their comparison fair.

- **Owner:** `geo-agent` (development agent).
- **Owned paths (per `structure.md`):** `packages/demand/**`. The Zona Río demand fixture is written under `fixtures/zona-rio/demand/`, a path owned by `geo-agent` through `geospatial-persistence`.
- **Consumes read-only:** `.kiro/steering/*.md`, `docs/DATA_MODEL.md`, `docs/AIDLC_SPEC_MAP.md`, `packages/contracts` (`DemandRevisionManifest`, `NetworkRevisionManifest`, `ZoneSet`, `Zone`, `TrafficInput`, `OdMatrix`, the `VehicleClass` enum, `VTYPE_DEFAULTS`, `MAX_ZONES`, Contract_Constants, Key_Builder, Error_Envelope), the network revision artifacts, Network_Manifest and zone set revision artifacts produced by `geospatial-persistence`, and the Projects_Table, Artifact_Bucket and Limits_Parameters provisioned by `infrastructure-security`.
- **Depends on:** `data-contracts` (gate G1, including the D-14 contract additions in A-02), `geospatial-persistence` (a `READY` network revision and a `READY` zone set revision, gate G2 work in the same wave).
- **AI-DLC wave:** Wave 2 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G2:** a seeded demand revision is rebuilt with the identical checksum.
- **Merge rule:** this spec edits no shared file directly. Contract fields it needs (A-02) go through `data-contracts`, and new Limits_Parameters (A-03) go through the `infrastructure-security` Request_Register. Both merge before the code that depends on them.

**Out of scope:**

- Observed or measured demand data. This is post-MVP (`product.md`).
- Drawing zones, linking Gateway_Edges, zone set validation and the zone set, demand-inputs and study-area APIs, including the `zones.manage` and `demand.edit` permission checks. These belong to `geospatial-persistence`.
- The demand editing UI: the zone drawing tool, the read-only zone layer, Traffic_Input marking, the OD table editor and the desire-line view. These belong to `2d-editor`.
- The `ZoneSet`, `Zone`, `TrafficInput`, `OdMatrix`, `VehicleClass`, `VTYPE_DEFAULTS`, `MAX_ZONES`, Demand_Request and `DemandRevisionManifest` schemas and constants. These belong to `data-contracts`.
- The demand comparison of two runs that differ only in demand revision (D-14, P1). This belongs to `scenario-comparison`.
- Starting, running or rerouting SUMO simulation runs, and the run-time handling of unroutable trips on a candidate network. These belong to `simulation-lifecycle`.
- Buses. Buses come only from scenario transit lines, routes, stops and headways, which are scenario content and belong to `2d-editor` and `simulation-lifecycle`.
- Network preparation, network revision manifests and the scenario version API that references a `demandRevisionId`. These belong to `geospatial-persistence`.
- Displaying the synthetic-demand label in the UI and in AI output. This belongs to `3d-playback`, `scenario-comparison`, `ai-planning-agent` and `ai-evaluation-agent`.
- Buckets, tables, IAM and parameter resources. These belong to `infrastructure-security`.

## Glossary

- **Demand_Builder**: The Python 3.12 package and CLI in `packages/demand` that takes a Demand_Request, validates the OD_Matrix, generates trips with `od2trips`, routes them with `duarouter`, validates the result and writes a demand revision.
- **Demand_Request**: The validated input to the Demand_Builder: `projectId`, `networkRevisionId`, `zoneSetRevisionId`, the Traffic_Inputs, the OD_Matrix, the Time_Profile and `seed`, plus an optional `correlationId`.
- **Zone**: One SUMO traffic assignment zone (TAZ) in a Zone_Set, with a unique `zoneId`, a unique name, a kind (Internal_Zone or Surrounding_Zone), a set of Source_Edges and a set of Sink_Edges.
- **Internal_Zone**: A Zone inside the study area whose Source_Edges and Sink_Edges are the network edges inside the Zone polygon.
- **Surrounding_Zone**: A Zone outside the study area, such as Zona Centro, Otay, Playas or the San Ysidro / El Chaparral border crossing, linked to one or more Gateway_Edges.
- **Gateway_Edge**: An edge of the network revision on the study area boundary that an Admin links to a Surrounding_Zone, through which the trips of that Surrounding_Zone enter or leave the network.
- **Source_Edges**: The edges where the trips of a Zone depart. For an Internal_Zone, the network edges inside the Zone polygon. For a Surrounding_Zone, the Gateway_Edges of that Zone marked SOURCE by a Traffic_Input.
- **Sink_Edges**: The edges where the trips of a Zone arrive. For an Internal_Zone, the network edges inside the Zone polygon. For a Surrounding_Zone, the Gateway_Edges of that Zone marked SINK by a Traffic_Input.
- **Zone_Set**: An immutable, versioned set of at most `MAX_ZONES` Zones for one network revision, identified by `zoneSetRevisionId` with prefix `zones-`, stored in the Artifact_Bucket as `zones.geojson` and a generated TAZ XML file (`zones.taz.xml`) with a checksummed manifest, and produced by `geospatial-persistence`.
- **Traffic_Input**: A boundary edge of the network revision, linked to one Surrounding_Zone and marked SOURCE (traffic enters), SINK (traffic leaves) or both.
- **Vehicle_Class**: One value of the `VehicleClass` Contract enum, matching a SUMO vClass: `passenger`, `taxi`, `motorcycle`, `delivery`, `truck`, `trailer`, `coach`, and `bicycle` (P1). `bus` is not a Vehicle_Class of OD demand.
- **VType_Defaults_Table**: The versioned Contract constant `VTYPE_DEFAULTS` that fixes, per Vehicle_Class, the SUMO vType attributes `length`, `maxSpeed`, `accel`, `decel` and `sigma`, with a `version` string.
- **Time_Profile**: The simulation window and its split: `timeWindow` (`startSeconds`, `endSeconds`), `sliceSeconds`, and `sliceShares`, the ordered list of the fraction of each OD_Cell volume assigned to each Time_Slice.
- **Time_Slice**: One interval of length `sliceSeconds` inside `timeWindow`, numbered from 0 in time order.
- **OD_Matrix**: The list of OD_Cells of a Demand_Request.
- **OD_Cell**: One entry of the OD_Matrix: `originZoneId`, `destinationZoneId`, `vehicleClass` and `vehiclesPerHour`, a non-negative integer.
- **Through_Traffic**: OD_Cells whose origin and destination are two different Surrounding_Zones.
- **Cell_Trip_Total**: The number of trips one OD_Cell generates over the whole `timeWindow`: `vehiclesPerHour` multiplied by (`endSeconds` minus `startSeconds`) divided by 3600.
- **Slice_Allocation**: The integer trip count per Time_Slice for one OD_Cell, computed by the largest-remainder method from the Cell_Trip_Total and the `sliceShares` normalized by their sum, with ties broken by lower Time_Slice index.
- **Generator_Version**: The pair `generator.name` `simtj-demand` and `generator.version`, the semantic version of `packages/demand`, recorded in the Demand_Manifest.
- **Input_Fingerprint**: The `sha256:<64 hex>` hash of the canonical JSON of `networkRevisionId`, `zoneSetRevisionId`, the Traffic_Inputs, the OD_Matrix, the Time_Profile, `seed`, Generator_Version, the SUMO version and the VType_Defaults_Table `version`.
- **Demand_Manifest**: The `DemandRevisionManifest` Contract document stored as `manifest.json` under the demand revision prefix.
- **Demand_Pointer**: The Projects_Table item for one demand revision, holding `demandRevisionId`, `networkRevisionId`, `zoneSetRevisionId`, `inputFingerprint`, `manifestS3Key`, `manifestChecksum`, `synthetic` and `status`.
- **Routability_Checker**: The function in `packages/demand` that counts, for a given route file and SUMO network, how many trips have a valid route, in total and per Vehicle_Class.
- **Unroutable_Trip**: A generated trip for which `duarouter` finds no connected route permitted for the trip's Vehicle_Class between its origin and destination edges on the target network.
- **Synthetic_Label**: The Contract_Constants value `SYNTHETIC_DEMAND` that marks demand as generated, not observed.
- **Zona_Rio_Demand_Fixture**: The small committed baseline demand revision for the Zona Río fixture network and fixture zone set, stored under `fixtures/zona-rio/demand/` with its Demand_Request inputs, Demand_Manifest and checksums.
- **Projects_Table**, **Artifact_Bucket**, **Limits_Parameters**, **Request_Register**: As defined in `.kiro/specs/infrastructure-security/requirements.md`.
- **Contract**, **Contract_Constants**, **Key_Builder**, **Error_Envelope**: As defined in `.kiro/specs/data-contracts/requirements.md`.
- **Network_Manifest**: As defined in `.kiro/specs/geospatial-persistence/requirements.md`.
- **study area**, **network revision**, **demand revision**, **scenario**, **scenario version**, **patch set**, **run**, **baseline**, **candidate**, **result manifest**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`.
- **Default_Assumptions**: The versioned table `DEFAULT_ASSUMPTIONS` in `packages/demand` that fixes every volume rule of a default demand (Requirement 16 criterion 2), identified by `assumptionsVersion`.
- **Default_Demand_Inputs**: The `DefaultDemandInputs` Contract document that `geospatial-persistence` hands to the Demand_Builder for a default build: `networkRevisionId`, `zoneSetRevisionId`, `assumptionsVersion` and the list of Gateway_Edges, each with its `zoneId`, `edgeId` and direction (`IN`, `OUT` or `BOTH`).
- **Default_Profile**: The `assumptions.defaultProfile` object of a default Demand_Manifest, recording every Default_Assumptions value used and the per-Gateway_Edge capacities.

## Requirements

### Requirement 1: Build a demand revision for a READY network revision and zone set (REQ-SYNTHETIC-DEMAND-01, P0)

**User Story:** As a simulation pipeline, I want a demand revision built against one exact network revision and zone set revision, so that every run has traffic that fits the network it runs on.

#### Acceptance Criteria

1. WHEN the Demand_Builder receives a Demand_Request, THE Demand_Builder SHALL validate the Demand_Request against its Contract in `packages/contracts` before reading any network or zone set artifact.
2. IF the Demand_Request contains an undeclared property, a missing field or a value outside its declared bounds, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and a `fieldErrors` entry naming the JSON path of each invalid field.
3. IF the network revision named by `networkRevisionId` does not belong to a study area with `status` `READY`, THEN THE Demand_Builder SHALL reject the Demand_Request with code `NETWORK_NOT_READY` and write no artifact.
4. WHEN the Demand_Builder reads the `network.net.xml` artifact, THE Demand_Builder SHALL verify the artifact's SHA-256 against the `checksum` in the Network_Manifest before generating trips.
5. IF the network artifact checksum does not match the Network_Manifest, THEN THE Demand_Builder SHALL stop the build with code `NETWORK_CHECKSUM_MISMATCH` and `retryable` `false`.
6. IF the Zone_Set named by `zoneSetRevisionId` does not exist with `status` `READY` in the same project, THEN THE Demand_Builder SHALL reject the Demand_Request with code `ZONE_SET_NOT_READY` and write no artifact.
7. IF the Zone_Set named by `zoneSetRevisionId` is scoped to a network revision other than `networkRevisionId`, THEN THE Demand_Builder SHALL reject the Demand_Request with code `ZONE_SET_NETWORK_MISMATCH` and write no artifact.
8. WHEN the Demand_Builder reads the `zones.taz.xml` artifact, THE Demand_Builder SHALL verify the artifact's SHA-256 against the checksum in the Zone_Set manifest and stop the build with code `ZONE_SET_CHECKSUM_MISMATCH` and `retryable` `false` on a mismatch.
9. WHEN a build that passed validation starts persistence, THE Demand_Builder SHALL assign a server-generated `demandRevisionId` with prefix `demand-` before the first upload and record the input `networkRevisionId` and `zoneSetRevisionId` in the Demand_Manifest.
10. THE Demand_Builder SHALL accept `seed` as an integer from 0 to 2147483647 inclusive and `timeWindow` with `startSeconds` at least 0 and `endSeconds` greater than `startSeconds`.

### Requirement 2: Deterministic generation (REQ-SYNTHETIC-DEMAND-02, P0)

**User Story:** As a planner comparing runs, I want the same inputs to produce the same demand byte for byte, so that a difference between runs never comes from the traffic generator.

#### Acceptance Criteria

1. WHEN two builds have the same Input_Fingerprint, THE Demand_Builder SHALL produce byte-identical `vtypes.add.xml`, `trips.trips.xml` and `routes.rou.xml` artifacts with equal `sha256:` checksums.
2. THE Demand_Builder SHALL pass the Demand_Request `seed` to both `od2trips` and `duarouter` and use no other source of randomness.
3. THE Demand_Builder SHALL write route artifacts in a canonical form that excludes generation timestamps, host names, absolute file paths and any other value that differs between machines or executions.
4. WHEN two builds differ only in `seed`, THE Demand_Builder SHALL produce different Input_Fingerprint values.
5. THE Demand_Builder SHALL compute the Input_Fingerprint from canonical JSON with sorted object keys, OD_Cells sorted by (`originZoneId`, `destinationZoneId`, `vehicleClass`) and Traffic_Inputs sorted by `edgeId`, so that reordering keys, OD_Cells or Traffic_Inputs yields the same Input_Fingerprint.
6. THE `packages/demand` test suite SHALL include a test that builds the Zona_Rio_Demand_Fixture inputs twice in separate processes and asserts equal checksums for every artifact.
7. FOR ALL valid Demand_Requests generated by Hypothesis within the Requirement 1, Requirement 5 and Requirement 11 bounds (`seed` from 0 to 2147483647, the `networkRevisionId` of the committed Zona Río network fixture, a bounded Zone_Set of 1 to `MAX_ZONES` Zones built from edges of that fixture network with at least one Internal_Zone and every Zone holding at least one Source_Edge or Sink_Edge, Surrounding_Zones linked only to boundary edges of that fixture network, a valid Time_Profile whose `timeWindow` length is at most `maxDemandWindowSeconds`, and an OD_Matrix over those Zones with Vehicle_Classes other than `bus` whose Cell_Trip_Total sum is at most `maxDemandTrips`), building the demand twice with the same Demand_Request SHALL produce byte-identical `vtypes.add.xml`, `trips.trips.xml` and `routes.rou.xml` artifacts with equal `sha256:` checksums (property test, Hypothesis under pytest in `packages/demand`, default budget of 100 examples; `od2trips` and `duarouter` run against the small Zona Río fixture network so the property stays fast).
8. FOR ALL pairs of valid Demand_Requests drawn from the same generators that differ only in `seed`, each resulting Demand_Manifest SHALL record the `seed` of its own Demand_Request, and every `artifacts` entry `checksum` SHALL equal the SHA-256 of the bytes written for that artifact (property test, same generators, fixture network and 100-example budget as criterion 7).

### Requirement 3: Assumptions recorded in the Demand_Manifest (REQ-SYNTHETIC-DEMAND-03, P0)

**User Story:** As a user reading a result, I want to see how the demand was made, so that I can answer "where did this traffic come from?".

#### Acceptance Criteria

1. WHEN a build succeeds, THE Demand_Builder SHALL write a Demand_Manifest containing `demandRevisionId`, `networkRevisionId`, `zoneSetRevisionId`, `generator` (`name`, `version`), `seed`, `timeWindow`, `tripCount`, `artifacts`, `synthetic` and `createdAt`.
2. WHEN a build succeeds, THE Demand_Builder SHALL record in the Demand_Manifest `assumptions` object the generation method `ZONES_OD2TRIPS_DUAROUTER`, the `zoneSetRevisionId`, the OD totals per Vehicle_Class, the VType_Defaults_Table `version`, the Time_Profile and the SUMO version used (A-02).
3. THE Demand_Builder SHALL compute the OD total of each Vehicle_Class in `assumptions` as the sum of the Cell_Trip_Totals of the OD_Cells of that Vehicle_Class.
4. WHEN a build succeeds, THE Demand_Builder SHALL list each artifact in `artifacts` as `{ "role", "s3Key", "checksum", "bytes" }`, with roles `odInputs`, `vtypes`, `trips` and `routes`.
5. WHEN a build succeeds, THE Demand_Builder SHALL write the canonical JSON of the Traffic_Inputs, OD_Matrix and Time_Profile used by the build as the `odInputs` artifact, so that the build can be reproduced from the Demand_Manifest alone.
6. WHEN the Demand_Builder writes a Demand_Manifest, THE Demand_Builder SHALL validate the Demand_Manifest against the `DemandRevisionManifest` Contract before upload.

### Requirement 4: Routability validation and failure threshold (REQ-SYNTHETIC-DEMAND-04, P0)

**User Story:** As a planner, I want unroutable trips counted and reported, so that broken demand never passes as valid.

#### Acceptance Criteria

1. WHEN `duarouter` finishes, THE Routability_Checker SHALL count `requestedTrips`, `routedTrips` and `unroutableTrips`, with `requestedTrips` equal to `routedTrips` plus `unroutableTrips`.
2. WHEN a build succeeds, THE Demand_Builder SHALL record `requestedTrips`, `routedTrips`, `unroutableTrips`, the same three counts per Vehicle_Class, and the ID list of Unroutable_Trips in the Demand_Manifest `routability` object (A-02).
3. IF `unroutableTrips` divided by `requestedTrips` exceeds the Limits_Parameters value `maxUnroutableFraction`, THEN THE Demand_Builder SHALL mark the build `FAILED` with code `DEMAND_UNROUTABLE_THRESHOLD`, `retryable` `false`, and the total and per-Vehicle_Class counts in the error details.
4. WHILE `unroutableTrips` is greater than 0 and within `maxUnroutableFraction`, THE Demand_Builder SHALL keep the counts in the Demand_Manifest and exclude only the listed Unroutable_Trips from `routes.rou.xml`.
5. THE Demand_Builder SHALL set `tripCount` in the Demand_Manifest equal to `routedTrips`.
6. IF `routedTrips` is 0, THEN THE Demand_Builder SHALL mark the build `FAILED` with code `DEMAND_EMPTY`.

### Requirement 5: Trip count cap and bounded inputs (REQ-SYNTHETIC-DEMAND-05, P0)

**User Story:** As an operator, I want demand size bounded, so that one build cannot produce a run that exceeds compute or cost limits.

#### Acceptance Criteria

1. IF the sum of the Cell_Trip_Totals of all OD_Cells exceeds the Limits_Parameters value `maxDemandTrips`, THEN THE Demand_Builder SHALL reject the Demand_Request with code `DEMAND_TRIP_CAP_EXCEEDED` and the computed total in the error details before calling `od2trips`.
2. IF `endSeconds` minus `startSeconds` exceeds the Limits_Parameters value `maxDemandWindowSeconds`, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and path `/timeProfile/timeWindow`.
3. IF the OD_Matrix contains more OD_Cells than the number of Zones squared multiplied by the number of Vehicle_Classes, or two OD_Cells with the same (`originZoneId`, `destinationZoneId`, `vehicleClass`), THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and path `/odMatrix`.
4. IF `od2trips` or `duarouter` runs longer than the Limits_Parameters value `maxDemandBuildSeconds`, THEN THE Demand_Builder SHALL stop the subprocess, mark the build `FAILED` with code `DEMAND_BUILD_TIMEOUT` and `retryable` `true`, and write no Demand_Pointer.
5. IF `od2trips` or `duarouter` exits with a non-zero code, THEN THE Demand_Builder SHALL mark the build `FAILED` with code `DEMAND_TOOL_FAILED` and the tool name, without including raw tool output in the error message.
6. THE Demand_Builder SHALL record the measured build duration in milliseconds and the routed trip count in its completion log entry.

### Requirement 6: Immutable persistence, S3 first then DynamoDB pointer (REQ-SYNTHETIC-DEMAND-06, P0)

**User Story:** As a run pipeline, I want a demand revision that cannot change after it is published, so that a referenced revision always means the same traffic.

#### Acceptance Criteria

1. WHEN a build passes validation, THE Demand_Builder SHALL upload `od-inputs.json`, `vtypes.add.xml`, `trips.trips.xml`, `routes.rou.xml` and then `manifest.json` to the Artifact_Bucket at Key_Builder keys under `projects/{projectId}/demand/{demandRevisionId}/` before writing the Demand_Pointer.
2. WHEN all five uploads succeed, THE Demand_Builder SHALL write the Demand_Pointer with `status` `READY` using a conditional write that requires no existing item with the same `demandRevisionId`.
3. THE Demand_Builder SHALL upload each S3 object with a condition that the key does not already exist, so that no demand artifact is overwritten.
4. WHEN a Demand_Request has an Input_Fingerprint equal to that of an existing `READY` Demand_Pointer for the same project, THE Demand_Builder SHALL return the existing `demandRevisionId` and write no new artifact.
5. IF any upload or the Demand_Pointer write fails, THEN THE Demand_Builder SHALL delete the objects it uploaded under the new `demandRevisionId` prefix and report code `DEMAND_PERSIST_FAILED` with `retryable` `true`.
6. THE Demand_Builder SHALL keep each Demand_Pointer item under 400KB by storing the OD_Matrix, route data and Unroutable_Trip ID lists only in S3.

### Requirement 7: Synthetic label on every output (REQ-SYNTHETIC-DEMAND-07, P0)

**User Story:** As a user, I want demand always labeled synthetic, so that I never mistake generated traffic for observed city conditions.

#### Acceptance Criteria

1. THE Demand_Builder SHALL set `synthetic` to `true` in every Demand_Manifest and every Demand_Pointer.
2. THE Demand_Builder SHALL write the Synthetic_Label `SYNTHETIC_DEMAND` as `dataLabel` in every Demand_Manifest and every Demand_Pointer (A-02).
3. IF a Demand_Request or CLI option attempts to set `synthetic` to `false` or to mark OD_Matrix volumes as observed counts, THEN THE Demand_Builder SHALL reject the input with code `VALIDATION_ERROR` and path `/synthetic`.
4. THE Demand_Builder SHALL write an XML comment `SYNTHETIC_DEMAND: generated, not observed` as the first child of `routes.rou.xml`, using the same fixed text in every build so that determinism holds.
5. THE `packages/demand` public read function SHALL return `synthetic` and `dataLabel` with every demand revision it returns, so that each consumer receives the Synthetic_Label without a second lookup.

### Requirement 8: Committed Zona Río baseline demand fixture (REQ-SYNTHETIC-DEMAND-08, P0)

**User Story:** As a development agent, I want a small committed demand fixture for Zona Río, so that tests and the end-to-end slice run without a live build.

#### Acceptance Criteria

1. THE Zona_Rio_Demand_Fixture SHALL contain `od-inputs.json`, `vtypes.add.xml`, `trips.trips.xml`, `routes.rou.xml`, `manifest.json` and a `CHECKSUMS` file listing the `sha256:` checksum of each artifact.
2. THE Zona_Rio_Demand_Fixture `manifest.json` SHALL validate against the `DemandRevisionManifest` Contract and reference the `networkRevisionId` of the committed Zona Río network fixture and the `zoneSetRevisionId` of the committed Zona Río zone set fixture.
3. THE Zona_Rio_Demand_Fixture `od-inputs.json` SHALL contain at least one Internal_Zone origin, one Surrounding_Zone linked to at least one Gateway_Edge, one Through_Traffic OD_Cell, and OD_Cells of the Vehicle_Classes `passenger` and `truck`.
4. THE Zona_Rio_Demand_Fixture SHALL total less than 1 MB across all files.
5. THE `packages/demand` test suite SHALL include a test that rebuilds the Zona_Rio_Demand_Fixture from the inputs in its `manifest.json` and `od-inputs.json` and asserts that every rebuilt checksum equals the value in `CHECKSUMS`.
6. IF the rebuilt checksum differs from `CHECKSUMS`, THEN THE test SHALL fail and print the artifact role and both checksums.

### Requirement 9: Demand reuse across baseline and candidate runs (REQ-SYNTHETIC-DEMAND-09, P0)

**User Story:** As a planner comparing a candidate to its baseline, I want both runs to use the same demand revision, so that measured differences come from the patch set and not from different traffic.

#### Acceptance Criteria

1. THE Demand_Builder SHALL build demand revisions only from a network revision, a Zone_Set and demand inputs, so that a patch set or scenario version never triggers a new demand revision.
2. WHEN saved demand edits produce a Demand_Request with a new Input_Fingerprint, THE Demand_Builder SHALL build a new demand revision and leave every existing demand revision and every patch set unchanged.
3. WHEN a caller reads a demand revision by `demandRevisionId`, THE `packages/demand` read function SHALL return the same artifact checksums for every read.
4. WHEN the Routability_Checker is called with a demand revision route file and a candidate network, THE Routability_Checker SHALL return `requestedTrips`, `routedTrips`, `unroutableTrips`, the per-Vehicle_Class counts and the Unroutable_Trip IDs without modifying the demand revision's S3 objects, Demand_Manifest or Demand_Pointer.
5. THE Routability_Checker SHALL return every Unroutable_Trip ID it finds, so that `simulation-lifecycle` can report the count instead of dropping trips silently.
6. IF the Routability_Checker cannot parse the candidate network, THEN THE Routability_Checker SHALL raise code `NETWORK_PARSE_FAILED` instead of returning zero unroutable trips.

### Requirement 10: Errors, correlation and sanitized logs (REQ-SYNTHETIC-DEMAND-10, P1)

**User Story:** As an operator, I want build failures that are machine-readable and traceable, so that I can find and fix a failed build without leaking data.

#### Acceptance Criteria

1. IF a build fails, THEN THE Demand_Builder SHALL return an Error_Envelope with a stable `code`, a `message`, the `correlationId` and `retryable`.
2. WHEN a Demand_Request carries a `correlationId`, THE Demand_Builder SHALL include the `correlationId` in every log entry and in the Demand_Manifest `provenance.correlationId` field (A-02).
3. IF a Demand_Request carries no `correlationId`, THEN THE Demand_Builder SHALL generate one and use the generated value for the rest of the build.
4. THE Demand_Builder SHALL log only `correlationId`, `projectId`, `networkRevisionId`, `zoneSetRevisionId`, `demandRevisionId`, `seed`, durations, trip counts and failure code, and exclude credentials, presigned URLs, OD_Matrix contents and raw tool output.
5. WHEN a build fails after the Demand_Builder assigned a `demandRevisionId`, THE Demand_Builder SHALL record a Demand_Pointer with `status` `FAILED` and the failure `code`, so that a failed build is visible and never reported as a success.
6. IF a build fails before persistence starts, THEN THE Demand_Builder SHALL return the Error_Envelope without a `demandRevisionId` and write no Demand_Pointer.

### Requirement 11: OD matrix and time profile validation (REQ-SYNTHETIC-DEMAND-11, P0)

**User Story:** As a Scenario Admin entering assumed traffic volumes, I want invalid OD data rejected with a clear code, so that a build never runs on volumes that do not fit the zone set.

#### Acceptance Criteria

1. IF an OD_Cell `originZoneId` or `destinationZoneId` names no Zone in the Zone_Set, THEN THE Demand_Builder SHALL reject the Demand_Request with code `OD_UNKNOWN_ZONE` and the path of the OD_Cell.
2. IF an OD_Cell `vehiclesPerHour` is negative or not an integer, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and path `/odMatrix/{index}/vehiclesPerHour`.
3. IF an OD_Cell `vehicleClass` is `bus`, THEN THE Demand_Builder SHALL reject the Demand_Request with a `fieldErrors` entry at the path of the OD_Cell, a message stating that buses come from scenario transit lines, and the top-level code that criteria 15 and 16 assign.
4. IF an OD_Cell names the same Surrounding_Zone as `originZoneId` and `destinationZoneId`, THEN THE Demand_Builder SHALL reject the Demand_Request with code `OD_SURROUNDING_SELF_PAIR` and the path of the OD_Cell.
5. IF an OD_Cell with `vehiclesPerHour` greater than 0 has an origin Zone with no Source_Edges, THEN THE Demand_Builder SHALL reject the Demand_Request with code `ZONE_HAS_NO_SOURCE` and the `zoneId`.
6. IF an OD_Cell with `vehiclesPerHour` greater than 0 has a destination Zone with no Sink_Edges, THEN THE Demand_Builder SHALL reject the Demand_Request with code `ZONE_HAS_NO_SINK` and the `zoneId`.
7. IF a Traffic_Input edge is not a Gateway_Edge of the Surrounding_Zone the Traffic_Input is linked to, THEN THE Demand_Builder SHALL reject the Demand_Request with code `TRAFFIC_INPUT_NOT_GATEWAY` and the `edgeId`.
8. IF `endSeconds` minus `startSeconds` is not a positive multiple of 3600, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and path `/timeProfile/timeWindow`, so that every Cell_Trip_Total is an integer.
9. IF `sliceSeconds` does not divide `endSeconds` minus `startSeconds`, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and path `/timeProfile`.
10. IF any `sliceShares` value is negative, or the `sliceShares` do not sum to 1 within 0.0001, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and path `/timeProfile/sliceShares`.
11. WHEN the Demand_Request omits the Time_Profile, THE Demand_Builder SHALL apply the default Time_Profile of A-07 and record the applied Time_Profile in the Demand_Manifest `assumptions`.
12. FOR ALL OD_Matrices generated by Hypothesis that are valid except for exactly one injected defect (an unknown Zone, a negative or fractional `vehiclesPerHour`, a `bus` OD_Cell, a Surrounding_Zone self-pair, or `sliceShares` that do not sum to 1), THE Demand_Builder SHALL reject the Demand_Request with the code this requirement assigns to that defect and call neither `od2trips` nor `duarouter` (property test, Hypothesis under pytest in `packages/demand`, default budget of 100 examples, pure validation with no SUMO subprocess).
13. IF `startSeconds` or `sliceSeconds` is not a multiple of 60, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and path `/timeProfile`.
14. IF the length of `sliceShares` differs from the number of Time_Slices, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and path `/timeProfile/sliceShares`.
15. IF every field error found in a Demand_Request is a `bus` OD_Cell, THEN THE Demand_Builder SHALL reject the Demand_Request with top-level code `OD_BUS_NOT_ALLOWED` and one `fieldErrors` entry at `/odMatrix/{index}/vehicleClass` for each `bus` OD_Cell.
16. IF the field errors found in a Demand_Request include a `bus` OD_Cell and at least one other defect, THEN THE Demand_Builder SHALL reject the Demand_Request with top-level code `VALIDATION_ERROR` and a `fieldErrors` entry for every defect, including each `bus` OD_Cell.

### Requirement 12: Vehicle classes and vType defaults (REQ-SYNTHETIC-DEMAND-12, P0)

**User Story:** As a planner, I want each vehicle class to use fixed, versioned vehicle parameters, so that runs are comparable and I can see which vehicle assumptions were used.

#### Acceptance Criteria

1. THE Demand_Builder SHALL accept the Vehicle_Classes `passenger`, `taxi`, `motorcycle`, `delivery`, `truck`, `trailer` and `coach` in OD_Cells.
2. WHERE bicycle demand is enabled (P1), THE Demand_Builder SHALL accept the Vehicle_Class `bicycle` in OD_Cells.
3. IF an OD_Cell `vehicleClass` is not a value of the `VehicleClass` Contract enum, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and path `/odMatrix/{index}/vehicleClass`.
4. WHEN a build runs, THE Demand_Builder SHALL write `vtypes.add.xml` with one vType per Vehicle_Class present in the OD_Matrix, whose `id` is the Vehicle_Class name, whose `vClass` is the matching SUMO vClass, and whose `length`, `maxSpeed`, `accel`, `decel` and `sigma` equal the VType_Defaults_Table values for that Vehicle_Class.
5. THE Demand_Builder SHALL assign every generated trip the vType of the Vehicle_Class of the OD_Cell that produced the trip.
6. IF the Demand_Request supplies vType attribute values, THEN THE Demand_Builder SHALL reject the Demand_Request with code `VALIDATION_ERROR` and path `/vTypes`, so that only the VType_Defaults_Table defines vehicle parameters.

### Requirement 13: Surrounding-zone trips use only their gateway edges (REQ-SYNTHETIC-DEMAND-13, P0)

**User Story:** As a planner modeling traffic from Otay, Playas or the border crossing, I want those trips to enter and leave only through the boundary roads I linked, so that outside traffic reaches the study area where it really does.

#### Acceptance Criteria

1. WHEN `od2trips` generates a trip whose origin is a Surrounding_Zone, THE Demand_Builder SHALL use as the trip's origin edge one of the Gateway_Edges of that Surrounding_Zone marked SOURCE by a Traffic_Input.
2. WHEN `od2trips` generates a trip whose destination is a Surrounding_Zone, THE Demand_Builder SHALL use as the trip's destination edge one of the Gateway_Edges of that Surrounding_Zone marked SINK by a Traffic_Input.
3. WHEN `od2trips` generates a trip whose origin is an Internal_Zone, THE Demand_Builder SHALL use as the trip's origin edge one of the Source_Edges of that Internal_Zone.
4. WHEN `od2trips` generates a trip whose destination is an Internal_Zone, THE Demand_Builder SHALL use as the trip's destination edge one of the Sink_Edges of that Internal_Zone.
5. WHEN the Demand_Builder generates the TAZ input for `od2trips`, THE Demand_Builder SHALL list, for each Surrounding_Zone, only the Traffic_Input edges marked SOURCE as sources and only the Traffic_Input edges marked SINK as sinks.

### Requirement 14: Truck and trailer lane permissions (REQ-SYNTHETIC-DEMAND-14, P0)

**User Story:** As a planner, I want trucks and trailers kept off streets where they are banned, so that freight routes follow the network rules.

#### Acceptance Criteria

1. WHEN `duarouter` routes a trip of Vehicle_Class `truck` or `trailer`, THE Demand_Builder SHALL route the trip only over lanes whose permissions allow the matching SUMO vClass in the network revision.
2. IF no route permitted for a trip's Vehicle_Class exists between the trip's origin and destination edges, THEN THE Demand_Builder SHALL count the trip as an Unroutable_Trip of that Vehicle_Class and list its ID in the Demand_Manifest `routability` object.
3. IF a trip's origin or destination edge has no lane that allows the trip's Vehicle_Class, THEN THE Demand_Builder SHALL count the trip as an Unroutable_Trip of that Vehicle_Class.
4. THE Demand_Builder SHALL keep the per-Vehicle_Class `requestedTrips` equal to the per-Vehicle_Class `routedTrips` plus `unroutableTrips`, so that no trip is dropped without being counted.
5. FOR ALL routed trips of Vehicle_Class `truck` or `trailer` in builds drawn from the Requirement 2 criterion 7 generators, every edge of the route SHALL have at least one lane that allows the trip's SUMO vClass in the network revision (property test, Hypothesis under pytest in `packages/demand`, same fixture network and 100-example budget as Requirement 2 criterion 7).

### Requirement 15: OD conservation and zone edge membership properties (REQ-SYNTHETIC-DEMAND-15, P0)

**User Story:** As a planner, I want the generated trips to match the OD matrix I entered and start and end in the right zones, so that the demand is exactly the assumption I recorded.

#### Acceptance Criteria

1. WHEN the Demand_Builder prepares the `od2trips` input, THE Demand_Builder SHALL pass each OD_Cell's Slice_Allocation as integer trip counts per Time_Slice, so that `od2trips` applies no randomized rounding.
2. FOR ALL valid Demand_Requests drawn from the Requirement 2 criterion 7 generators, for every OD_Cell and every Time_Slice, the number of trips in `trips.trips.xml` with that OD_Cell's origin Zone, destination Zone and Vehicle_Class and a departure time inside that Time_Slice SHALL equal the Slice_Allocation count n, where n differs from the Cell_Trip_Total multiplied by the normalized slice share by less than 1, and the sum of n over all Time_Slices SHALL equal the Cell_Trip_Total exactly (property test, Hypothesis under pytest in `packages/demand`, same fixture network and 100-example budget as Requirement 2 criterion 7).
3. FOR ALL Cell_Trip_Totals from 0 to `maxDemandTrips` and all valid `sliceShares`, the Slice_Allocation SHALL return non-negative integers whose sum equals the Cell_Trip_Total and each of which differs from the Cell_Trip_Total multiplied by its normalized slice share by less than 1 (property test, Hypothesis under pytest in `packages/demand`, default budget of 100 examples, pure function with no SUMO subprocess).
4. FOR ALL trips in `trips.trips.xml` of builds drawn from the Requirement 2 criterion 7 generators, the trip's origin edge SHALL belong to the Source_Edges of the trip's origin Zone (the SOURCE-marked Gateway_Edges for a Surrounding_Zone), and the trip's destination edge SHALL belong to the Sink_Edges of the trip's destination Zone (the SINK-marked Gateway_Edges for a Surrounding_Zone) (property test, Hypothesis under pytest in `packages/demand`, same fixture network and 100-example budget as Requirement 2 criterion 7).

### Requirement 16: Default synthetic demand builder (REQ-SYNTHETIC-DEMAND-16, P0)

**User Story:** As a planner opening a fresh study area, I want a synthetic demand revision built for me from documented assumptions, so that I can create my first scenario without drawing zones or typing OD volumes, while still seeing that every volume is an assumption (D-15).

#### Acceptance Criteria

1. THE Demand_Builder SHALL provide a pure function `build_default_request` in `packages/demand` that takes the parsed network of a `READY` network revision, the Default_Demand_Inputs and the Default_Assumptions, and returns a Demand_Request, and WHEN `run_build` receives that Demand_Request, THE Demand_Builder SHALL build, route, validate and persist it through the same pipeline, validation layers and failure rules as a user-supplied Demand_Request, with no second build path.
2. THE Default_Assumptions SHALL be one versioned table `DEFAULT_ASSUMPTIONS` in `packages/demand`, keyed by `assumptionsVersion`, holding one row per published version: `default-demand-1.0.0` and `default-demand-1.1.0` (3d-sumo-scene Requirement 14, D-15 successor). Each row holds: the vehicles-per-hour rate per lane for each road class (proposed `primary` 400, `secondary` 300, `tertiary` 200, every other type 100), the cap per Gateway_Edge (proposed 1200), the Vehicle_Class split (`default-demand-1.0.0`: `passenger` 0.92 and `truck` 0.08; `default-demand-1.1.0`: `passenger` 0.87, `motorcycle` 0.05 and `truck` 0.08), the through-traffic share (proposed 0.30), the intrazonal share (proposed 0.15), the Time_Profile (the A-07 default), `seed` 42 and the trip budget (proposed half of `maxDemandTrips`), with every value other than the Vehicle_Class split equal in both rows, so that no volume of a default demand comes from a value outside the table. The `default-demand-1.0.0` row SHALL never change, and `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` SHALL name the row used for new builds (Contract constant, A-15); a build SHALL read the row named by the `assumptionsVersion` of its Default_Demand_Inputs.
3. WHEN `build_default_request` computes the capacity of a Gateway_Edge, THE Demand_Builder SHALL set it to the lesser of the Gateway_Edge cap and the number of lanes of that edge that allow `passenger`, multiplied by the rate of the road class read from the network edge `type`, with an unlisted or missing `type` taking the rate "every other type".
4. WHEN `build_default_request` receives a Gateway_Edge with no lane that allows `passenger`, or an `edgeId` that is not an edge of the network, THE Demand_Builder SHALL leave it out of the Traffic_Inputs and count it in `excludedGatewayEdges` of the Default_Profile, and SHALL NOT fail the build for that reason alone.
5. WHEN `build_default_request` builds Traffic_Inputs, THE Demand_Builder SHALL write one Traffic_Input per supplied Gateway_Edge that passes criterion 4, marked SOURCE where the Default_Demand_Inputs direction is `IN`, SINK where it is `OUT` and both where it is `BOTH`, so that the Demand_Builder computes no boundary geometry itself.
6. WHEN `build_default_request` builds the OD_Matrix, THE Demand_Builder SHALL compute one pair volume per (origin Zone, destination Zone) as follows, with all volumes in vehicles per hour: (a) a Surrounding_Zone with SOURCE capacity `c` sends `c` multiplied by (1 minus the through-traffic share) to the Internal_Zone and `c` multiplied by the through-traffic share to the other Surrounding_Zones that have SINK capacity, in proportion to their SINK capacity; (b) the Internal_Zone sends to each Surrounding_Zone with SINK capacity a volume in proportion to that SINK capacity, with a total equal to the sum of the SOURCE capacities multiplied by (1 minus the through-traffic share); (c) the Internal_Zone sends to itself the sum of the SOURCE capacities multiplied by the intrazonal share. THE Demand_Builder SHALL then split each pair volume among the Vehicle_Classes of the Vehicle_Class split of the row named by `assumptionsVersion` with the largest-remainder method (`passenger` and `truck` under `default-demand-1.0.0`; `passenger`, `motorcycle` and `truck` under `default-demand-1.1.0`, ties to the earlier of that order), so that every `vehiclesPerHour` is a non-negative integer and the classes sum to the pair volume.
7. WHEN the sum of the Cell_Trip_Totals of the default OD_Matrix exceeds the trip budget, THE Demand_Builder SHALL scale every `vehiclesPerHour` by the integer floor of the product of the volume and the trip budget divided by that sum, SHALL omit cells that reach 0, and SHALL record the scale in the Default_Profile as `budgetScale`, so that a default build never reaches `DEMAND_TRIP_CAP_EXCEEDED`.
8. THE Demand_Builder SHALL emit no `bus`, `taxi`, `delivery`, `trailer`, `coach` or `bicycle` OD_Cell in a default Demand_Request, and no `motorcycle` OD_Cell under `default-demand-1.0.0`, so that buses come only from scenario transit lines (D-14). WHEN `assumptionsVersion` is `default-demand-1.1.0` or later, THE Demand_Builder SHALL emit `motorcycle` OD_Cells, with the `motorcycle` vType of `VTYPE_DEFAULTS` (3d-sumo-scene Requirement 14).
9. THE Demand_Builder SHALL order Traffic_Inputs by `zoneId` then `edgeId`, OD_Cells by `originZoneId`, `destinationZoneId` then `vehicleClass`, and SHALL read no clock, random source, environment variable or filesystem listing order in `build_default_request`, so that the same network bytes, Default_Demand_Inputs and `assumptionsVersion` give a byte-identical Demand_Request.
10. WHEN a default Demand_Request is built, THE Demand_Builder SHALL pass `origin` `DEFAULT` and the `assumptionsVersion` into the Input_Fingerprint, and the Input_Fingerprint of a user-supplied Demand_Request (`origin` `USER`) SHALL stay unchanged by this requirement, so that every existing fixture checksum stays valid.
11. WHEN a default build succeeds, THE Demand_Builder SHALL write a Demand_Manifest with `origin` `DEFAULT`, `assumptionsVersion`, `synthetic` `true`, `dataLabel` `SYNTHETIC_DEMAND` and an `assumptions.defaultProfile` object holding every Default_Assumptions value used (including the Vehicle_Class split of the row used, and `motorcycleVehiclesPerHour` when `assumptionsVersion` is `default-demand-1.1.0` or later), the Gateway_Edge count, `excludedGatewayEdges`, `budgetScale` and the capacity of each Gateway_Edge, so that any volume answers "where did this number come from?" from the manifest alone.
12. IF no Gateway_Edge passes criterion 4 with a SOURCE direction, or none passes with a SINK direction, THEN THE Demand_Builder SHALL fail with `DEFAULT_DEMAND_NO_GATEWAYS`, SHALL return no `demandRevisionId` and SHALL write no Demand_Pointer, under Requirement 10 criterion 6.
13. WHEN the default build's unroutable fraction exceeds `maxUnroutableFraction`, THE Demand_Builder SHALL fail with `DEMAND_UNROUTABLE_THRESHOLD` and write a `FAILED` Demand_Pointer under Requirement 4, so that a failed default demand is shown as failed.
14. THE Demand_Builder SHALL refuse to write a Demand_Manifest with `origin` `DEFAULT` whose `synthetic` is not `true` or whose `dataLabel` is not `SYNTHETIC_DEMAND`.
15. FOR ALL generated networks drawn from the Requirement 2 criterion 7 fixture network, generated Default_Demand_Inputs and the Default_Assumptions, calling `build_default_request` twice SHALL return byte-identical canonical JSON, and a full default build run in two processes SHALL write identical `od-inputs.json`, `vtypes.add.xml`, `trips.trips.xml` and `routes.rou.xml` with identical checksums (property test, Hypothesis under pytest in `packages/demand`, default budget of 100 examples for the pure function and the SUMO-marked budget of Requirement 2 criterion 7 for the full build).
16. FOR ALL generated Default_Demand_Inputs, the default Demand_Request SHALL pass `validate_semantics` with no issue, every Traffic_Input SHALL name an edge of its Surrounding_Zone, every OD_Cell SHALL have an integer `vehiclesPerHour` of at least 1, and the sum of the Cell_Trip_Totals SHALL be at most the trip budget (property test, Hypothesis under pytest in `packages/demand`, default budget of 100 examples, pure function with no SUMO subprocess).
17. FOR ALL generated Default_Demand_Inputs, the volumes of the Vehicle_Classes of the Vehicle_Class split in use (`passenger` and `truck` under `default-demand-1.0.0`; `passenger`, `motorcycle` and `truck` under `default-demand-1.1.0`) of every (origin Zone, destination Zone) pair SHALL sum to the pair volume of Requirement 16 criterion 6 before scaling, and after scaling by `budgetScale` no OD_Cell SHALL exceed its unscaled volume (property test, Hypothesis under pytest in `packages/demand`, default budget of 100 examples, pure function with no SUMO subprocess).

## Assumptions and open decisions

- **A-01 Execution host.** The Demand_Builder runs as a step after the Network_Preparer marks a network revision `READY` and a Zone_Set revision is `READY`, on the same SUMO-capable ARM64 image. Whether that is the Network_Preparer task or a separate Fargate task is decided with `infrastructure-security`; this spec defines no public API.
- **A-02 Contract additions requested from `data-contracts`.** The current `DemandRevisionManifest` Contract has no `zoneSetRevisionId`, `assumptions`, `routability`, `dataLabel` or `provenance` fields and is a Strict_Object. This spec requires `data-contracts` to add them, with `assumptions` holding `method` (`ZONES_OD2TRIPS_DUAROUTER`), `zoneSetRevisionId`, OD totals per Vehicle_Class, `vTypeDefaultsVersion`, the Time_Profile and the SUMO version, and `routability` holding total and per-Vehicle_Class counts. It also requires the artifact roles `odInputs` and `vtypes`; the Contract_Constants value `SYNTHETIC_DEMAND`; the `ZoneSet`, `Zone`, `TrafficInput` and `OdMatrix` Contracts; the `VehicleClass` enum without `bus`; the versioned `VTYPE_DEFAULTS` table; `MAX_ZONES`; the `zones-` prefix and its Key_Builder function; the permissions `zones.manage` and `demand.edit`; and a Demand_Request Contract with `zoneSetRevisionId`, Traffic_Inputs, OD_Matrix, Time_Profile and `seed`. All of this merges before implementation.
- **A-03 Limits_Parameters.** `maxDemandTrips` (proposed 20000), `maxDemandWindowSeconds` (proposed 7200), `maxDemandBuildSeconds` (proposed 600) and `maxUnroutableFraction` (proposed 0.02) are requested through the Request_Register. The defaults are hypotheses until measured on Zona Río. `MAX_ZONES` (proposed 40) is a Contract constant from D-14, not a Limits_Parameter.
- **A-04 Seed bounds.** `data-contracts` defines no seed range for demand. This spec proposes 0 to 2147483647, the range SUMO accepts; the user must confirm.
- **A-05 Key layout.** S3 keys `projects/{projectId}/demand/{demandRevisionId}/` assume a Key_Builder function for demand. This matches A-08 in `geospatial-persistence`.
- **A-06 D-14 traffic demand model.** Decision D-14 (2026-10-31) replaces `randomTrips.py`, `fringeFactor` and the vehicle-mix share with Zone_Set, OD_Matrix, `od2trips` and `duarouter`. D-14 is not yet in the D-01 to D-12 register in `docs/AIDLC_SPEC_MAP.md`; the owner of `docs/` must add it there and in `product.md` before implementation. All demand stays synthetic.
- **A-07 Default Time_Profile. Confirmed** by the user (2026-10-31, D-14 follow-up). One simulation window, 1 hour of AM peak, 07:00 to 08:00 (`startSeconds` 25200, `endSeconds` 28800), split into four 15-minute Time_Slices (`sliceSeconds` 900) with `sliceShares` `[0.20, 0.30, 0.30, 0.20]`. The default applies only when a Demand_Request omits the Time_Profile (Requirement 11 criterion 11); a Demand_Request may still carry any other Time_Profile that passes Requirement 11 criteria 8 to 10, 13 and 14. The shares remain a synthetic assumption, not an observation.
- **A-08 Window length.** Requirement 11 criterion 8 requires a `timeWindow` length that is a multiple of 3600 seconds, so that a vehicles-per-hour volume always yields an integer Cell_Trip_Total. With `maxDemandWindowSeconds` of 7200 this allows 1-hour and 2-hour windows. The user must confirm.
- **A-09 Surrounding self-pairs.** D-14 does not say whether an OD_Cell may go from a Surrounding_Zone to itself. This spec rejects it (Requirement 11 criterion 4), because such a trip would enter and leave at the same boundary without a real purpose in the study area. The user must confirm.

- **A-10 Amended after design (2026-10-31): whole-minute Time_Profile (SD-2).** Added Requirement 11 criterion 13: `startSeconds` and `sliceSeconds` must be multiples of 60, else `VALIDATION_ERROR` at `/timeProfile`. The A-07 default (25200, 900) satisfies the rule. `2d-editor` applies the same rule in `validateDemandDraft` (ED-13).
- **A-11 Amended after design (2026-10-31): `demandRevisionId` assigned at persistence start (SD-4).** Requirement 1 criterion 9 now assigns the ID when a validated build starts persistence, before the first upload, instead of on success. Added Requirement 10 criterion 6: a build that fails before persistence returns no `demandRevisionId` and writes no Demand_Pointer. Requirement 10 criterion 5 (a `FAILED` Demand_Pointer) therefore covers only failures after persistence starts.
- **A-12 Amended after design (2026-10-31): top-level code for bus OD_Cells (SD-7).** Added Requirement 11 criteria 15 and 16 and reworded criterion 3 to defer to them: the top-level code is `OD_BUS_NOT_ALLOWED` when every field error is a `bus` OD_Cell, and `VALIDATION_ERROR` when bus errors mix with other defects. Criterion 16 is the inferred complement of SD-7; confirm with `contracts-agent`.
- **A-13 Amended after design (2026-10-31): share-count mismatch path (SD-8).** Requirement 11 criterion 9 now covers only `sliceSeconds` not dividing the window (path `/timeProfile`). Added Requirement 11 criterion 14: a `sliceShares` length that differs from the Time_Slice count is reported at `/timeProfile/sliceShares`.
- **A-14 Default synthetic demand (D-15, 2026-11-18).** Decision D-15 adds a default path to D-14: a `READY` network revision gets a default Zone_Set and a default demand revision with no user input. Requirement 16 covers the builder side. The Zone_Set side, the trigger and the status belong to `geospatial-persistence` (Requirement 30), and the display belongs to `2d-editor` (Requirement 27). D-14 is unchanged: the Admin can still draw zones and enter OD volumes, and that path stays the `origin` `USER` path.
- **A-15 Contract additions requested from `data-contracts` for D-15 (request to `contracts-agent`).** Merge before any code of Requirement 16: (1) `DemandRevisionManifest.origin` (`DEFAULT` or `USER`), `assumptionsVersion` (present exactly when `origin` is `DEFAULT`) and `assumptions.defaultProfile`; (2) `origin` and `assumptionsVersion` on `DemandPointer`, on the Demand_Build item and on the Demand_Request-derived Input_Fingerprint, with `origin` `USER` leaving every existing fingerprint unchanged; (3) `origin` on the zone set manifest and on the Zone_Set_Pointer; (4) the `DefaultDemandInputs` Contract; (5) `StudyArea.defaultDemand` with `status` (`PENDING`, `BUILDING`, `READY` or `FAILED`), `zoneSetRevisionId`, `demandRevisionId`, `assumptionsVersion` and `failure`; (6) the constants `DEFAULT_DEMAND_ASSUMPTIONS_VERSION`, `DEFAULT_DEMAND_SEED` (42) and the Key_Builder or idempotency-key function for `default-demand:{networkRevisionId}:{assumptionsVersion}`; (7) the error codes `DEFAULT_DEMAND_NO_GATEWAYS` and `DEFAULT_ZONE_SET_INVALID`; (8) a representation of the system actor for `createdBy`, because the zone set and demand build `createdBy` Contract fields are user subs (UUID) today. All fixtures that gain a required field are updated in that PR, and `origin` is optional on read with the value `USER` assumed when absent, so existing documents keep parsing.
- **A-16 Default volumes are hypotheses.** Every number in Requirement 16 criterion 2 is a proposal for the user to confirm, not a measurement. The rates are chosen to give a plausible, uncongested load on a Zona Río sized study area and are recorded as hypotheses until a simulation on the fixture shows the resulting mean speed and queue length. Changing any value requires a new `assumptionsVersion`.
- **A-17 Direction comes from the caller.** The Demand_Builder does not detect the study area boundary. `geospatial-persistence` derives Gateway_Edges and their direction with the Gateway_Tolerance logic (`gatewayCandidateEdges` and the Zone_Validator distance), and the builder reads only lanes, road class (`type`) and speed from the network. This keeps one boundary rule in one place.
- **A-18 Trip budget.** Half of `maxDemandTrips` (proposed 10000 trips) leaves room for an Admin to add volume on top of a default before reaching the cap. The user must confirm.

## Risks

- **R-01 Hidden nondeterminism in SUMO output.** `od2trips` and `duarouter` write header comments with date and options. If canonicalization misses a field, checksums differ across machines and gate G2 fails. Mitigation: the two-process rebuild test in Requirement 2 and the fixture rebuild test in Requirement 8.
- **R-02 SUMO version drift.** A SUMO upgrade can change edge choice or routes for the same seed. The SUMO version is part of the Input_Fingerprint, so a new version yields a new demand revision, and runs on different versions are disclosed as incomparable.
- **R-03 Unroutable trips on candidates.** A street direction change can disconnect many trips. If `simulation-lifecycle` does not surface Routability_Checker counts, users could see a falsely improved candidate.
- **R-04 Synthetic demand mistaken for reality.** If any downstream UI or AI output omits the Synthetic_Label, the product breaks truthfulness rule 1. OD volumes typed by a Scenario Admin look like measured counts, which raises this risk.
- **R-05 od2trips rounding.** `od2trips` rounds fractional amounts randomly. If the Demand_Builder passes non-integer amounts, trip counts drift from the OD_Matrix. Mitigation: integer Slice_Allocation input (Requirement 15 criterion 1) and the conservation properties in Requirement 15.
- **R-06 Freight bans and unroutable trucks.** Many streets with `disallow` for `truck` or `trailer` can push the unroutable fraction over `maxUnroutableFraction` and fail the build. Mitigation: per-Vehicle_Class counts in the error details so the Scenario Admin can adjust truck OD_Cells or Gateway_Edges.
- **R-07 A default looks like data.** A default demand needs no user input, so a user can run a scenario without ever reading its assumptions and take the volumes as real. Mitigation: `origin` `DEFAULT`, the Synthetic_Label on every pointer, the visible Default_Profile (`2d-editor` Requirement 27) and the same label in comparison and AI output (`product.md` rule 1).
- **R-08 Assumption drift.** Editing the table without bumping `assumptionsVersion` would give different bytes for the same version, which breaks reproducibility and run comparability. Mitigation: a test that pins the canonical hash of `DEFAULT_ASSUMPTIONS` to `assumptionsVersion` (task 17.2).
- **R-09 Few or one-sided gateways.** A small study area can have no inbound or no outbound drivable Gateway_Edge, which gives `DEFAULT_DEMAND_NO_GATEWAYS` and no default. The area stays usable and the Admin draws zones (D-14).
