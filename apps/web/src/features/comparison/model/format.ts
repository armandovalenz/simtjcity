// Display formatting for stored comparison numbers (Requirements 9.5, 9.6, 11.2). The only
// arithmetic in the feature is display rounding, done by `Intl.NumberFormat` through the shell's
// `formatNumber`. A stored number is never recomputed here (static.test.ts).
import { METRIC_UNITS, type D02Metric, type DeltaEntry, type MetricUnit } from '@simtj/contracts';
import type { Locale } from '../../../shared/i18n/locale';
import { formatNumber } from '../../../shared/i18n/format';
import type { MessageKey, Translated } from '../../../shared/i18n/i18n';

export type Translator = (key: MessageKey, params?: Readonly<Record<string, string>>) => Translated;

/** Decimal places per unit (9.5): seconds 1, vehicles 0, stops 2. */
export const UNIT_DIGITS: Readonly<Record<MetricUnit, number>> = Object.freeze({
  seconds: 1,
  vehicles: 0,
  stops: 2,
});
const PERCENT_DIGITS = 1;

function unitText(value: number, unit: MetricUnit, locale: Locale, t: Translator): string {
  const digits = UNIT_DIGITS[unit];
  const category = new Intl.PluralRules(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).select(value);
  const form = category === 'one' ? 'one' : 'other';
  return t(`comparison.units.${unit}.${form}`);
}

function numberWithUnit(
  value: number,
  unit: MetricUnit,
  locale: Locale,
  t: Translator,
  signed: boolean,
): string {
  const digits = UNIT_DIGITS[unit];
  const number = formatNumber(locale, value, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    ...(signed ? { signDisplay: 'exceptZero' as const } : {}),
  });
  const label = unitText(value, unit, locale, t);
  return `${number} ${label}`;
}

/** A stored metric value with its catalog unit, for example "312.4 seconds". */
export function formatMetric(
  value: number,
  unit: MetricUnit,
  locale: Locale,
  t: Translator,
): string {
  return numberWithUnit(value, unit, locale, t, false);
}

/** A stored signed delta, for example "-12.3 seconds"; zero carries no sign. */
export function formatDelta(
  delta: number,
  unit: MetricUnit,
  locale: Locale,
  t: Translator,
): string {
  return numberWithUnit(delta, unit, locale, t, true);
}

/** The absolute value of a stored delta, for the difference sentence (11.7). */
export function formatAbsoluteDelta(
  delta: number,
  unit: MetricUnit,
  locale: Locale,
  t: Translator,
): string {
  return numberWithUnit(Math.abs(delta), unit, locale, t, false);
}

/**
 * A stored `deltaPercent` with one decimal and "%". A `null` percent is "not computable" and never
 * shows 0 or Infinity: ZERO_BASELINE gives "n/a (baseline is 0)" (9.5), OUT_OF_RANGE its own
 * text, and a missing reason the generic one.
 */
export function formatDeltaPercent(
  percent: number | null,
  reason: DeltaEntry['deltaPercentReason'],
  locale: Locale,
  t: Translator,
): string {
  if (percent === null) {
    if (reason === 'ZERO_BASELINE') return t('comparison.percentNotAvailable');
    if (reason === 'OUT_OF_RANGE') return t('comparison.percentOutOfRange');
    return t('comparison.percentNotComputable');
  }
  const number = formatNumber(locale, percent, {
    minimumFractionDigits: PERCENT_DIGITS,
    maximumFractionDigits: PERCENT_DIGITS,
    signDisplay: 'exceptZero',
  });
  return `${number}%`;
}

/** The percent text of a stored delta entry, as the table, glance cards and charts show it. */
export function formatEntryPercent(entry: DeltaEntry, locale: Locale, t: Translator): string {
  return formatDeltaPercent(
    entry.deltaPercent,
    // A zero baseline is the only way a bare null percent arises (RF-06).
    entry.deltaPercentReason ?? (entry.baseline === 0 ? 'ZERO_BASELINE' : undefined),
    locale,
    t,
  );
}

export function outcomeLabelKey(outcome: DeltaEntry['outcome']): MessageKey {
  return `comparison.outcome.${outcome}`;
}

export function metricLabelKey(metric: D02Metric): MessageKey {
  return `comparison.metrics.${metric}`;
}

export function unitOfMetric(metric: D02Metric): MetricUnit {
  return METRIC_UNITS[metric];
}
