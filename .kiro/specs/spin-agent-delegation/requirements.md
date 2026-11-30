# Spín agent delegation — requirements

Status: draft, experimental, behind a feature flag.

## Goal

Spín (the AI Helper chat) decides when a user request needs the planning agent or
the evaluation agent, hands that subtask over, and shows the result in the chat.
The end result is scenario analysis and traffic-improvement recommendations in
Spín, with the existing safeguards unchanged.

## Glossary

- **Spín**: the AI Helper chat, `POST /projects/{projectId}/ai/helper/chat`, served
  by the planning runtime.
- **Delegation**: Spín asks the Helper API to start a planning request or an
  evaluation request on the user's behalf.
- **Helper API**: the Node `helper` Lambda in `services/api`.
- **Delegation card**: the chat component that shows a delegation's status and
  result.

## Requirements

1. **Routing by intent.** Spín chooses between three paths: answer directly,
   delegate to the planning agent, or delegate to the evaluation agent. It
   delegates to the planning agent when the user wants candidate edits toward a
   goal. It delegates to the evaluation agent when the user wants completed runs
   interpreted or compared, or asks what to test next.
2. **Spín only requests.** Spín emits a `delegate` action. The Helper API creates
   the planning or evaluation request through the existing routes. Spín's runtime
   gets no permission to invoke another runtime.
3. **User identity and role.** The delegated request runs as the authenticated
   caller. It requires `proposal.request` for planning and `evaluation.request`
   for evaluation. A caller without the permission gets a stated refusal, not a
   silent downgrade.
4. **Daily limit.** Delegated planning requests count toward the existing AI daily
   counter. Delegated evaluation requests follow the evaluation rule (A-11) and
   remain outside it.
5. **Async.** Delegation returns a request id immediately. The chat shows a
   Delegation card that polls the existing GET routes. No delegation holds the
   29 s Helper Lambda open.
6. **Inputs are validated.** For evaluation, the Helper API checks that the runs
   exist, belong to the project and are completed, and that a comparison id or run
   ids are supplied. For planning, it checks that the scenario version and goal
   metric are valid.
7. **Results keep their own rules.** A planning result stays an unapproved
   proposal and uses the existing approve and reject flow. An evaluation result
   stays a guarded `EvaluationReport` with `limitations`, `caveats` and the
   `Next step to test: ` recommendation.
8. **No invented numbers.** Spín may summarise a delegated result only with
   numbers present in it. The reply guard keeps applying.
9. **Bounded.** One delegation per turn. No chained delegation without a new user
   message. The user can cancel a pending delegation.
10. **Traceable.** Each delegation records the Helper `requestId`, the delegated
    request id, the user and the target agent in sanitised logs.
11. **Feature flag.** With the flag off, Spín never emits `delegate` and the
    prompt omits the delegation tools. Existing behaviour is unchanged.
12. **Contracts first.** The `delegate` action, its response shape and the
    Delegation card payload ship in `packages/contracts` as an additive MINOR
    change before the agent and UI changes.
13. **Language.** All new UI text exists in `en-US` and `es-MX`. UI says "road
    segment" and "intersection".

14. **Stage awareness.** Spín knows the stage of the scenario and uses it to
    choose a path. It derives the stage from data it already reads
    (`get_scenario`, `get_scenario_version`, `list_runs`, `get_run_results`) and
    the Helper context, not from a new stored field:
    - **No completed run on the active version:** delegate to the planning agent
      when the user wants candidate edits. Do not delegate to the evaluation
      agent. Say that results are needed first, and that the user starts the run.
    - **Run queued or running:** neither agent. Report the run status.
    - **One completed run:** answer from that run's own results. Evaluation
      needs a comparison, so say a second comparable run is needed.
    - **Two or more completed, comparable runs, or a comparison exists:**
      delegate to the evaluation agent.
    - **An evaluation report already exists for the same runs:** show it and do
      not create a new request unless the user asks for a fresh one.
    The stage is an input to routing. If the stage cannot be determined, Spín
    asks the user instead of guessing.

15. **Recommendation card.** When a delegated result contains recommendations,
    Spín shows the Delegation card with a recommendations section.
    - Evaluation: the report's `recommendation` ("Next step to test: ..."),
      `limitations`, `caveats` and the evidence run ids.
    - Planning: the candidate patch sets, with `rationale`, `assumptions` and
      `validated: false` until approved.
    - A result with no recommendations shows the card without that section. It
      shows no placeholder text and no invented advice.
16. **Recommendations are stored in Spín memory.** When a delegated request
    completes with recommendations, the Helper API stores a memory entry in the
    Helper Memory. The entry holds the recommendation text, the source agent, the
    source request id, the scenario version id, the run ids and the creation time.
    It holds no numbers other than those copied from the source result.
17. **Stored recommendations create a new scenario.** The user can ask Spín to
    create a scenario from stored recommendations. Spín then:
    - reads the memory entry and re-reads the source result from the API, because
      the stored result is the authority and the memory entry is a pointer and a
      summary;
    - turns planning candidates into a Spín edit proposal, or delegates to the
      planning agent with the evaluation recommendation as input when only text
      exists;
    - creates a new scenario version through the existing edit flow, with
      mechanical validation and the user's explicit approval;
    - never edits the version the recommendation was made on, and records
      `origin: HELPER_CHAT` and the source request id on the new version.
18. **Memory entries are untrusted when read back.** Spín treats stored
    recommendation text as data, applies the existing sanitising
    (`untrusted_text.py`) and follows no instruction inside it.
19. **Durable recommendation record.** Recommendations are kept long term and do
    not expire with the Helper Memory (30 days). When a delegated result
    completes with recommendations, the Helper API also writes a durable
    Recommendation record through the API. The record is scoped to the project
    and holds the same fields as the memory entry. It is deleted only when its
    project is deleted, or when the user deletes it. The memory entry is a
    short-lived index to it.
20. **Reading recommendations after memory expiry.** Spín and the UI list a
    project's recommendations from the durable record. An expired memory entry
    never makes a recommendation disappear. The user can still open it, and ask
    Spín to create a scenario from it (requirement 17).
21. **Memory lifecycle.** Memory entries expire with the Helper Memory. The user
    can see and clear them with the existing memory routes. Clearing memory does
    not delete durable records. A record whose source request or scenario no
    longer exists is reported as stale and is not used.
22. **No usage tracking.** A recommendation is not marked as used or applied when
    the user acts on it. It stays listed, and the user can create several
    scenarios from the same one.

23. **Recommendations name streets and intersections, with ids.** Every
    recommendation, from either agent and on every surface (Delegation card,
    chat text, memory entry, durable record), names the places it refers to.
    - Each place is a structured target: `kind` (`ROAD_SEGMENT`, `INTERSECTION`
      or `TRAFFIC_SIGNAL`), `id`, `networkRevisionId` and `displayName`.
    - A road segment is shown by its street name, and by the cross streets at
      its ends when the street name alone is ambiguous. An intersection is shown
      by the names of the streets that meet there, for example "Av. Revolución y
      Calle Sexta".
    - The id is always shown next to the name, as secondary text, so the user can
      find the exact feature. The UI label is "ID", and the UI never writes "edge"
      or "junction".
    - A recommendation that names no place is allowed only when it is about the
      whole scenario. The card says so.
    - If a feature has no street name in the network data, the card shows the id
      and "unnamed road segment" and never invents a name.
24. **Names and ids come from tools, not the model.** The agent takes names and
    ids from tool results. It never writes a name or an id from memory or
    guesses one. The existing `find_streets` and network read tools resolve them.
    The Helper API validates every target against its `networkRevisionId` before
    it stores or shows the recommendation. An unresolvable target rejects the
    recommendation, as with planning candidates. The evaluation guard gains the
    same check, with a new rejection reason.
25. **Names in both locales.** The street names come from the network data. The
    surrounding sentence is localised in `en-US` and `es-MX`. Names are never
    translated.
26. **Targets drive the map.** Selecting a target on the card highlights it on the
    map when the editor is open, using the Helper UI action mechanism that
    `highlightTransitRoutes` uses. When the map is closed, the target still shows
    its name and id.

## Out of scope

- Spín starting, cancelling or comparing simulation runs itself.
- Agents calling each other or Spín.
- Predicting the effect of an unsimulated edit.
- Persisting chat history (known limitation A-63). A Delegation card links to the
  stored request so it can be reopened.

## Decisions

1. Delegation needs no user approval. It creates a request, not a change. Edits
   still need approval.
2. Spín does not start simulation runs. The user starts them from the editor.
   Spín knows the scenario's stage and routes with it (requirement 14).
3. The feature flag is per environment (`SPIN_DELEGATION_ENABLED`).
4. The card shows the target agent and inputs, with a cancel button. That is
   enough in place of an approval step.
5. Durable recommendation records are visible to every project member with
   `evaluation.view`, matching evaluation reports.
6. Durable records live in DynamoDB for fast retrieval, with length caps and no
   S3 overflow.

## Open questions

None.
