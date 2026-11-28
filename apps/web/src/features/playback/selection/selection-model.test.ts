import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addItem,
  EMPTY_IDS,
  MAX_SELECTED_PER_KIND,
  pickTop,
  removeItem,
  type SelectionIds,
  type SelectionItem,
  type SelectionKind,
} from './selection-model';

const kindArb = fc.constantFrom<SelectionKind>('signal', 'junction', 'edge');
const itemArb = fc.record({ kind: kindArb, id: fc.stringMatching(/^[a-z0-9]{1,6}$/) });

describe('pickTop', () => {
  it('prefers a signal over a junction over an edge', () => {
    const edge = { kind: 'edge', id: 'e1' } as const;
    const junction = { kind: 'junction', id: 'j1' } as const;
    const signal = { kind: 'signal', id: 'tls1' } as const;
    expect(pickTop([edge, junction, signal])).toEqual(signal);
    expect(pickTop([edge, junction])).toEqual(junction);
    expect(pickTop([edge])).toEqual(edge);
    expect(pickTop([])).toBeNull();
  });

  it('keeps the topmost candidate within one kind', () => {
    expect(
      pickTop([
        { kind: 'edge', id: 'top' },
        { kind: 'edge', id: 'below' },
      ]),
    ).toEqual({ kind: 'edge', id: 'top' });
  });

  it('Property: the result is always of the highest-priority kind present', () => {
    fc.assert(
      fc.property(fc.array(itemArb, { maxLength: 12 }), (items) => {
        const top = pickTop(items);
        if (items.length === 0) return top === null;
        const rank = { signal: 0, junction: 1, edge: 2 } as const;
        const best = Math.min(...items.map((i) => rank[i.kind]));
        return top !== null && rank[top.kind] === best && items.includes(top);
      }),
    );
  });
});

describe('addItem', () => {
  const edge = (id: string): SelectionItem => ({ kind: 'edge', id });

  it('a plain click replaces the whole selection', () => {
    const first = addItem(EMPTY_IDS, edge('a'), false).ids;
    const more = addItem(first, { kind: 'junction', id: 'j' }, true).ids;
    const result = addItem(more, edge('b'), false);
    expect(result.outcome).toBe('replaced');
    expect(result.ids).toEqual({ edges: ['b'], junctions: [], signals: [] });
  });

  it('shift+click adds, keeps the order, and ignores an item already selected', () => {
    let ids: SelectionIds = addItem(EMPTY_IDS, edge('a'), true).ids;
    ids = addItem(ids, edge('b'), true).ids;
    expect(addItem(ids, edge('a'), true)).toEqual({ ids, outcome: 'already' });
    expect(ids.edges).toEqual(['a', 'b']);
  });

  it('caps each kind at 50 and reports it, leaving the selection unchanged', () => {
    let ids: SelectionIds = EMPTY_IDS;
    for (let i = 0; i < MAX_SELECTED_PER_KIND; i += 1) {
      ids = addItem(ids, edge(`e${String(i)}`), true).ids;
    }
    expect(ids.edges).toHaveLength(50);
    const over = addItem(ids, edge('one-more'), true);
    expect(over.outcome).toBe('capped');
    expect(over.ids).toBe(ids);
    // Another kind has its own cap.
    expect(addItem(ids, { kind: 'junction', id: 'j1' }, true).outcome).toBe('added');
  });

  it('Property: no sequence of additive picks exceeds the cap or duplicates an id', () => {
    fc.assert(
      fc.property(fc.array(itemArb, { maxLength: 200 }), (items) => {
        let ids: SelectionIds = EMPTY_IDS;
        for (const item of items) ids = addItem(ids, item, true).ids;
        return [ids.edges, ids.junctions, ids.signals].every(
          (list) => list.length <= MAX_SELECTED_PER_KIND && new Set(list).size === list.length,
        );
      }),
    );
  });

  it('removeItem drops one item and nothing else', () => {
    const ids = addItem(addItem(EMPTY_IDS, edge('a'), true).ids, edge('b'), true).ids;
    expect(removeItem(ids, edge('a')).edges).toEqual(['b']);
    expect(removeItem(ids, edge('zzz'))).toBe(ids);
  });
});
