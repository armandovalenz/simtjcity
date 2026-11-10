import { describe, expect, it } from 'vitest';
import {
  comparisonsPartition,
  decodePageToken,
  encodePageToken,
  MAX_PAGE_TOKEN_LENGTH,
} from './page-token.js';

const P = 'prj-01aaaaaaaaaaaaaaaaaaaaaaaa';
const key = {
  PK: 'COMPARISON#cmp-1',
  SK: 'META',
  GSI1PK: comparisonsPartition(P),
  GSI1SK: '2026-01-01T00:00:00.000Z#abc',
};

describe('page token', () => {
  it('round-trips a GSI1 key for its project', () => {
    expect(decodePageToken(encodePageToken({ projectId: P, lastKey: key }), P)).toEqual(key);
  });
  it('rejects another project, garbage and an oversized token', () => {
    const t = encodePageToken({ projectId: P, lastKey: key });
    expect(decodePageToken(t, 'prj-01bbbbbbbbbbbbbbbbbbbbbbbb')).toEqual({ error: 'INVALID' });
    expect(decodePageToken('%%%', P)).toEqual({ error: 'INVALID' });
    expect(decodePageToken('', P)).toEqual({ error: 'INVALID' });
    expect(decodePageToken('A'.repeat(MAX_PAGE_TOKEN_LENGTH + 1), P)).toEqual({ error: 'INVALID' });
  });
  it('rejects a key naming another partition even with a matching projectId', () => {
    const t = encodePageToken({
      projectId: P,
      lastKey: { ...key, GSI1PK: 'PROJECT#prj-other#COMPARISONS' },
    });
    expect(decodePageToken(t, P)).toEqual({ error: 'INVALID' });
  });
});
