// Chart scale geometry (Requirement 18.5 to 18.7). Pure. This is the only arithmetic the charts do:
// it maps a stored number to an SVG coordinate. No function here returns a number that is shown as
// a metric value, a difference or a percent; every displayed text comes from `model/format.ts`.

/** A symmetric scale around a zero axis at `center`, reaching `half` units at ±`max`. */
export interface DivergingScale {
  readonly center: number;
  readonly half: number;
  readonly max: number;
}

/** A scale from 0 at `start` to `max` at `start + length`. */
export interface LinearScale {
  readonly start: number;
  readonly length: number;
  readonly max: number;
}

export interface BarGeometry {
  readonly x: number;
  readonly width: number;
}

const magnitude = (value: number): number => (value < 0 ? -value : value);

/** The largest magnitude among the non-null values, never below `floor`. */
export function symmetricMax(values: readonly (number | null)[], floor: number): number {
  let max = floor;
  for (const value of values) {
    if (value !== null && magnitude(value) > max) max = magnitude(value);
  }
  return max;
}

/** The largest value, or 1 when every value is 0 or less, so the scale never divides by 0. */
export function linearMax(values: readonly number[]): number {
  let max = 0;
  for (const value of values) if (value > max) max = value;
  return max > 0 ? max : 1;
}

export function divergingX(scale: DivergingScale, value: number): number {
  return scale.center + (value / scale.max) * scale.half;
}

/** A bar from the zero axis to `value`, on the left for a negative value. */
export function divergingBar(scale: DivergingScale, value: number): BarGeometry {
  const end = divergingX(scale, value);
  return end < scale.center
    ? { x: end, width: scale.center - end }
    : { x: scale.center, width: end - scale.center };
}

/** The five tick values of a symmetric scale: −max, −max/2, 0, max/2, max. */
export function divergingTicks(scale: DivergingScale): readonly number[] {
  const mid = scale.max / 2;
  return [-scale.max, -mid, 0, mid, scale.max];
}

/** A bar from 0; a value at or below 0 has no width. */
export function linearBar(scale: LinearScale, value: number): BarGeometry {
  const width = value > 0 ? (value / scale.max) * scale.length : 0;
  return { x: scale.start, width };
}
