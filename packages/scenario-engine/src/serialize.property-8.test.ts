// Feature: 2d-editor, Property 8: Equal patch sets serialize to identical JSON
import { operationTargetKey, parseContract, type PatchSet } from '@simtj/contracts';
import { patchSetArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normalizePatchSet, serializePatchSet } from './serialize.js';
import { arbNetworkContext, arbPatchSetFor, withPermutation } from './testing/index.js';

const fromContracts: fc.Arbitrary<PatchSet> = patchSetArbitrary.map((raw) => {
  const parsed = parseContract('PatchSet', raw);
  if (!parsed.ok) throw new Error('contract arbitrary produced an invalid patch set');
  return parsed.value;
});

const arbPatchSet: fc.Arbitrary<PatchSet> = fc.oneof(
  arbNetworkContext().chain(arbPatchSetFor),
  fromContracts,
);

describe('Feature: 2d-editor', () => {
  it('Property 8: Equal patch sets serialize to identical JSON (Validates: Requirements 9.7)', () => {
    fc.assert(
      fc.property(arbPatchSet.chain(withPermutation), ({ original, permuted }) => {
        expect(serializePatchSet(permuted)).toBe(serializePatchSet(original));

        const normalized = normalizePatchSet(original);
        const keyed = normalized.operations.map((op) => [op.type, operationTargetKey(op)] as const);
        for (let i = 1; i < keyed.length; i += 1) {
          const [prevType, prevKey] = keyed[i - 1] ?? ['', ''];
          const [type, key] = keyed[i] ?? ['', ''];
          expect(prevType < type || (prevType === type && prevKey <= key)).toBe(true);
        }
        expect(normalizePatchSet(normalized)).toEqual(normalized);
      }),
    );
  });
});
