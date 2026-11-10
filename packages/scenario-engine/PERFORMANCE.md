# Performance — @simtj/scenario-engine

Every target below is a **hypothesis** until a measured number with date, environment and commit
is recorded next to it. Nothing here is a claim about the deployed system.

## validatePatchSet, 200 operations (Requirement 14.4)

| Target | Status |
|---|---|
| Median under 300 ms on a 200-operation patch set | hypothesis; the local in-process figure below is far under it, but no browser, Lambda or Fargate measurement exists |

Benchmark: `src/validate.bench.test.ts` (does not assert the target; it prints the figures).

```bash
pnpm --filter @simtj/scenario-engine exec vitest run src/validate.bench.test.ts --reporter=verbose
```

Input: Zona Río reference network (`fixtures/zona-rio/reference/`), 200 `SET_EDGE_DIRECTION`
operations (`ONE_WAY_FORWARD`) on the first 200 canonical twin edges by `edgeId`. One warm-up call
discarded, then 20 timed calls with `performance.now()`.

The patch set is **not valid**: the result has `valid=false` with 50 issues (the issue list is
capped), so this measures the full pipeline including topology issue collection, not a
valid-only path.

Three consecutive runs (one process each):

| Run | Median | p95 | Max |
|---|---|---|---|
| 1 | 3.33 ms | 4.75 ms | 10.05 ms |
| 2 | 3.04 ms | 4.55 ms | 8.06 ms |
| 3 | 3.10 ms | 4.45 ms | 8.14 ms |

- Date: 2026-11-08
- Environment: Apple M5, 10 logical cores, 16 GiB, Darwin 25.6.0 arm64, Node v24.22.2 (local
  laptop via Vitest, not a browser, Lambda or Fargate)
- Commit: base `31fcc20`; the benchmark and this document were uncommitted when measured.

Scope: the in-process `validatePatchSet` call on an already built Network_Context. It excludes
`buildNetworkContext`, JSON parse and any React or network time.
