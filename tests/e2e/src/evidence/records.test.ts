import { describe, expect, it } from 'vitest';
import { reqIdsOf, testIdOf, toTestRecords } from './records.js';
import { renderEvidenceMd } from './render-md.js';
import { buildEvidence } from './builder.js';

// @req REQ-INTEGRATED-E2E-11
const R = 'REQ' + '-';
describe('test records', () => {
  it('maps attempts, quarantine and skip reasons to statuses', () => {
    const recs = toTestRecords(
      [
        { testId: 'a::pass', project: 'checks', attempts: [{ outcome: 'passed' }], reqIds: [] },
        { testId: 'a::flaky', project: 'checks', attempts: [{ outcome: 'failed' }, { outcome: 'passed' }], reqIds: [] },
        { testId: 'a::fail', project: 'slice', attempts: [{ outcome: 'failed' }, { outcome: 'failed' }], reqIds: [R + 'X-01'] },
        { testId: 'a::skip', project: 'paths', attempts: [{ outcome: 'skipped' }], skipReason: 'DEPENDENCY_FAILED:slice', reqIds: [] },
        { testId: 'a::quar', project: 'paths', attempts: [{ outcome: 'failed' }], reqIds: [] },
      ],
      [{ testId: 'a::quar', owner: 'geo-agent', reason: 'cache' }],
    );
    expect(recs.map((r) => r.status)).toEqual(['passed', 'flaky', 'failed', 'skipped', 'quarantined']);
    expect(recs[3]?.reason).toBe('DEPENDENCY_FAILED:slice');
    expect(recs[4]).toMatchObject({ owner: 'geo-agent', reason: 'cache' });
  });
  it('reads Req_Tags from titles and annotations; builds a test id', () => {
    expect(reqIdsOf(`x @req ${R}A-01`, [{ type: 'req', description: R + 'B-02' }, { type: 'other', description: R + 'C-03' }])).toEqual([R + 'A-01', R + 'B-02']);
    expect(testIdOf('rbac\\a.spec.ts', ['suite', 'case'])).toBe('rbac/a.spec.ts::suite > case');
  });
  it('renders a summary that states a local run cannot meet G6', () => {
    const e = buildEvidence({ e2eRunId: 'e2e-12345678-1234-4234-8234-123456789abc', mode: 'local-fixture', environment: 'local', commitSha: 'abc1234', startedAt: 'a', endedAt: 'b', gate: { verdict: 'NOT_MET', reasons: ['CLOUD_SLICE_NOT_RUN'] } });
    expect(renderEvidenceMd(e)).toContain('Gate G6: **NOT_MET** (CLOUD_SLICE_NOT_RUN)');
  });
});
