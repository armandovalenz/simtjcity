// Signal_Timeline (Requirement 8). Pure lookups: the state of a signal at `t` is a function of the
// chunk and `t` only, so seeks, steps and loops need no special case (history independence, 8.10).
import type { Appearance } from './signal-color.js';
import { appearanceOf } from './signal-color.js';
import type { DecodedSignal, DecodedSignalChunk } from './signal-decoder.js';
import type { SignalHead } from './signal-heads.js';

/** State of the last change with time at or before `t`, or `initial` (binary search). */
export function stateAt(sig: DecodedSignal, t: number): string {
  let lo = 0;
  let hi = sig.times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((sig.times[mid] as number) <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? sig.initial : (sig.states[lo - 1] as string);
}

export function statesAt(chunk: DecodedSignalChunk, t: number): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const [tlsId, sig] of chunk.signals) out.set(tlsId, stateAt(sig, t));
  return out;
}

export interface HeadAppearances {
  readonly appearances: ReadonlyMap<string, Appearance>;
  /** `tlsId` of every head whose `tlsLinkIndex` is not below the state string length (9.10). */
  readonly outOfRange: readonly string[];
}

/**
 * Appearance of each head: the character at `tlsLinkIndex` of its signal's state. A head whose
 * signal has no state in `states` is `unknown` (8.6), as is one whose index is out of range.
 */
export function headAppearances(
  heads: readonly SignalHead[],
  states: ReadonlyMap<string, string>,
): HeadAppearances {
  const appearances = new Map<string, Appearance>();
  const outOfRange = new Set<string>();
  for (const h of heads) {
    const state = states.get(h.tlsId);
    if (state === undefined) {
      appearances.set(h.headId, 'unknown');
    } else if (h.tlsLinkIndex >= state.length) {
      appearances.set(h.headId, 'unknown');
      outOfRange.add(h.tlsId);
    } else {
      appearances.set(h.headId, appearanceOf(state.charAt(h.tlsLinkIndex)));
    }
  }
  return { appearances, outOfRange: [...outOfRange] };
}

/** Heads whose appearance differs from `prev` (a head missing from `prev` counts as changed). */
export function diffHeads(
  prev: ReadonlyMap<string, Appearance>,
  next: ReadonlyMap<string, Appearance>,
): readonly { headId: string; appearance: Appearance }[] {
  const changes: { headId: string; appearance: Appearance }[] = [];
  for (const [headId, appearance] of next) {
    if (prev.get(headId) !== appearance) changes.push({ headId, appearance });
  }
  return changes;
}

/** Counts per appearance for the Signal_Summary_Line (9.5). */
export function countAppearances(
  appearances: ReadonlyMap<string, Appearance>,
): Record<Appearance, number> {
  const counts: Record<Appearance, number> = { red: 0, yellow: 0, green: 0, off: 0, unknown: 0 };
  for (const a of appearances.values()) counts[a] += 1;
  return counts;
}
