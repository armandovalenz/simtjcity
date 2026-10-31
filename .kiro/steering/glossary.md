---
inclusion: always
---

# Canonical vocabulary

One term per concept, in code, prose, UI copy, commit messages and specs. The
existing docs use several competing names for the same thing; the **Use** column
wins.

Parenthesized numbers are occurrence counts of the rejected term across `docs/`,
`.kiro/specs/` and `README.md`, so you can gauge how often you will meet it. A
rejected term with no number appears rarely or only in passing.

## Domain terms

| Use | Not | Meaning |
|---|---|---|
| **study area** | project area (3) | User-chosen bounded geography. Entity `StudyArea`, id `areaId`, prefix `area-`. |
| **network revision** | network version | An immutable OSM-derived network build. Id `networkRevisionId`, prefix `net-`. |
| **demand revision** | demand snapshot (2) | An immutable synthetic demand build. Id `demandRevisionId`, prefix `demand-`. |
| **scenario** | — | A named line of versions over one study area. Id `scenarioId`, prefix `scn-`. |
| **scenario version** | variant (18) | One immutable saved state of a scenario. Prefix `v`, zero-padded. |
| **patch set** | intervention (15), mutation (10), scenario change (1) | The whole change document belonging to a scenario version. |
| **operation** | intervention, patch, edit | One atomic change inside a patch set. Id `opId`, carries a `type`. |
| **run** | simulation job (1), job | One SUMO execution. Id `runId`, prefix `run-`. |
| **baseline** | control, reference run | The unmodified scenario version or its run, used as the comparison floor. Field `baselineRunId`. |
| **candidate** | proposal run, test variant | A modified scenario version or its run, compared against a baseline. Fields `candidateId`, `comparisonRunIds`. |
| **result manifest** | output manifest | The authoritative record of a finished run. |
| **edge** | road segment (6), street, link | A directed network segment. Id `edgeId`. SUMO's term — use it in code. |
| **junction** | node, intersection (11) | A network node. Id `junctionId`. SUMO's term — use it in code. |

**Two deliberate exceptions:**

1. "road segment" and "intersection" are the correct words in UI copy and
   user-facing error messages. Users do not know what an edge or a junction is.
   Keep `edge`/`junction` in code, types and logs.
2. "**traffic intervention**" is correct in product-level prose for the
   real-world planning concept — it is what the product is *about*. It is never
   the name of a data structure. A patch set is not "an intervention".

### Why "patch set" and not "intervention"

`interventions.json`, `interventionsS3Key` and `projects/.../interventions.json`
are already fixed by `docs/DATA_MODEL.md` and the S3 key layout. Those names
stay — renaming storage keys is not worth the churn. But "intervention" and
"patch set" currently name the *same object* in the same documents, which is the
actual problem. Resolution:

- **Prose, types and variables:** patch set, containing operations.
- **File names, S3 keys and existing wire fields:** keep `interventions*`.
- Treat them as synonyms for one concept, and never introduce a third name.

## Agent terms

Two unrelated kinds of agent share the word. Always qualify.

| Use | Meaning |
|---|---|
| **development agent** | A Kiro agent writing this repository through branches and PRs. Named `<role>-agent` in `structure.md`. |
| **product agent** | One of the two runtime Python Strands agents on AgentCore: the **planning agent** and the **evaluation agent**. |

Never write a bare "the agent" where both readings are possible. Kiro is not in
the product request path.

## Status vocabulary

- **Study area:** as defined in `docs/DATA_MODEL.md` (`READY` and its precursors).
- **Run lifecycle:** `CREATED → VALIDATING → QUEUED → PREPARING → RUNNING →
  FINALIZING → SUCCEEDED`, or `FAILED` / `CANCELLED`. This sequence is fixed by
  `docs/ARCHITECTURE_V2.md`; do not add or rename states.
- **Data labels shown to users:** `LIVE`, `REPLAY`, and synthetic-demand
  disclosure. These are product promises — see `product.md`.

## Known contract ambiguities — resolve in the contracts PR, do not guess

The normative docs disagree. `contracts-agent` decides, records the decision in
`packages/contracts`, and updates the losing document in the same PR.

1. **Scenario version field name on a run.** `docs/DATA_MODEL.md` line 35 uses
   `versionId` on `SimulationRun`; `docs/CONTRACT_EXAMPLES.md` lines 27 and 37
   use `scenarioVersionId` on the simulation job and result manifest.
   Recommendation: `scenarioVersionId` everywhere a run or manifest references a
   version, and `versionId` only as the primary key *inside* the
   `ScenarioVersion` entity itself.
2. **Scenario version id format.** `docs/DATA_MODEL.md` shows both
   `SCENARIO#id/VERSION#000001` and `"versionId":"v002"`. Pick one padding and
   prefix convention.
3. **Comparison metric names.** Only `meanTravelTimeSeconds` and the goal
   `reduce_waiting_time` appear anywhere in the docs. The full metric set is an
   open product decision (`product.md`); the evaluation agent's contract cannot
   be finalized before it is fixed.
