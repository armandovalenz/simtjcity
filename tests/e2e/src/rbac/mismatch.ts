import { matchesOutcome, type Outcome } from './expected-outcome.js';

export interface CallResult {
  readonly callId: string;
  readonly expected: Outcome;
  readonly status: number;
  readonly code: string | null;
}
export interface Mismatch extends CallResult {
  readonly index: number;
}

/** Every call whose observed status and code do not match its Expected_Outcome, in plan order. */
export function collectMismatches(results: readonly CallResult[]): Mismatch[] {
  const out: Mismatch[] = [];
  results.forEach((r, index) => {
    if (!matchesOutcome(r.expected, r.status, r.code)) out.push({ ...r, index });
  });
  return out;
}

export function mismatchTable(ms: readonly Mismatch[]): string {
  return ms
    .map((m) => `${m.callId} expected=${m.expected.kind === 'allowed' ? 'allowed' : String(m.expected.status)} got=${String(m.status)}${m.code === null ? '' : ` ${m.code}`}`)
    .join('\n');
}
