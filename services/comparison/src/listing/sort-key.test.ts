import { describe, expect, it } from 'vitest';
import { pointerSortKey, tieKey } from './sort-key.js';

describe('list sort key', () => {
  it('complements every hex nibble', () => {
    expect(tieKey('cmp-0123456789abcdef')).toBe('fedcba9876543210');
    expect(tieKey('cmp-ffff')).toBe('0000');
  });
  it('a descending sort gives createdAt descending, then comparisonId ascending', () => {
    const rows = [
      { createdAt: '2026-01-01T00:00:00.000Z', id: 'cmp-aa' },
      { createdAt: '2026-01-02T00:00:00.000Z', id: 'cmp-05' },
      { createdAt: '2026-01-01T00:00:00.000Z', id: 'cmp-0b' },
      { createdAt: '2026-01-01T00:00:00.000Z', id: 'cmp-ff' },
    ];
    const sorted = rows
      .map((r) => ({ ...r, key: pointerSortKey(r.createdAt, r.id) }))
      .sort((a, b) => (a.key < b.key ? 1 : -1))
      .map((r) => r.id);
    expect(sorted).toEqual(['cmp-05', 'cmp-0b', 'cmp-aa', 'cmp-ff']);
  });
});
