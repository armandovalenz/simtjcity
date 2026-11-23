import type { MetricUnit } from '@simtj/contracts';

const PRECISION: Readonly<Record<MetricUnit, number>> = { seconds: 1, vehicles: 0, stops: 2 };
export const precisionFor = (u: MetricUnit): number => PRECISION[u];

export function formatAtUnitPrecision(value: number, unit: MetricUnit, locale: string): string {
  const p = PRECISION[unit];
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: p,
    maximumFractionDigits: p,
    signDisplay: 'exceptZero',
  }).format(value);
}
