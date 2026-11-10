// Kind_Classifier (Requirements 16.1–16.3). A DEMAND result requires an equal
// `interventionsChecksum`, which is how "same street plan" is checked.
import { COMPARABILITY_FIELDS } from '@simtj/contracts';
import { DEMAND_COMPARABILITY_FIELDS, type DemandComparabilityField } from '../contract-gaps.js';
import type { RunSnapshot } from './snapshots.js';

export type KindClass = 'STREET_CHANGE' | 'DEMAND' | 'INCOMPARABLE';

export function demandFieldValue(s: RunSnapshot, f: DemandComparabilityField): string | number {
  switch (f) {
    case 'sumoVersion':
      return s.manifest.sumoVersion;
    case 'interventionsChecksum':
      return s.version.interventionsChecksum;
    default:
      return s.run[f];
  }
}

/** The differing members of the Demand_Comparability_Fields, in that list's order. */
export function differingFields(b: RunSnapshot, c: RunSnapshot): DemandComparabilityField[] {
  return DEMAND_COMPARABILITY_FIELDS.filter(
    (f) => demandFieldValue(b, f) !== demandFieldValue(c, f),
  );
}

export function classifyComparisonKind(baseline: RunSnapshot, candidate: RunSnapshot): KindClass {
  const d = differingFields(baseline, candidate);
  const comparabilityDiffs = d.filter((f) =>
    (COMPARABILITY_FIELDS as readonly string[]).includes(f),
  );
  if (comparabilityDiffs.length === 0) return 'STREET_CHANGE';
  if (d.length === 1 && d[0] === 'demandRevisionId') return 'DEMAND';
  return 'INCOMPARABLE';
}
