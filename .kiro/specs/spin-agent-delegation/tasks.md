# Spín agent delegation — tasks

Order matters: contracts first, then the API, agent and UI.

- [x] 1. Contracts (`contracts-agent`)
  - [x] 1.1 Add `delegateToPlanning` and `delegateToEvaluation` agent actions
  - [x] 1.2 Add `showDelegation` UI action and optional `delegation` response field
  - [x] 1.3 Contract tests, including an older-client parse case
  - [x] 1.4 `targets[]` (kind, id, networkRevisionId, displayName, crossStreets)
    on the recommendation, planning candidate rationale and `Recommendation`
    record, with caps. Announce in the `ai-evaluation-agent` Request Register.
- [x] 2. Helper API (`geo-agent`)
  - [x] 2.0 Shared target validator: resolves ids in `networkRevisionId`, checks
    `displayName` against network data and that each name appears in the text
  - [x] 2.1 `domain/helper-delegation.ts` with validation and permission checks
  - [x] 2.1a Server-side stage check that rejects a delegation invalid for the
    scenario's stage
  - [x] 2.2 Wire into `handlers/helper.ts` and attach the response object
  - [x] 2.3 Add `helper_delegation.*` and `helper_agent.failed` to `LOG_MESSAGES`
  - [x] 2.4 Unit tests with the in-memory adapters
  - [x] 2.5 Production `HelperDelegationGateway` (`adapters/aws/helper-delegation.ts`):
    reads runs, comparisons and reports from the tables, and starts planning and
    evaluation requests by invoking the existing request Lambdas as the caller
    (the Python admission code is not copied). Wired in `handlers/helper.ts` when
    `PLANNING_API_FUNCTION` and `EVALUATION_API_FUNCTION` are set; without them chat
    answers `DELEGATION_UNAVAILABLE`
- [x] 3. Planning runtime (`planning-agent`)
  - [x] 3.1 `delegate_planning` and `delegate_evaluation` tools
  - [x] 3.2 Prompt section and context flag `Delegation: AVAILABLE`
  - [x] 3.2a `get_scenario_stage` tool and stage-based routing evals
    (one per stage, both locales)
  - [x] 3.3 `reply_guard` rule for unfinished delegations
  - [x] 3.4 Routing evals in en-US and es-MX
  - [x] 3.5 Place-reference evals: names and ids from tools, ambiguous street
    names, unnamed segments, a made-up name or id rejected
- [x] 3a. Evaluation agent (`evaluation-agent`)
  - [x] 3a.1 Fill `targets[]` from tool results and mention each by name in the
    recommendation
  - [x] 3a.2 Guard rule and `UNRESOLVED_TARGET` reason, with tests and evals
- [ ] 4. Web (`web-shell-agent`, `comparison-agent`, `map-editor-agent`)
  - [x] 4.0 Target chips (name plus ID) on the Delegation card, with highlight on
    select and a no-map fallback; copy that never says edge or junction
  - [x] 4.1 `SpinDelegationCard` and `HelperDelegationPort` in `shared/helper`
  - [x] 4.2 Comparison adapter and Helper context registration
  - [x] 4.3 Editor adapter for planning proposals
  - [x] 4.4 i18n strings in en-US and es-MX
- [x] 4a. Recommendations and memory
  - [x] 4a.1 Contracts: `DELEGATION_RECOMMENDATION` memory kind and the
    recommendations section of the Delegation card payload
  - [x] 4a.1a Contracts: `Recommendation` record, text length cap, and the three
    routes (the list route uses the shared page envelope over `Recommendation`, so no
    new contract was needed)
  - [x] 4a.1b `docs/DATA_MODEL.md`: entity, keys, access pattern, retention
  - [x] 4a.1c CDK: table entity access, routes and permissions for the Helper
    Lambda (`infra-agent`)
  - [x] 4a.2 Helper API: write the durable record and the memory entry when a
    delegated result completes with recommendations. Trigger: the card calls
    `PUT …/{planning|evaluation}-requests/{requestId}/recommendation` once when its poll
    shows SUCCEEDED (idempotent). Includes the production `NetworkFeatureLookup`
    (`adapters/aws/network-feature-lookup.ts`) and the `DbRecommendationStore`
  - [x] 4a.2a Helper API: list, get and delete routes, with permission checks
  - [x] 4a.2b Web: project recommendations list that still works after memory
    expiry
  - [x] 4a.3 Agent: `get_delegation_recommendations` read tool, sanitising on
    read-back, stale-entry handling
  - [x] 4a.4 Agent and API: create a scenario from stored recommendations through
    the existing edit proposal flow. API part done: `delegateToPlanning` with a
    `recommendationId` re-reads the record and its source, rejects a stale one and builds the
    planning note from the stored text (the plan then reaches approval as any proposal does).
    Agent part done (planning runtime, `delegate_planning` with a stored `recommendationId`).
    Source request id: the API sends it as `CreatePlanningRequest.sourceRequestId`, the planning
    worker copies it into `PlanningProposal.sourceRequestId`, and the approved version reaches it
    through `createdBy.proposalId`
  - [x] 4a.5 Web: recommendations section and "Create scenario from this" action
    on the card, plus memory list and clear
  - [x] 4a.6 Evals: card shown only with recommendations, no invented advice,
    prompt injection inside a stored entry, stale source, expired memory
- [x] 5. Infra (`infra-agent`)
  - [x] 5.1 `SPIN_DELEGATION_ENABLED` config per environment
- [ ] 6. Docs
  - [ ] 6.1 Update `docs/runbooks/ai-helper.md`
  - [ ] 6.2 Update Requirement 17 of `ai-planning-agent`, which still lists "starting a planning request from chat" as out of scope
- [ ] 7. Experiment review
  - [ ] 7.1 Check routing accuracy and AI-request cost against the evals
