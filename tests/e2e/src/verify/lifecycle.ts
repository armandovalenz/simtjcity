export const LIFECYCLE = ['CREATED', 'VALIDATING', 'QUEUED', 'PREPARING', 'RUNNING', 'FINALIZING', 'SUCCEEDED'] as const;

/** True when `observed` appears in `of` in order, each element at a strictly later position. */
export function isOrderedSubsequence(observed: readonly string[], of: readonly string[]): boolean {
  let last = -1;
  for (const s of observed) {
    const at = of.indexOf(s);
    if (at <= last) return false;
    last = at;
  }
  return true;
}
