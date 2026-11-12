// `evaluationReportKey` (ai-evaluation-agent A-02, DC-34): the Report_Artifact key. It is not an
// S3KeyKind yet (see EVALUATION_REPORT_KEY_TEMPLATE), so the round-trip and the argument
// rejection are checked here; the TS/Python parity is part of the Key_Builder parity corpus.
import { describe, expect, it } from 'vitest';
import { KeyBuilderError, aiResultKey, evaluationReportKey, parseKey } from './keys.js';

describe('Feature: data-contracts, evaluationReportKey (DC-34)', () => {
  it('builds projects/{projectId}/ai/evaluations/{reportId}/report.json', () => {
    expect(evaluationReportKey({ projectId: 'prj-demo', reportId: 'rep-001' })).toBe(
      'projects/prj-demo/ai/evaluations/rep-001/report.json',
    );
  });

  it('rejects a wrong-prefix or malformed ID with KeyBuilderError', () => {
    for (const args of [
      { projectId: 'prj-demo', reportId: 'req-001' },
      { projectId: 'proj-demo', reportId: 'rep-001' },
      { projectId: 'prj-demo', reportId: 'rep-001/../x' },
      { projectId: 'prj-demo', reportId: '' },
    ]) {
      expect(() => evaluationReportKey(args)).toThrow(KeyBuilderError);
    }
  });

  it('is not read as an aiResult key', () => {
    const key = evaluationReportKey({ projectId: 'prj-demo', reportId: 'rep-001' });
    expect(parseKey(key)).toBeNull();
    expect(key).not.toBe(aiResultKey({ projectId: 'prj-demo', requestId: 'req-001' }));
  });
});
