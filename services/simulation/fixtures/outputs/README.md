# Run output fixtures (LABELLED FAKE)

Small valid output sets written by the Python runner with `--engine fake`. The manifest
`sumoVersion` ends in `-fake`: nothing here came from a SUMO simulation. They exist so the
TypeScript `verifyRunOutputs` is tested against what the Python writer really emits
(`src/finalize/output-fixtures.test.ts`). Regenerate with
`node scripts/generate-output-fixtures.mjs` (needs `uv`).
