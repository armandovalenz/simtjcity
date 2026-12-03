import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveMapPlaces } from './delegation-port-logic';

const open = {
  networkRevisionId: 'net-001',
  edges: new Set(['e1', 'e2']),
  junctions: new Set(['j1']),
};
const place = (
  kind: 'ROAD_SEGMENT' | 'INTERSECTION' | 'TRAFFIC_SIGNAL',
  id: string,
  networkRevisionId = 'net-001',
) => ({ kind, id, networkRevisionId });

describe('resolveMapPlaces', () => {
  it('maps a road segment to an edge, an intersection and a signal to a junction', () => {
    expect(
      resolveMapPlaces(
        [place('ROAD_SEGMENT', 'e1'), place('INTERSECTION', 'j1'), place('TRAFFIC_SIGNAL', 'j1')],
        open,
      ),
    ).toEqual([
      { kind: 'edge', id: 'e1' },
      { kind: 'junction', id: 'j1' },
    ]);
  });

  it('drops unknown ids and places from another network revision, and never guesses', () => {
    expect(
      resolveMapPlaces(
        [
          place('ROAD_SEGMENT', 'e404'),
          place('ROAD_SEGMENT', 'e1', 'net-002'),
          place('INTERSECTION', 'e1'),
        ],
        open,
      ),
    ).toEqual([]);
  });

  // Property: whatever is asked, only known ids of the open revision come back, once each.
  it('Property: results are known, unique and from the open revision', () => {
    const id = fc.constantFrom('e1', 'e2', 'j1', 'x9');
    const kind = fc.constantFrom('ROAD_SEGMENT', 'INTERSECTION', 'TRAFFIC_SIGNAL' as const);
    const rev = fc.constantFrom('net-001', 'net-002');
    fc.assert(
      fc.property(fc.array(fc.tuple(kind, id, rev), { maxLength: 30 }), (rows) => {
        const out = resolveMapPlaces(
          rows.map(([k, i, r]) => place(k as 'ROAD_SEGMENT', i, r)),
          open,
        );
        const keys = out.map((p) => `${p.kind}:${p.id}`);
        expect(new Set(keys).size).toBe(keys.length);
        for (const p of out) {
          expect((p.kind === 'edge' ? open.edges : open.junctions).has(p.id)).toBe(true);
        }
      }),
    );
  });
});
