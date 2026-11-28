import { describe, expect, it } from 'vitest';
import { INDEX, ROADS } from '../testing/selection-fixtures';
import { buildSelectionIndex, polylineLengthMeters, searchIndex } from './selection-index';

describe('buildSelectionIndex', () => {
  it('lists drivable road segments only, with name, lanes, length and end intersections', () => {
    expect([...INDEX.edges.keys()]).toEqual(['e1', 'e2', 'e3']);
    const e1 = INDEX.edges.get('e1');
    expect(e1).toMatchObject({
      name: 'Avenida Revolución',
      laneCount: 2,
      fromJunctionId: 'j1',
      toJunctionId: 'j2',
    });
    // 0.001 degrees of latitude is about 111 m.
    expect(e1?.lengthMeters).toBeGreaterThan(110);
    expect(e1?.lengthMeters).toBeLessThan(112);
    expect(INDEX.edges.get('e3')).toMatchObject({ name: null, laneCount: 1 });
    expect(INDEX.edges.get('e2')?.laneCount).toBeNull();
  });

  it('connects an intersection to its road segments and to its signal', () => {
    expect(INDEX.junctions.get('j1')).toMatchObject({
      edgeIds: ['e1', 'e2'],
      signalized: true,
      tlsId: 'tls-1',
    });
    expect(INDEX.junctions.get('j2')).toMatchObject({ signalized: false, tlsId: null });
    // The artifact says nothing about j3: the index does not guess.
    expect(INDEX.junctions.get('j3')?.signalized).toBeNull();
  });

  it('keeps a signal with its controlled intersections and link count', () => {
    expect(INDEX.signals.get('tls-1')).toEqual({
      tlsId: 'tls-1',
      position: [-117.0, 32.5],
      junctionIds: ['j1'],
      linkCount: 8,
    });
  });

  it('is empty without roads', () => {
    const empty = buildSelectionIndex(null, []);
    expect(empty.edges.size + empty.junctions.size + empty.signals.size).toBe(0);
    expect(ROADS).not.toBeNull();
  });
});

describe('polylineLengthMeters', () => {
  it('is 0 for fewer than two points', () => {
    expect(polylineLengthMeters([])).toBe(0);
    expect(polylineLengthMeters([[-117, 32.5]])).toBe(0);
  });
});

describe('searchIndex', () => {
  it('finds road segments by street name, ignoring case and accents', () => {
    expect(searchIndex(INDEX, 'revolucion').map((o) => o.id)).toEqual(['e1']);
    expect(searchIndex(INDEX, 'CALLE').map((o) => o.id)).toEqual(['e2']);
  });

  it('finds an intersection and a traffic signal by id, signals first', () => {
    const hits = searchIndex(INDEX, '1');
    expect(hits.map((o) => `${o.kind}:${o.id}`)).toEqual([
      'signal:tls-1',
      'junction:j1',
      'edge:e1',
    ]);
  });

  it('labels an unnamed road segment with its id', () => {
    expect(searchIndex(INDEX, 'e3')[0]).toMatchObject({ kind: 'edge', id: 'e3', label: 'e3' });
  });

  it('lists a few of each kind for an empty query and nothing for no match', () => {
    expect(searchIndex(INDEX, '').length).toBe(7);
    expect(searchIndex(INDEX, 'zzzz')).toEqual([]);
  });

  it('never returns more than the limit', () => {
    expect(searchIndex(INDEX, '', 4)).toHaveLength(4);
  });
});
