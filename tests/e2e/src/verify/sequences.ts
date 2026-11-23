export type SequenceCheck = { ok: true } | { ok: false; index: number };

/** Returns the index of the first element that is not greater than its predecessor. */
export function checkStrictlyIncreasing(seqs: readonly number[]): SequenceCheck {
  for (let i = 1; i < seqs.length; i++) {
    const prev = seqs[i - 1] as number;
    const cur = seqs[i] as number;
    if (!(cur > prev)) return { ok: false, index: i };
  }
  return { ok: true };
}
