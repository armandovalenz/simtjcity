// "Not compared" lines (Requirement 8.5). Pure: one line per stored mismatch, in order.
import type { ComparabilityField, ComparisonResult } from '@simtj/contracts';
import type { MessageKey } from '../../../shared/i18n/i18n';
import type { Translator } from './format';

export const FIELD_LABEL_KEYS: Readonly<Record<ComparabilityField, MessageKey>> = Object.freeze({
  networkRevisionId: 'comparison.fields.networkRevisionId',
  demandRevisionId: 'comparison.fields.demandRevisionId',
  seed: 'comparison.fields.seed',
  durationSeconds: 'comparison.fields.durationSeconds',
  sumoVersion: 'comparison.fields.sumoVersion',
});

export interface MismatchLine {
  readonly runId: string;
  readonly key: MessageKey;
  readonly params: Readonly<Record<string, string>>;
}

function valueText(field: ComparabilityField, value: string | number, t: Translator): string {
  return field === 'durationSeconds'
    ? t('comparison.durationValue', { n: String(value) })
    : String(value);
}

/** Parameters carry the already translated field label, so the line is one catalog string. */
export function buildMismatchLines(r: ComparisonResult, t: Translator): MismatchLine[] {
  return r.mismatches.map((m) => ({
    runId: m.runId,
    key: 'comparison.mismatchLine',
    params: {
      field: t(FIELD_LABEL_KEYS[m.field]),
      baselineValue: valueText(m.field, m.baselineValue, t),
      candidateValue: valueText(m.field, m.candidateValue, t),
    },
  }));
}
