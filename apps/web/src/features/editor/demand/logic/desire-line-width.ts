// Desire line width (Requirement 23.12 to 23.14, A-20). Pure: no React, no DOM, no network (ED-7).
export const MIN_DESIRE_LINE_WIDTH_PX = 1;
export const MAX_DESIRE_LINE_WIDTH_PX = 12;

/**
 * Proportional to volume above the 1 px floor and capped at 12 px. `null` for a volume of zero or
 * less, which is not drawn (23.13). The largest volume of a view gets the widest line.
 */
export function desireLineWidth(volume: number, maxVolume: number): number | null {
  if (!(volume > 0)) return null;
  if (!(maxVolume > 0)) return MAX_DESIRE_LINE_WIDTH_PX;
  const proportional = (MAX_DESIRE_LINE_WIDTH_PX * volume) / maxVolume;
  return Math.min(MAX_DESIRE_LINE_WIDTH_PX, Math.max(MIN_DESIRE_LINE_WIDTH_PX, proportional));
}
