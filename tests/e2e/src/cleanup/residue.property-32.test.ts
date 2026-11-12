import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findProjectResidue, type StoredItem } from './residue.js';

const ids = ['prj-ab', 'prj-abc', 'prj-x'] as const;
describe('Feature: integrated-e2e', () => {
  it('Property 32: Cascade residue oracle (Validates: Requirements 15.7)', () => {
    // Feature: integrated-e2e, Property 32: Cascade residue oracle
    // @req REQ-INTEGRATED-E2E-15
    fc.assert(
      fc.property(fc.array(fc.record({ owner: fc.constantFrom(...ids), shape: fc.constantFrom(0, 1, 2) }), { maxLength: 12 }), fc.array(fc.record({ owner: fc.constantFrom(...ids), slash: fc.boolean(), n: fc.nat(9) }), { maxLength: 12 }), fc.constantFrom(...ids), (itemSpecs, keySpecs, target) => {
        const items: StoredItem[] = ids.map((i) => ({ PK: `PROJECTDELETION#${i}`, SK: 'META', projectId: i }));
        const mine: StoredItem[] = [];
        for (const { owner, shape } of itemSpecs) {
          const it: StoredItem = shape === 0 ? { PK: `PROJECT#${owner}`, SK: 'MEMBER#u' } : shape === 1 ? { PK: 'X', SK: 'Y', ProjectItemsPK: `PROJECTITEMS#${owner}` } : { PK: 'A', SK: `AREA#${owner}#1` };
          items.push(it);
          if (owner === target) mine.push(it);
        }
        const keys = keySpecs.map(({ owner, slash, n }) => (slash ? `projects/${owner}/f${String(n)}` : `projects/${owner}`));
        const r = findProjectResidue(target, items, keys);
        expect(r.items).toEqual(mine);
        expect(r.keys).toEqual(keys.filter((k) => k.startsWith(`projects/${target}/`)));
        const rest = findProjectResidue(target, items.filter((i) => !r.items.includes(i)), keys.filter((k) => !r.keys.includes(k)));
        expect(rest.items).toEqual([]);
        expect(rest.keys).toEqual([]);
      }),
    );
  });
});
