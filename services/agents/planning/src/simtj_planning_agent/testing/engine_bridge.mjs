// Test support: runs the REAL TypeScript scenario engine (packages/scenario-engine/dist) on a
// JSON request read from stdin and prints the JSON result. Not product code; never deployed.
// Request: { engineUrl, index, roads, patchSets: [...] }.
import { readFileSync } from 'node:fs';

const request = JSON.parse(readFileSync(0, 'utf8'));
const engine = await import(request.engineUrl);
const built = engine.buildNetworkContext(request.index, request.roads);
if (!built.ok) {
  process.stdout.write(JSON.stringify({ ok: false, errors: built.errors }));
} else {
  const edges = [...built.context.edges.values()].map((e) => ({
    edgeId: e.edgeId,
    canonicalEdgeId: e.canonicalEdgeId,
    twinEdgeId: e.twinEdgeId,
    baseDirection: e.baseDirection,
  }));
  const validations = (request.patchSets ?? []).map((patchSet) =>
    engine.validatePatchSet(patchSet, built.context),
  );
  process.stdout.write(JSON.stringify({ ok: true, edges, validations }));
}
