// Row-level validation of one vehicles-per-hour field (scenario-setup-ux R6.9). The bound comes from
// the contract (`MAX_VEHICLES_PER_HOUR_PER_CELL`) as the caller passes it; the rule is the contract's
// own `boundedInt(0, MAX)`. Pure.
export type VolumeError = 'notInteger' | 'negative' | 'tooLarge';
export function validateVolume(
  text: string,
  max: number,
): { ok: true; value: number } | { ok: false; error: VolumeError } {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: 0 };
  const n = Number(trimmed);
  if (!Number.isFinite(n) || !Number.isInteger(n)) return { ok: false, error: 'notInteger' };
  if (n < 0) return { ok: false, error: 'negative' };
  if (n > max) return { ok: false, error: 'tooLarge' };
  return { ok: true, value: n };
}
