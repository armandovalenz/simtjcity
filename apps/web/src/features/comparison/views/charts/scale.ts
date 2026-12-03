// Chart scale domains (Requirements 18.5 to 18.7). Pure. Recharts maps a value to a pixel; this file
// only decides the domains and the ticks it maps over. No function here returns a number that is
// shown as a metric value, a difference or a percent; every displayed text comes from
// `model/format.ts`.

const magnitude = (value: number): number => (value < 0 ? -value : value);

/** The largest magnitude among the non-null values, never below `floor`. */
export function symmetricMax(values: readonly (number | null)[], floor: number): number {
  let max = floor;
  for (const value of values) {
    if (value !== null && magnitude(value) > max) max = magnitude(value);
  }
  return max;
}

/** The largest value, or 1 when every value is 0 or less, so a 0-based domain is never empty. */
export function linearMax(values: readonly number[]): number {
  let max = 0;
  for (const value of values) if (value > max) max = value;
  return max > 0 ? max : 1;
}

/** The five tick values of a symmetric domain: −max, −max/2, 0, max/2, max. */
export function divergingTicks(max: number): readonly number[] {
  const mid = max / 2;
  return [-max, -mid, 0, mid, max];
}
