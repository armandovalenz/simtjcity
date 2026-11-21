import { describe, expect, it } from 'vitest';
import { MATRIX_JSON, MATRIX_MD, runTrace, type TraceFs } from './cli.js';

const files: Record<string, string> = {
  '.kiro/specs/s/requirements.md': '### Requirement 1: A thing (REQ-S-01, P0)\n### Requirement 2: Other (REQ-S-02, P1)\n',
  'pkg/a.test.ts': "// @req REQ-S-01\nit('does a', () => {});\n// @req REQ-NOPE-01\nit('x', () => {});\n",
};
const fsOf = (extra: Record<string, string> = {}): TraceFs => {
  const all = { ...files, ...extra };
  return { listFiles: () => Object.keys(all), read: (p) => all[p] as string, readOptional: (p) => all[p] ?? null };
};

// @req REQ-INTEGRATED-E2E-10
describe('runTrace', () => {
  it('two runs over the same tree are byte-identical', () => {
    expect(runTrace(fsOf(), false).writes).toEqual(runTrace(fsOf(), false).writes);
  });
  it('reports an unknown tag and exits 1', () => {
    const r = runTrace(fsOf(), false);
    expect(r.stderr).toEqual(['TRACE_UNKNOWN_REQ pkg/a.test.ts']);
    expect(r.exitCode).toBe(1);
  });
  it('reports an unmapped P0 and a stale matrix with --check', () => {
    const r0 = runTrace(fsOf(), false);
    const noTests = fsOf({ 'pkg/a.test.ts': '' });
    expect(runTrace(noTests, false).stderr).toContain('TRACE_P0_UNMAPPED REQ-S-01');
    const stale = runTrace(fsOf({ [MATRIX_JSON]: '{}\n', [MATRIX_MD]: r0.writes[MATRIX_MD] as string }), true);
    expect(stale.stderr).toContain('TRACE_MATRIX_STALE');
    const fresh = runTrace(fsOf({ [MATRIX_JSON]: r0.writes[MATRIX_JSON] as string, [MATRIX_MD]: r0.writes[MATRIX_MD] as string }), true);
    expect(fresh.stderr).not.toContain('TRACE_MATRIX_STALE');
  });
});
