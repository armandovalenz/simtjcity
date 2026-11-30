# Spín agent delegation — design

## Pattern

Hub and spoke. Spín decides, the Helper API executes, and the two agents stay
unaware of each other.

```
User ── chat ──> Helper API ──> Spín (planning runtime)
                     │               │ returns action: delegate{target, args}
                     │<──────────────┘
                     ├── target=planning   ──> POST /projects/{p}/ai/planning-requests
                     └── target=evaluation ──> POST /projects/{p}/ai/evaluation-requests
Browser: Delegation card polls GET .../planning-requests/{id} or .../evaluation-requests/{id}
```

Why the Helper API executes and not Spín:
- No new `InvokeAgentRuntime` permission and no cross-runtime trust. The
  `ai-agents.md` rule that agents never call each other still holds.
- The existing authorization, daily counter and throttling apply automatically.
- Validation of runs and scenarios happens in code, not in the prompt.

## Components

**Contracts (`packages/contracts`)**
- Add `delegateToPlanning` and `delegateToEvaluation` to the agent-to-API action
  types in `constants/helper-chat.ts`.
- Add a public UI action `showDelegation` carrying `{target, requestId}`.
- `HelperChatResponse` gains an optional `delegation` object. Older clients that
  reject an unknown `type` need the schema shipped first.

**Planning runtime (`services/agents/planning/.../helper/`)**
- Two tools: `delegate_planning(goalMetric, scenarioVersionId, note)` and
  `delegate_evaluation(comparisonId | runIds, goalMetric)`. Each only validates
  shape and records the action. Neither calls a network service.
- Prompt section "When to delegate" with the routing rules from requirements 1
  and 14, included only when the context says `Delegation: AVAILABLE`.
- `get_scenario_stage` read tool in `scenario_reads.py`. It combines
  `get_scenario_version` and `list_runs` into one stage value (`NO_RUN`,
  `RUN_IN_PROGRESS`, `ONE_COMPLETED_RUN`, `COMPARABLE_RUNS`, `REPORT_EXISTS`,
  `UNKNOWN`). It is computed, not stored, so there is no contract or table change.
  The Helper API re-checks the stage before it creates a request, so a wrong
  model decision cannot start an invalid delegation.
- `reply_guard` rule: a reply may not claim a delegated result before the request
  completes.
- Evals in en-US and es-MX: routing cases (planning, evaluation, answer directly,
  refuse), and a no-chaining case.

**Helper API (`services/api`)**
- `domain/helper-delegation.ts`: validates the action, checks role permission,
  creates the request through the existing domain functions, and returns the
  request id. It uses a port so tests need no AWS.
- Replaces or attaches the `delegation` object like `proposeScenarioEdit` does.
- Logs `helper_delegation.requested` and `helper_delegation.failed` (add both to
  `LOG_MESSAGES`, together with the missing `helper_agent.failed`).

**Web**
- `shared/helper/SpinDelegationCard.tsx`: status (queued, running, done, failed),
  cancel, and result.
- `shared` cannot import features. Results render through a bridge port
  (`HelperDelegationPort`) that `features/comparison` implements for evaluation
  reports and `features/editor` implements for planning proposals, following
  `HelperProposalPort`.
- Comparison registers Helper context (`comparisonId`, run ids) so Spín knows
  what the user is looking at.

**Infra**
- No new IAM for the planning runtime. The `helper` Lambda gets `invoke` on the
  two existing route handlers or calls their domain code in-process. Prefer
  in-process to avoid a new network hop.
- Flag `SPIN_DELEGATION_ENABLED` in CDK config, per environment.

## Recommendations, memory and scenario creation

```
Delegated request completes
  -> Helper API reads the result (GET planning- or evaluation-request)
  -> recommendations present?
       yes -> attach to the Delegation card, write a memory entry
       no  -> card without a recommendations section
Later turn: "create a scenario from that"
  -> Spín reads memory entry (pointer + summary)
  -> Helper API re-reads the source result (authority)
  -> planning candidates:  propose_scenario_edit -> approval -> new scenario version
     evaluation text only: delegate_planning(recommendation) -> candidates -> same path
```

- **Where it is stored.** The existing Helper Memory (AgentCore Memory). The
  planning runtime already holds `CreateEvent`, `ListEvents`, `GetEvent` and
  `DeleteEvent` on it, so no new IAM is needed. Product agents still never write
  to DynamoDB or S3.
- **Who writes.** The Helper API writes the entry after it has read the
  completed result, not the model. This keeps the stored content tied to a real
  result.
- **New memory kind.** Add `DELEGATION_RECOMMENDATION` to the memory kinds in
  `packages/contracts/src/ai/helper-chat.ts` (additive MINOR). The entry carries
  `sourceAgent`, `sourceRequestId`, `scenarioVersionId`, `runIds`,
  `recommendations[]` and `createdAt`.
- **Durable store.** Memory expires in 30 days and chat history is not persisted,
  so memory cannot be the long-term copy. The Helper API (not the model, not the
  agent) writes a `Recommendation` record to DynamoDB under the project, next to
  the memory entry. DynamoDB is chosen for fast retrieval when listing and
  opening recommendations. Recommendations are short text, so they stay inside
  the "DynamoDB holds metadata" rule only because the contract caps the text
  length per recommendation and the number of recommendations per record. There
  is no S3 overflow. A result over the cap is truncated at a sentence boundary
  with a visible "truncated" marker, and the full text stays in the source
  planning or evaluation request. Product agents still never write to the store.
- **Record shape.** `recommendationId`, `projectId`, `sourceAgent`,
  `sourceRequestId`, `scenarioVersionId`, `runIds`, `recommendations[]`,
  `createdAt`, `createdBy`. Records are immutable. Nothing updates them, and
  there is no "used" flag.
- **Key design.** Partition by project and sort by creation time, so listing a
  project's recommendations is one query. Document the entity and access
  pattern in `docs/DATA_MODEL.md` before the table change.
- **Routes.** `GET /projects/{projectId}/ai/recommendations`, `GET .../{id}` and
  `DELETE .../{id}`. They need `evaluation.view` to read. Delete is limited to
  the creator and project owners.
- **Why memory still exists.** It is the quick index Spín uses in a chat, with
  untrusted-text sanitising on read-back. The durable record is the authority,
  and Spín re-reads it before acting. Losing a memory entry loses nothing.
- **Evaluation recommendations are text.** They are a "Next step to test" and
  not a patch set, so they can't be applied directly. Creating a scenario from
  one goes through the planning agent, then the normal approval gate.
- **Display.** `SpinDelegationCard` gains a recommendations section and a
  "Create scenario from this" action. The action sends a new user message, so the
  one-delegation-per-turn rule holds.

## Place references in recommendations

- **Structured targets.** A recommendation carries `targets[]` next to its text:
  `{ kind, id, networkRevisionId, displayName, crossStreets? }`. `kind` is
  `ROAD_SEGMENT`, `INTERSECTION` or `TRAFFIC_SIGNAL`. Wire ids stay `edgeId`,
  `junctionId` and `tlsId` underneath. The UI and the localised text say road
  segment and intersection, per `glossary.md`.
- **Resolution.** The agent calls `find_streets` and the network read tools
  (`get_network_facts`, `get_focus_area`, `get_signal_programs`) and copies names
  and ids from the results. For evaluation, per-segment results already carry the
  ids, so the agent resolves their names from the network revision.
- **Naming rules.** Segment: street name, plus the cross streets at its ends if
  the name matches more than one segment in the focus area. Intersection: the
  names of the streets that meet there. No name in the data: show the id with
  "unnamed road segment".
- **Validation.** A shared function in the Helper API checks every target resolves
  in its `networkRevisionId`, and that `displayName` equals the network data. The
  evaluation guard gets a matching rule and a new reason code, `UNRESOLVED_TARGET`.
  A mismatch rejects the recommendation and is not repaired.
- **Text.** The "Next step to test: ..." sentence must mention each target by
  display name. The Helper API checks that the `displayName` of every target
  appears in the text, so the sentence and the structured list agree.
- **Contracts.** `targets[]` is optional and additive on the evaluation report's
  `recommendation`, on planning candidate rationale, and on the `Recommendation`
  record. This touches the `ai-evaluation-agent` contract, so it ships under the
  MINOR rule and is announced in that spec's Request Register.
- **Card.** Each target renders as a chip: name, with the ID as secondary text.
  Selecting it sends a `highlight` UI action, and the chip works without the map.
- **Storage.** Targets are part of the capped record. Limit the number of targets
  per recommendation and the length of each `displayName`.

## Risks

- A wrong routing decision wastes an AI request. Mitigation: evals, and show the
  target agent and inputs on the card before it starts, with cancel.
- Evaluation takes minutes. Mitigation: async card, no long Lambda.
- Spín restating results can slip in predictions. Mitigation: relay the report
  fields, keep the reply guard and add evals.
- Steering and the Spín prompt currently contradict each other. This feature
  updates the prompt, which still says "You cannot start, cancel or compare runs".
