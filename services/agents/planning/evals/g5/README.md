# G5 handoff bundle: planning proposal ready for approval

**Recorded model, not a live model.** These files come from the Recorded_Model path of the
planning eval suite: the Planning_API and Planning_Worker on in-memory fakes, the Strands agent
run in process with a scripted recording, and an in-process fake of the SimTJ read APIs over the
committed Zona Río fixture. No Bedrock, AgentCore or AWS call produced them. Demand is
synthetic.

## Files

| File | What it is |
|---|---|
| `fixtures/result.json` | The Proposal_Artifact bytes, stored at `projects/prj-fixture-zona-rio/ai/req-00000000000000000000000001/result.json` |
| `fixtures/proposal-pointer.json` | The `PROPOSAL#prop-000001` / `META` item; `resultChecksum` is the SHA-256 of `result.json` |
| `fixtures/planning-request.json` | The `PLANREQ#req-00000000000000000000000001` / `META` item (`SUCCEEDED`) |
| `fixtures/approve-request.json` | The approval call: `candidateId` `cand-a`, `expectedHeadVersionId` `v000001` (the fixture baseline), `Idempotency-Key` |

## Fixed IDs

- project `prj-fixture-zona-rio`, study area `area-fixture-zona-rio`, scenario `scn-zona-rio-a`,
  source version `v000001`
- network revision `net-fixture-zona-rio-v1`, demand revision `demand-fixture-zona-rio-v1`
- request `req-00000000000000000000000001`, proposal `prop-000001`,
  correlation `00000000-0000-4000-8000-000000000001`

## Use

The G5 approval test (requested from `geo-agent` in `services/api`, or `integration-owner` in
`tests/e2e`) seeds its stores from the Zona Río fixture and these files read-only, approves
`cand-a`, and expects `validatePatchSet` to return `valid: true` on the merged operations and a
scenario version with `parentVersionId` `v000001` and `createdBy.kind` `AI_APPROVED`. The
planning side's half is checked against a Python stub in
`src/simtj_planning_agent/evals/test_approval_contract.py`.

## Rebuild

```bash
uv run python services/agents/planning/evals/g5/build_bundle.py          # write
uv run python services/agents/planning/evals/g5/build_bundle.py --check  # compare only
```
