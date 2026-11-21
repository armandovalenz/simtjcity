import { z } from 'zod';

const EntrySchema = z
  .object({
    testId: z.string().min(1),
    owner: z.string().optional(),
    issueUrl: z.string().optional(),
    addedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
    reason: z.string().optional(),
  })
  .strict();
export const QuarantineListSchema = z.object({ entries: z.array(EntrySchema) }).strict();
export type QuarantineList = z.infer<typeof QuarantineListSchema>;

export const QUARANTINE_MAX_DAYS = 14;

export interface QuarantineProblem {
  readonly rule: 'E2E_LINT_QUARANTINE_OWNER' | 'E2E_LINT_QUARANTINE_ISSUE' | 'E2E_LINT_QUARANTINE_EXPIRED';
  readonly testId: string;
}

/** `commitDate` is `git show -s --format=%cI HEAD`; no wall clock is read. */
export function lintQuarantine(list: QuarantineList, commitDate: string): QuarantineProblem[] {
  const now = Date.parse(commitDate);
  const out: QuarantineProblem[] = [];
  for (const e of list.entries) {
    if (e.owner === undefined || e.owner.trim() === '') out.push({ rule: 'E2E_LINT_QUARANTINE_OWNER', testId: e.testId });
    if (e.issueUrl === undefined || !/^https:\/\//.test(e.issueUrl)) out.push({ rule: 'E2E_LINT_QUARANTINE_ISSUE', testId: e.testId });
    if (now - Date.parse(e.addedOn) > QUARANTINE_MAX_DAYS * 86_400_000) out.push({ rule: 'E2E_LINT_QUARANTINE_EXPIRED', testId: e.testId });
  }
  return out;
}
