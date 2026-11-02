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

## Known contract ambiguities — resolved in the contracts PR

The normative docs once disagreed. `contracts-agent` decided, recorded each
decision in `packages/contracts`, and updated the losing document in the same PR.

1. **Scenario version field name on a run.** Resolved: `scenarioVersionId`
   everywhere a run or manifest references a version, and `versionId` only as the
   primary key *inside* the `ScenarioVersion` entity itself. Recorded in
   `packages/contracts/DECISIONS.md` and enforced across `RunRecord`,
   `ResultManifest`, `RunFingerprintInputs` and `ComparisonResult` (the
   schema-walk test rejects `versionId` on any Contract other than
   `ScenarioVersion`).
2. **Scenario version id format.** Resolved: the zero-padded `v000001` form —
   `VersionIdSchema` with pattern `^v[0-9]{6}$`, the sort key `VERSION#v000001`,
   and `v000000` rejected. Recorded in `packages/contracts/DECISIONS.md` and
   `VersionIdSchema` (`packages/contracts/src/primitives/ids.ts`).
3. **Comparison metric names.** Resolved by D-02 (`product.md`):
   `meanTravelTimeSeconds`, `meanWaitingTimeSeconds`, `totalDelaySeconds`,
   `throughputVehicles`, `meanStopCount`. Recorded in
   `packages/contracts/DECISIONS.md` and `D02_METRICS`
   (`packages/contracts/src/constants/metrics.ts`), the single source for
   `RunMetrics`, `ComparisonResult` deltas and `EvaluationReport` findings.
