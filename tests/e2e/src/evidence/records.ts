import { classifyTestStatus } from './statuses.js';
import type { Evidence } from './model.js';

export interface AttemptRecord {
  readonly outcome: 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';
}
export interface RawTest {
  readonly testId: string;
  readonly project: string;
  readonly attempts: readonly AttemptRecord[];
  readonly skipReason?: string;
  readonly reqIds: readonly string[];
}
export interface QuarantineEntry {
  readonly testId: string;
  readonly owner?: string | undefined;
  readonly reason?: string | undefined;
}

/** Req_Tags carried by a test: `@req` in the title plus `req` annotations. */
export function reqIdsOf(title: string, annotations: readonly { type: string; description?: string | undefined }[]): string[] {
  const ids = new Set<string>();
  for (const m of title.matchAll(/@req\s+(REQ-[A-Z0-9-]+-\d{2})/g)) ids.add(m[1] as string);
  for (const a of annotations) if (a.type === 'req' && a.description !== undefined) ids.add(a.description);
  return [...ids].sort();
}

export function testIdOf(file: string, titlePath: readonly string[]): string {
  return `${file.split('\\').join('/')}::${titlePath.join(' > ')}`;
}

export function toTestRecords(raw: readonly RawTest[], quarantine: readonly QuarantineEntry[]): Evidence['tests'] {
  const q = new Map(quarantine.map((e) => [e.testId, e]));
  return raw.map((t) => {
    const entry = q.get(t.testId);
    const c = classifyTestStatus({
      attempts: t.attempts.map((a) => ({ passed: a.outcome === 'passed' })),
      quarantined: entry !== undefined,
      ...(entry?.reason !== undefined ? { quarantineReason: entry.reason } : {}),
      ...(t.skipReason !== undefined ? { skipReason: t.skipReason } : {}),
    });
    return {
      testId: t.testId,
      project: t.project,
      status: c.status,
      reason: c.reason,
      attempts: t.attempts.map((a) => a.outcome),
      reqIds: [...t.reqIds],
      ...(entry?.owner !== undefined ? { owner: entry.owner } : {}),
    };
  });
}
