// @vitest-environment node
// Joined signals (Requirement 31, SIGNAL_CLUSTER_UNSUPPORTED). The rule is the runner's
// `_is_joined`: a junction is joined when its `tlsId` differs from its ID or when another junction
// has the same `tlsId`.
import { describe, expect, it } from 'vitest';
import { indexGeometry } from './network-geometry';
import { joinedSignalJunctionIds, removalCheck } from './signal-sharing';
import { smallGeometry } from '../testing/geometry';

function withTls(tls: Readonly<Record<string, string | null>>): ReturnType<typeof indexGeometry> {
  const base = smallGeometry();
  return indexGeometry({
    ...base,
    junctions: base.junctions.map((j) => {
      const tlsId = tls[j.junctionId] ?? null;
      return { ...j, tlsId, signalized: tlsId !== null };
    }),
  });
}

describe('Feature: 2d-editor joined signals (Requirement 31)', () => {
  it('a signal whose program has the junction ID is not joined', () => {
    expect(joinedSignalJunctionIds(withTls({ b: 'b' })).size).toBe(0);
  });
  it('a signal whose tlsId is not its own ID is joined', () => {
    // The shipped geometry fixture names the program of b "tls-b".
    expect([...joinedSignalJunctionIds(indexGeometry(smallGeometry()))]).toEqual(['b']);
  });
  it('two junctions sharing one tlsId are both joined', () => {
    expect([...joinedSignalJunctionIds(withTls({ b: 'b', c: 'b' }))].sort()).toEqual(['b', 'c']);
  });
  it('unsignalized junctions are never joined', () => {
    expect(joinedSignalJunctionIds(withTls({})).size).toBe(0);
  });
  it('removalCheck: joined blocks, no geometry is unknown, a draft-added signal is always removable', () => {
    const joined = new Set(['b']);
    expect(removalCheck('b', true, joined)).toBe('joined');
    expect(removalCheck('x', true, joined)).toBe('ok');
    expect(removalCheck('b', true, null)).toBe('unknown');
    expect(removalCheck('a', false, joined)).toBe('ok');
    expect(removalCheck('a', false, null)).toBe('ok');
  });
});
