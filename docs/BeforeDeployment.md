# Before construction and deployment — SimTJ City

The things that have to happen between the approved requirements and the first
line of feature code, and then before the first deploy. Each item names who
acts and where the detail lives. Tick items in the PR that closes them.

Status on 2026-10-31: requirements for all 14 specs are drafted and
format-validated. Design and tasks have not started.

## 1. Decisions

All answered on 2026-10-31 and recorded in `docs/AIDLC_SPEC_MAP.md`:

| Decision | Answer |
|---|---|
| Transit editing | P0 for the MVP (D-07) |
| Planning agent | P0 for the MVP (D-08) |
| Scenario Runner requests AI evaluations | No |
| Base map tiles | MapTiler (D-09) |
| D-01, D-02, D-04, D-05 | Confirmed as proposed |
| Bedrock model | Anthropic Claude Sonnet, latest on Bedrock, pinned in `bedrockModelArns` (D-10) |
| Sign-in email sender | `noreply@forkork.com`, SES domain identity with DKIM in the `forkork.com` Route 53 zone, same account (D-11) |
| Web app address | `simtjcity.forkork.com` (demo), `dev.simtjcity.forkork.com` (dev) (D-12) |
| First Admin | Provided by the user. It is passed to `scripts/create-first-admin.sh` at run time and never committed |

Still open: the per-edge congestion layer stays P1 and blocked (no `EdgeMetrics`
contract yet).

Also decided: login (D-03), roles and membership (D-06), MapLibre with no
Google services, English and Spanish UI, Google Fonts and Material Symbols
allowed.

## 2. Documents to write or fix first (own PRs, before feature code)

- [ ] **ADR-009** in `docs/ARCHITECTURE_V2.md`: Amazon SES as the Cognito sender
      for one-time sign-in codes, from `noreply@forkork.com` with a DKIM domain
      identity, in the SES sandbox for early testing. Production access comes later.
- [ ] **ADR-010** in `docs/ARCHITECTURE_V2.md`: MapTiler as the licensed tile
      provider (records the vendor, key restriction and attribution terms).
- [ ] **`tech.md`** (steering, serialized PR): add Amazon SES and the Cognito
      Essentials plan to the locked stack once ADR-009 merges.
- [ ] **`docs/DATA_MODEL.md`**: `ownerId` → `createdBy`, `OWNER#<sub>` →
      `PROJECTS`, add `MEMBER#<sub>` membership items and `MemberIndex`.
      Done in the data-contracts PR.
- [ ] **`docs/CONTRACT_EXAMPLES.md`**: align with the D-04 and D-05 decisions
      (data-contracts PR).
- [ ] **`.kiro/steering/glossary.md`**: close the "Known contract ambiguities" section
      with the D-04 and D-05 answers (data-contracts PR).
- [ ] **Runbook `docs/runbooks/ses-email.md`**: pre-checks for `forkork.com`
      (`aws sesv2 get-email-identity --email-identity forkork.com`, existing
      SPF/DMARC records), DKIM verification, verifying each tester, creating
      the first Admin.
- [ ] **Generate** `design.md` and `tasks.md` for every spec. The pre-rewrite
      versions were removed, so each design starts from its approved requirements.

## 3. Contracts PR backlog (data-contracts, one serialized PR, merges first)

Collected from the other specs' assumptions. Nothing else starts until this merges.

- Roles, permissions, `authorize()`, `resolveRole`, `ProjectMembership`,
  allowlist contracts, `LAST_ADMIN`, `USER_NOT_ALLOWLISTED`.
- Study area status values and failure object.
- Demand manifest additions and the `SYNTHETIC_DEMAND` constant.
- Signal cycle bounds and editor validation codes.
- `CreateRunRequest`, run defaults, result manifest `routability`.
- `buildRunTopics` (TS and Python) and the realtime error codes.
- Comparison delta shape, disclosures, limitations, provenance, `cmp-` prefix.
- Planning proposal `risks`, `expectedDirection`, request contract, `locale`.
- Evaluation report additions, request contract, `locale`,
  `checkReportAgainstComparison`.
- `PRECOMPUTED` label.

## 4. Infrastructure requests to register (infra-agent, `infrastructure/cdk/REQUESTS.md`)

- New limits: `maxUnroutableFraction`, `maxDemandTrips`,
  `maxDemandWindowSeconds`, `maxDemandBuildSeconds`, `maxNetworkEdges`,
  `maxPreparationSeconds`.
- Fargate task for network preparation and demand builds (geospatial-persistence
  A-02, synthetic-demand A-01).
- `MemberIndex` GSI, `PROJECTS` partition, Cognito admin actions for the
  allowlist role, `ListUsers` for the membership role.
- Runtime_Config fields `envName` and `emailSandbox`.

## 5. Repository hygiene

- [ ] Commit the requirements pass. Nothing from this session is committed yet:
      the 14 `requirements.md`, the `.config.kiro` files, `docs/AIDLC_SPEC_MAP.md`,
      `docs/ACCESS_CONTROL.md`, `docs/BeforeDeployment.md`, `design/screens/` and
      the `structure.md` ownership rows.
- [ ] Get requirements approved per spec. Only then start design, as the spec map rule says.

## 6. AWS account prerequisites (before the first deploy)

A human does these steps. Development agents run `cdk synth` and tests only.

- [ ] Choose the account and confirm the region (`us-west-2` assumed, read from
      CDK context).
- [ ] Run `cdk bootstrap` in that account and region, and in `us-east-1`, where CloudFront requires its certificate.
- [ ] Enable Bedrock model access for the models chosen in decision 8.
- [ ] Check that AgentCore Runtime, IoT Core and Fargate ARM64 are available in
      the region.
- [ ] Set `monthlyBudgetUsd` and `alertEmails` (synth fails without them).
- [ ] Set `webDomainName` and `webOrigins` per environment: `https://dev.simtjcity.forkork.com` (plus `http://localhost:5173`) for dev, `https://simtjcity.forkork.com` for demo. Synth fails without them.
- [ ] Restrict the MapTiler key to those origins.
- [ ] Deploy `dev` (human-approved deploy only).
- [ ] Check whether Kork already has an SES identity for `forkork.com` in this
      region. If it does, set `sesExistingIdentity=true` so CDK reuses it.
- [ ] Supply `sesHostedZoneId` (the `forkork.com` zone) at deploy. Confirm SES
      shows the domain as verified with DKIM.
- [ ] Create a MapTiler key restricted to the web origins and put it in
      Runtime_Config (`tileStyleUrl`, `tileApiKey`, `tileAttribution`).
- [ ] Verify every tester's address in SES:
      `aws sesv2 create-email-identity --email-identity <email>`.
      The tester then clicks the link SES sends.
- [ ] Create the first Admin: `scripts/create-first-admin.sh --env dev <email>`.
- [ ] Add testers through the Admin Users screen, each with one role.
- [ ] Create the e2e test users in dev:
      `scripts/set-auth-secrets.sh`, then `scripts/create-e2e-users.sh`.
- [ ] Check the cost of the Cognito Essentials plan for the expected number of
      monthly active users.

## 7. Before real users (P1, not blocking construction)

- [ ] `forkork.com` is the company domain (ForKork), shared by Kork and SimTJ
      City by choice. A dedicated subdomain stays optional and is only needed
      if one product's email volume starts affecting the other's delivery.
- [ ] SES production access (leaves the sandbox and its 200 emails a day).
- [ ] Passkeys as a stronger sign-in option. MFA can't be required with email codes.
- [ ] A fluent es-MX speaker reviews the translations, especially the
      truthfulness labels.
- [ ] Replace the placeholder copy from the mockups with approved catalog text.

## Already resolved (kept for traceability)

- Proposal review UI is in 2d-editor (REQ-2D-EDITOR-17).
- Approval endpoint is in geospatial-persistence (REQ-GEOSPATIAL-PERSISTENCE-23).
- Evaluation report UI is in the comparison view (scenario-comparison,
  ai-evaluation-agent R19).
- IoT authorizer resolves access from the run's `projectId` plus membership
  (realtime-mqtt Requirement 1).
- Identity provider changes: Google/Apple were replaced by IAM Identity Center,
  and Identity Center by email codes with an allowlist (D-03).
