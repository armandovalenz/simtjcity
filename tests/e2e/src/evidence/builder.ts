import { EvidenceSchema, type Evidence } from './model.js';
import type { GateVerdict } from './gate.js';

export type EvidenceInputs = Partial<Omit<Evidence, 'evidenceVersion' | 'g6' | 'e2eRunId' | 'mode' | 'environment' | 'commitSha' | 'startedAt' | 'endedAt'>> &
  Pick<Evidence, 'e2eRunId' | 'mode' | 'environment' | 'commitSha' | 'startedAt' | 'endedAt'> & { readonly gate: GateVerdict };

/** Always returns a schema-valid report, including for an aborted run with no tests and no slice state. */
export function buildEvidence(i: EvidenceInputs): Evidence {
  const { gate, ...rest } = i;
  return EvidenceSchema.parse({
    evidenceVersion: 1,
    approvedBy: null,
    versions: {},
    substitutes: [],
    slice: null,
    tests: [],
    measurements: {},
    demand: [],
    cost: null,
    rbacMatrix: null,
    isolationChecks: [],
    a11y: { violations: [] },
    cleanup: null,
    manualChecks: [],
    attachments: [],
    redactions: 0,
    ...rest,
    g6: { verdict: gate.verdict, reasons: [...gate.reasons] },
  });
}

/** Report written when global setup aborts: no tests, `NOT_MET`, reason equal to the abort code. */
export function buildAbortEvidence(i: Pick<EvidenceInputs, 'e2eRunId' | 'mode' | 'environment' | 'commitSha' | 'startedAt' | 'endedAt'>, abortCode: string): Evidence {
  return buildEvidence({ ...i, gate: { verdict: 'NOT_MET', reasons: [abortCode] } });
}
