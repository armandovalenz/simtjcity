// Disclosures and limitations (Requirements 4.1–4.3, 8.2). They never change
// `comparable` or `deltas`.
import type { ComparisonDisclosure, ComparisonLimitation } from '@simtj/contracts';
import type { RunSnapshot } from './snapshots.js';

const trips = (
  s: RunSnapshot,
): { requestedTrips: number; routedTrips: number; unroutableTrips: number } => ({
  requestedTrips: s.manifest.routability.requestedTrips,
  routedTrips: s.manifest.routability.routedTrips,
  unroutableTrips: s.manifest.routability.unroutableTrips,
});

/** `candidates` must already be in sorted order. */
export function buildDisclosures(
  baseline: RunSnapshot,
  candidates: readonly RunSnapshot[],
): ComparisonDisclosure[] {
  const out: ComparisonDisclosure[] = [];
  for (const c of candidates) {
    if (c.run.scenarioVersionId === baseline.run.scenarioVersionId) {
      out.push({ code: 'SAME_SCENARIO_VERSION', runId: c.run.runId });
    }
    if (c.manifest.routability.unroutableTrips !== baseline.manifest.routability.unroutableTrips) {
      out.push({
        code: 'UNROUTABLE_TRIPS_DIFFER',
        runId: c.run.runId,
        baseline: trips(baseline),
        candidate: trips(c),
      });
    }
  }
  return out;
}

/** One `SINGLE_SEED` entry when every compared run shares the seed. */
export function buildLimitations(
  baseline: RunSnapshot,
  candidates: readonly RunSnapshot[],
): ComparisonLimitation[] {
  return candidates.every((c) => c.run.seed === baseline.run.seed)
    ? [{ code: 'SINGLE_SEED', seed: baseline.run.seed }]
    : [];
}
