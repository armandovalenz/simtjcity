// Notices above the table (Requirements 4.4, 8.4, 16.16). Pure, fixed order: the DEMAND banner,
// SINGLE_SEED, then per candidate UNROUTABLE and SAME_VERSION. No dismiss state.
import type { ComparisonResult } from '@simtj/contracts';
import type { MessageKey } from '../../../shared/i18n/i18n';

export interface Notice {
  readonly kind: 'DEMAND_BANNER' | 'SINGLE_SEED' | 'UNROUTABLE' | 'SAME_VERSION';
  readonly runId?: string;
  readonly key: MessageKey;
  readonly params: Readonly<Record<string, string>>;
}

export function buildNotices(r: ComparisonResult): Notice[] {
  const notices: Notice[] = [];
  if (r.comparisonKind === 'DEMAND') {
    notices.push({ kind: 'DEMAND_BANNER', key: 'comparison.demandBanner', params: {} });
  }
  const single = r.limitations[0];
  if (single !== undefined) {
    notices.push({
      kind: 'SINGLE_SEED',
      key: 'comparison.singleSeed',
      params: { seed: String(single.seed) },
    });
  }
  for (const runId of r.comparisonRunIds) {
    for (const d of r.disclosures) {
      if (d.runId !== runId || d.code !== 'UNROUTABLE_TRIPS_DIFFER') continue;
      notices.push({
        kind: 'UNROUTABLE',
        runId,
        key: 'comparison.unroutable',
        params: { n: String(d.baseline.unroutableTrips), m: String(d.candidate.unroutableTrips) },
      });
    }
    for (const d of r.disclosures) {
      if (d.runId !== runId || d.code !== 'SAME_SCENARIO_VERSION') continue;
      notices.push({
        kind: 'SAME_VERSION',
        runId,
        key: 'comparison.sameVersion',
        params: { runId },
      });
    }
  }
  return notices;
}
