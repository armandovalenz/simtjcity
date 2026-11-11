# scenario-comparison: measured evidence

Owner: `comparison-agent`. Every number below was observed, with the environment it was observed in.
A target is a hypothesis until a row with a measured value exists for it (`testing.md`).

## Latency of `POST /comparisons`

Request shape: 1 baseline run and `MAX_COMPARISON_RUNS` (4) candidate runs, a new comparison each
time (201). Latency is measured around the handler call. It excludes API Gateway, Lambda cold start
and any network to AWS.

| Measurement | Target | Date | Environment | Hardware | Commit SHA | Samples | p50 | p95 | Cold starts | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| Handler latency, local emulators | 2,000 ms | 2026-11-10 | local: DynamoDB Local 3.1.0 + MinIO 2025.4.22 in Docker, Node v24.22.2, handler in-process | Apple M5, macOS 26.6.2 | e3e398d (plus uncommitted working tree) | 20 | 49.2 ms | 71.4 ms | not applicable (in-process) | measured, local only |
| Handler latency, `dev` stack | 2,000 ms | not measured | AWS `dev` (API Gateway + Lambda `comparison`) | not measured | not measured | not measured | not measured | not measured | not measured | hypothesis: needs a human-approved `dev` deploy |

Notes:

- The local row says nothing about AWS. DynamoDB Local and MinIO run on the same machine as the
  handler, so network and service latency are far lower than on AWS. It does not support a claim that
  the 2,000 ms target is met.
- Max of the 20 local samples: 77.9 ms.
- Each sample uses its own project, because a create needs a new Input_Set. Runs come from the
  `fixedSnapshot` generator that also produced `fixtures/runs/` (a labeled generator, not SUMO output).
- Reproduce: `docker compose -f services/comparison/test/local/compose.yaml up -d --wait`, then
  `pnpm --filter @simtj/comparison test:integration` (the harness prints one `LATENCY {...}` line),
  then `docker compose -f services/comparison/test/local/compose.yaml down`.
- The `dev` row is filled by a human after an approved deploy. No deploy ran in this work.
