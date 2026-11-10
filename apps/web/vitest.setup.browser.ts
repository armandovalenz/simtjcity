// Browser-suite setup, before the root `vitest.setup.ts`. That file reads `process.env['CI']`,
// and a real browser has no `process`. Give it an empty environment (so the local, unseeded
// property-test budget applies) instead of editing the repo-scaffold file.
const scope = globalThis as { process?: { env: Record<string, string | undefined> } };
scope.process ??= { env: {} };
