import type { TestStatus } from './gate.js';

export interface AttemptInfo {
  readonly passed: boolean;
}
export interface StatusInput {
  readonly attempts: readonly AttemptInfo[];
  readonly quarantined: boolean;
  readonly quarantineReason?: string;
  readonly skipReason?: string;
}
export interface Classified {
  readonly status: TestStatus;
  readonly reason: string | null;
}

export function classifyTestStatus(i: StatusInput): Classified {
  if (i.quarantined) return { status: 'quarantined', reason: i.quarantineReason?.trim() || 'QUARANTINED' };
  if (i.skipReason !== undefined) return { status: 'skipped', reason: i.skipReason.trim() || 'SKIPPED' };
  const last = i.attempts[i.attempts.length - 1];
  if (last?.passed === true) {
    return i.attempts.length > 1
      ? { status: 'flaky', reason: 'PASSED_ON_RETRY' }
      : { status: 'passed', reason: null };
  }
  return { status: 'failed', reason: 'FAILED_ALL_ATTEMPTS' };
}

export function overallResult(records: readonly Classified[]): 'passed' | 'failed' {
  return records.some((r) => r.status === 'failed') ? 'failed' : 'passed';
}
