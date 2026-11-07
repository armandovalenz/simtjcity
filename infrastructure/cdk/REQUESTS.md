# Request_Register

Every infrastructure change another spec requests of `infrastructure-security`
gets one row here (Requirement 19.1). Every `PERMISSIONS` entry and every
`ComponentFunction` carries a `requestId` that must link to a row below, except
the `PLATFORM` sentinel (own logs, construct-added statements), which needs no
row. `lib/register.ts` parses this file; `loadConfig` passes the parsed row ids
to `lintPermissions`, so an entry whose `requestId` has no row fails synth with
`SIMTJ_CONFIG_INVALID: permissions` (the `REGISTERED` lint rule, 19.5).

Format (19.1): one Markdown table, rows ordered by `requestId`, ids `IR-NNN`
gap-free from `IR-001`. `status` is one of `REQUESTED`, `ACCEPTED`, `BLOCKED`,
`IMPLEMENTED`, `REJECTED` (the five `REGISTER_STATUSES`). `pr` is `—` or
`#<number>`. A cell carries no `|` and no newline. Amendment and cross-spec-gap
annotations the design records as `ACCEPTED (amended)` / `ACCEPTED (needs …)`
are kept as plain `ACCEPTED` here, with the amendment or dependency recorded in
the `resources` / `permissions` prose, because the parser accepts only the five
bare status strings.

| requestId | requestingSpec | resources | permissions | status | pr |
|---|---|---|---|---|---|
| IR-001 | geospatial-persistence | Pre_Token_Trigger function `pre-token` (V2_0) wired to the user pool (20.2) | own logs only, no data access (20.8) | ACCEPTED | — |
| IR-002 | geospatial-persistence | Projects_Table `GSI1` with the `PROJECTS` partition and `MemberIndex` (9.2, 9.11; geo A-13) | none (schema only) | ACCEPTED | — |
| IR-003 | geospatial-persistence | `membership` function and member routes (A-34, GP-11) | read-only `cognito-idp:ListUsers`, `AdminGetUser`, `AdminListGroupsForUser` on the user pool (3.13, 14.33, IS-14) | ACCEPTED | — |
| IR-004 | geospatial-persistence | `allowlist-admin` function and `/admin/users` routes | 14.33 admin action list; the former `ListUsersInGroup` request is withdrawn, GP-10 pages with `ListUsers` plus `AdminListGroupsForUser` (G-04 resolved) | ACCEPTED | — |
| IR-005 | geospatial-persistence | `project`, `version`, `artifact-access` and `approval` functions and routes. Amendment A-48 (3.14): `approval` `GetItem` on the Source_Version item (`SCENARIO#*`/`VERSION#*`, `ConsistentRead`) and the proposal item (`PROPOSAL#*`/`META`), and `s3:GetObject` on `scenarioVersion` for `interventions.json` | per permission table | ACCEPTED | — |
| IR-006 | geospatial-persistence | `zone-set` function and zone-set routes; S3 prefix `projects/*/areas/*/zone-sets/*` from the data-contracts Key_Builder, not `zones/` (D-14, geo A-30 superseded) | per permission table | ACCEPTED | — |
| IR-007 | geospatial-persistence | `demand-input` function; `demand-builds`, `demand-revisions` and `demand-switch` routes; start of the DemandBuild machine (D-14, geo A-29) | per permission table | ACCEPTED | — |
| IR-008 | geospatial-persistence | `GET /fixture-boundary` and `GET /projects/{projectId}/areas/{areaId}`; `maxStudyAreaKm2` read (D-14) | `ssm:GetParameter` | ACCEPTED | — |
| IR-009 | geospatial-persistence | `network-prep` Fargate job and roles, NetworkPrep machine, `network-prep-failure` function, Limits `maxNetworkEdges` and `maxPreparationSeconds` (A-02, A-04). Depends on cross-spec gaps G-02, G-03 | per permission table | ACCEPTED | — |
| IR-010 | synthetic-demand | `demand-build` Fargate job and roles, DemandBuild machine, `demand-build-failure` function, Limits `maxDemandTrips`, `maxDemandWindowSeconds`, `maxDemandBuildSeconds`, `maxUnroutableFraction` (A-01, A-03). Amendment A-48 (3.15): `demand-build` task `ConditionCheckItem` on projects with `LeadingKeys` `PROJECT#*`. Depends on G-02, G-03 | per permission table | ACCEPTED | — |
| IR-011 | geospatial-persistence | `orphan-sweeper` daily schedule | S3 list and narrow delete on the area and scenario prefixes only (A-47) | ACCEPTED | — |
| IR-012 | simulation-lifecycle | Run machine, run routes, run and lifecycle functions, reconciler rule, SUMO task `dynamodb:UpdateItem`, IoT publish, `runTaskTimeoutSeconds` mirror (A-01, 2.1, 2.9). Amendment A-48: SR-13 `run-create` `ConditionCheckItem` on projects with `LeadingKeys` `PROJECT#*` (3.15); SR-14 Simulations_Table `ProjectItemsIndex` projection `INCLUDE` [`status`] (9.12) | per permission table | ACCEPTED | — |
| IR-013 | realtime-mqtt | IoT authorizer, signing disabled (A-06, A-08, A-10) | `GetItem` on both tables | ACCEPTED | — |
| IR-014 | scenario-comparison | `comparison` function and routes; comparison list on the existing Projects_Table `GSI1` (partition `PROJECT#<projectId>#COMPARISONS`), no new index (the A-09 index request is closed); env `PROJECT_ITEMS_PK_ATTRIBUTE` (3.18). Amendment A-48: `Query` on projects/GSI1 (3.17), `ConditionCheckItem` on projects with `LeadingKeys` `PROJECT#*` (3.15), `s3:DeleteObject` on `projects/*/comparisons/*/result.json` only (3.16) | per permission table | ACCEPTED | — |
| IR-015 | ai-planning-agent | `planning-api`, `planning-worker` (python3.12, worker 290 s, retries 0), planning runtime with the Access_Token_Header allowlist, SSM `/simtj/<env>/planning/apiBaseUrl` (A-02, PA-1, PA-13, PA-15). The inbound bearer token is replaced by the allowlisted header (13.10, G-08 resolved). Amendment A-48: `planning-api` and `planning-worker` `ConditionCheckItem` on projects with `LeadingKeys` `PROJECT#*` (3.15); `planning-worker` `s3:DeleteObject` on `projects/*/ai/*/result.json` only (3.16) | per permission table | ACCEPTED | — |
| IR-016 | ai-evaluation-agent | `evaluation-api`, `evaluation-worker` (same settings), evaluation runtime with the header allowlist, SSM `/simtj/<env>/evaluation/apiBaseUrl`, route `GET /projects/{projectId}/ai/evaluation-requests` (A-03, EA-1, EA-13, EA-16, EA-17). Amendment A-48: `evaluation-api` and `evaluation-worker` `ConditionCheckItem` on projects with `LeadingKeys` `PROJECT#*` (3.15); `evaluation-worker` `s3:DeleteObject` on `projects/*/ai/evaluations/*/report.json` only (3.16) | per permission table | ACCEPTED | — |
| IR-017 | web-shell-auth | Runtime_Config fields per IS-8 including `envName`, `cognitoRegion`, `emailSandbox` and optional `terrainSourceUrl` (A-02, realtime-mqtt; 21.16 amended, A-42) | none (config values only) | ACCEPTED | — |
| IR-018 | integrated-e2e | Local_Fixture_Mode CI job, `e2e-cloud` environment; User_E in the E2E_Users_Secret; dev-only token path without email (A-02, A-13, A-20). User_E is accepted as data only; the token path is REJECTED, it conflicts with 14.13 (the E2E_Client is the only password client and no other path issues tokens) | User_E data accepted; token path rejected | REQUESTED | — |
| IR-019 | geospatial-persistence | `project-delete-api` and `project-delete-worker` functions; routes `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion`; `ProjectItemsIndex` (`ProjectItemsPK`) on both tables (9.12); Limits_Parameter `maxProjectDeletionSeconds`; on-failure queue and alarm (22.9) (A-35, geo Requirement 29, infra Requirement 22) | per permission table; `Query` on simulations/ProjectItemsIndex for `project-delete-api`, read-only (22.3, IS-13); `states:StopExecution` not granted (A-46) | ACCEPTED | — |
| IR-020 | infrastructure-security | Ask `@simtj/contracts` to export the flat `{placeholder}` Key_Builder template table and an evaluation-report key builder (cross-spec gap G-01). Until it lands, `lib/s3-prefixes.ts` keeps the one hand-maintained `EVALUATION_REPORT_TEMPLATE` and the test renders the exported segment table to flat templates | export request on `@simtj/contracts`; no IAM grant | REQUESTED | — |
