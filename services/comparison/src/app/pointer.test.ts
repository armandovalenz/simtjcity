import { describe, expect, it } from 'vitest';
import { buildPointerItem, parsePointer, pointerKey, toSummary } from './pointer.js';

const result = {
  comparisonId: 'cmp-0123456789abcdef0123456789',
  projectId: 'prj-00000000000000000000000001',
  baselineRunId: 'run-00000000000000000000000001',
  comparisonRunIds: ['run-00000000000000000000000002'],
  comparisonKind: 'STREET_CHANGE' as const,
  comparable: true,
  createdAt: '2026-11-12T18:00:00.000Z',
};
const build = (): ReturnType<typeof buildPointerItem> =>
  buildPointerItem({
    result,
    resultS3Key:
      'projects/prj-00000000000000000000000001/comparisons/cmp-0123456789abcdef0123456789/result.json',
    resultChecksum: `sha256:${'a'.repeat(64)}`,
    createdBy: '00000000-0000-4000-8000-0000000000a1',
  });

describe('Feature: scenario-comparison', () => {
  describe('Comparison_Pointer', () => {
    it('buildPointerItem sets keys, the list index and ProjectItemsPK (geo X-16)', () => {
      const item = build();
      expect(item).toMatchObject({
        ...pointerKey(result.comparisonId),
        GSI1PK: `PROJECT#${result.projectId}#COMPARISONS`,
        ProjectItemsPK: `PROJECTITEMS#${result.projectId}`,
        createdBy: '00000000-0000-4000-8000-0000000000a1',
      });
      expect(item.GSI1SK.startsWith(`${result.createdAt}#`)).toBe(true);
    });
    it('toSummary drops createdBy and resultS3Key and keeps exactly the summary keys', () => {
      const summary = toSummary(build());
      expect(Object.keys(summary).sort()).toEqual([
        'baselineRunId',
        'comparable',
        'comparisonId',
        'comparisonKind',
        'comparisonRunIds',
        'createdAt',
      ]);
    });
    it('parsePointer accepts the built item and rejects a corrupted one with a fixed message', () => {
      expect(parsePointer({ ...build() }).comparisonId).toBe(result.comparisonId);
      expect(() => parsePointer({ ...build(), comparable: 'yes' })).toThrow(
        'stored item does not match its contract',
      );
      expect(() => parsePointer({ ...build(), extra: 1 })).toThrow();
    });
  });
});
