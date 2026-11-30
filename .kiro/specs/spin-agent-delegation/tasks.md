# Spín agent delegation — tasks

Order matters: contracts first, then the API, agent and UI.

- [ ] 1. Contracts (`contracts-agent`)
  - [ ] 1.1 Add `delegateToPlanning` and `delegateToEvaluation` agent actions
  - [ ] 1.2 Add `showDelegation` UI action and optional `delegation` response field
  - [ ] 1.3 Contract tests, including an older-client parse case
  - [ ] 1.4 `targets[]` (kind, id, networkRevisionId, displayName, crossStreets)
    on the recommendation, planning candidate rationale and `Recommendation`
    record, with caps. Announce in the `ai-evaluation-agent` Request Register.
- [ ] 2. Helper API (`geo-agent`)
  - [ ] 2.0 Shared target validator: resolves ids in `networkRevisionId`, checks
    `displayName` against network data and that each name appears in the text
  - [ ] 2.1 `domain/helper-delegation.ts` with validation and permission checks
  - [ ] 2.1a Server-side stage check that rejects a delegation invalid for the
    scenario's stage
  - [ ] 2.2 Wire into `handlers/helper.ts` and attach the response object
  - [ ] 2.3 Add `helper_delegation.*` and `helper_agent.failed` to `LOG_MESSAGES`
  - [ ] 2.4 Unit tests with the in-memory adapters
- [ ] 3. Planning runtime (`planning-agent`)
  - [ ] 3.1 `delegate_planning` and `delegate_evaluation` tools
  - [ ] 3.2 Prompt section and context flag `Delegation: AVAILABLE`
  - [ ] 3.2a `get_scenario_stage` tool and stage-based routing evals
    (one per stage, both locales)
  - [ ] 3.3 `reply_guard` rule for unfinished delegations
  - [ ] 3.4 Routing evals in en-US and es-MX
  - [ ] 3.5 Place-reference evals: names and ids from tools, ambiguous street
    names, unnamed segments, a made-up name or id rejected
- [ ] 3a. Evaluation agent (`evaluation-agent`)
  - [ ] 3a.1 Fill `targets[]` from tool results and mention each by name in the
    recommendation
  - [ ] 3a.2 Guard rule and `UNRESOLVED_TARGET` reason, with tests and evals
- [ ] 4. Web (`web-shell-agent`, `comparison-agent`, `map-editor-agent`)
  - [ ] 4.0 Target chips (name plus ID) on the Delegation card, with highlight on
    select and a no-map fallback; copy that never says edge or junction
  - [ ] 4.1 `SpinDelegationCard` and `HelperDelegationPort` in `shared/helper`
  - [ ] 4.2 Comparison adapter and Helper context registration
  - [ ] 4.3 Editor adapter for planning proposals
  - [ ] 4.4 i18n strings in en-US and es-MX
- [ ] 4a. Recommendations and memory
  - [ ] 4a.1 Contracts: `DELEGATION_RECOMMENDATION` memory kind and the
    recommendations section of the Delegation card payload
  - [ ] 4a.1a Contracts: `Recommendation` record, text length cap, and the three
    routes
  - [ ] 4a.1b `docs/DATA_MODEL.md`: entity, keys, access pattern, retention
  - [ ] 4a.1c CDK: table entity access, routes and permissions for the Helper
    Lambda (`infra-agent`)
  - [ ] 4a.2 Helper API: write the durable record and the memory entry when a
    delegated result completes with recommendations
  - [ ] 4a.2a Helper API: list, get and delete routes, with permission checks
  - [ ] 4a.2b Web: project recommendations list that still works after memory
    expiry
  - [ ] 4a.3 Agent: `get_delegation_recommendations` read tool, sanitising on
    read-back, stale-entry handling
  - [ ] 4a.4 Agent and API: create a scenario from stored recommendations through
    the existing edit proposal flow
  - [ ] 4a.5 Web: recommendations section and "Create scenario from this" action
    on the card, plus memory list and clear
  - [ ] 4a.6 Evals: card shown only with recommendations, no invented advice,
    prompt injection inside a stored entry, stale source, expired memory
- [ ] 5. Infra (`infra-agent`)
  - [ ] 5.1 `SPIN_DELEGATION_ENABLED` config per environment
- [ ] 6. Docs
  - [ ] 6.1 Update `docs/runbooks/ai-helper.md`
  - [ ] 6.2 Update Requirement 17 of `ai-planning-agent`, which still lists "starting a planning request from chat" as out of scope
- [ ] 7. Experiment review
  - [ ] 7.1 Check routing accuracy and AI-request cost against the evals
