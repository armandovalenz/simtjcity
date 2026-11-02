// Property 11 (design "Correctness Properties"; RF-01, RF-03, RF-14, RF-19,
// RF-20; Requirements 4.6, 8.3, 14.5, 24.17, 24.21, 24.56): duplicate keys are
// rejected at the second occurrence.
//
// For any valid document that carries a uniqueness-constrained list, and any
// index pair i < j in that list, copying entry i's key into entry j makes
// `parseContract` fail, and the single reason reported is a DUPLICATE field
// error at entry j's path. "Accept nothing else as the reason" is checked
// strictly: the failed parse carries exactly one field error, at the second
// occurrence's JSON Pointer, with code DUPLICATE and top-level code
// VALIDATION_ERROR. The list is edited so the only new defect is the duplicate:
// every key component is copied from i to j, and no other field of j changes, so
// no sibling rule (a conflicting Operation_Target_Key, say) can fire first.
//
// The lists the design names, each exercised against a registered Contract
// through `parseContract`:
//   - `opId` across a `PatchSet`'s operations                (RF-01, 4.6)
//   - `opId` across one `PlanningProposal` candidate's ops   (RF-14/RF-01, 14.5)
//   - `candidateId` across a `PlanningProposal`              (RF-14, 14.5)
//   - `stopIds` of an `UPSERT_TRANSIT_ROUTE` operation        (RF-03, 8.3)
//   - OD_Key across an `OdMatrix`, standalone and nested      (RF-19, 24.17, 24.56)
//   - `trafficInputs[].edgeId` across a demand draft          (RF-20, 24.21)
//
// Every base document comes from the package arbitraries, so each run starts
// from a value the Contract accepts; the duplication is the only mutation. The
// final part asserts the paired invariant: every `OdMatrix` the arbitrary emits
// and the Contract accepts has pairwise-distinct OD_Keys.
//
// Validates: Requirements 4.6, 8.3, 14.5, 24.17, 24.21, 24.56

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseContract, type ContractName } from './validate.js';
import {
  createDemandBuildRequestArbitrary,
  demandRequestArbitrary,
  odMatrixArbitrary,
  patchSetArbitrary,
  planningProposalArbitrary,
} from './testing/arbitraries.js';

/** A record shape that lets the test read and rewrite arbitrary-built documents. */
type Doc = Record<string, unknown>;

/** The OD_Key components copied together, so duplicating a key adds no other defect. */
const OD_KEY_FIELDS = ['originZoneId', 'destinationZoneId', 'vehicleClass'] as const;

/**
 * An ordered index pair `[i, j]` with `i < j` inside a list of `length` items
 * (`length >= 2`). Drawing two indices and sorting them yields every unordered
 * pair, and `filter` drops the `i === j` draws.
 */
function indexPair(length: number): fc.Arbitrary<readonly [number, number]> {
  return fc
    .tuple(fc.integer({ min: 0, max: length - 1 }), fc.integer({ min: 0, max: length - 1 }))
    .filter(([a, b]) => a !== b)
    .map(([a, b]) => (a < b ? ([a, b] as const) : ([b, a] as const)));
}

/** Returns a shallow clone of `list` whose entry `j` carries entry `i`'s value at every `key`. */
function duplicateEntryKey(
  list: readonly unknown[],
  i: number,
  j: number,
  keys: readonly string[],
): unknown[] {
  const source = list[i] as Doc;
  const target = list[j] as Doc;
  const patched: Doc = { ...target };
  for (const key of keys) patched[key] = source[key];
  return list.map((entry, index) => (index === j ? patched : entry));
}

/**
 * Asserts that `document` is rejected by Contract `name` with exactly one field
 * error, a DUPLICATE at `expectedPointer`, under top-level code
 * VALIDATION_ERROR.
 */
function expectSingleDuplicate(
  name: ContractName,
  document: unknown,
  expectedPointer: string,
): void {
  const result = parseContract(name, document);
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.issues.code).toBe('VALIDATION_ERROR');
  expect(result.issues.fieldErrors).toHaveLength(1);
  const [fieldError] = result.issues.fieldErrors;
  expect(fieldError?.path).toBe(expectedPointer);
  expect(fieldError?.code).toBe('DUPLICATE');
}

/** A structural view of the planning proposal the arbitrary emits. */
interface ProposalView extends Doc {
  readonly candidates: readonly { candidateId: string; operations: readonly Doc[] }[];
}
const typedProposalArbitrary = planningProposalArbitrary as unknown as fc.Arbitrary<ProposalView>;

describe('Feature: data-contracts', () => {
  it('Property 11: Duplicate keys are rejected at the second occurrence (TypeScript) (Validates: Requirements 4.6, 8.3, 14.5, 24.17, 24.21, 24.56)', () => {
    // --- opId across a PatchSet's operations (RF-01, 4.6) ------------------
    fc.assert(
      fc.property(
        patchSetArbitrary
          .filter((ps) => ps.operations.length >= 2)
          .chain((ps) =>
            indexPair(ps.operations.length).map(([i, j]) => {
              const operations = duplicateEntryKey(ps.operations, i, j, ['opId']);
              return { document: { ...ps, operations }, j };
            }),
          ),
        ({ document, j }) => {
          expectSingleDuplicate('PatchSet', document, `/operations/${String(j)}/opId`);
        },
      ),
    );

    // --- stopIds of an UPSERT_TRANSIT_ROUTE operation (RF-03, 8.3) ---------
    // The arbitrary always gives an upsert route at least two stops, so a patch
    // set carrying such an operation has a list to duplicate within.
    fc.assert(
      fc.property(
        patchSetArbitrary
          .map((ps) => ({
            ps,
            opIndex: ps.operations.findIndex((op) => (op as Doc)['type'] === 'UPSERT_TRANSIT_ROUTE'),
          }))
          .filter(({ opIndex }) => opIndex >= 0)
          .chain(({ ps, opIndex }) => {
            const op = ps.operations[opIndex] as Doc;
            const stopIds = op['stopIds'] as readonly string[];
            return indexPair(stopIds.length).map(([i, j]) => {
              const nextStops = [...stopIds];
              nextStops[j] = stopIds[i] as string;
              const operations = ps.operations.map((entry, index) =>
                index === opIndex ? { ...op, stopIds: nextStops } : entry,
              );
              return { document: { ...ps, operations }, opIndex, j };
            });
          }),
        ({ document, opIndex, j }) => {
          expectSingleDuplicate(
            'PatchSet',
            document,
            `/operations/${String(opIndex)}/stopIds/${String(j)}`,
          );
        },
      ),
    );

    // --- opId across one PlanningProposal candidate's operations (RF-14) ---
    fc.assert(
      fc.property(
        typedProposalArbitrary
          .map((proposal) => ({
            proposal,
            c: proposal.candidates.findIndex((cand) => cand.operations.length >= 2),
          }))
          .filter(({ c }) => c >= 0)
          .chain(({ proposal, c }) => {
            const candidate = proposal.candidates[c];
            if (candidate === undefined) throw new Error('candidate index out of range');
            const ops = candidate.operations;
            return indexPair(ops.length).map(([i, j]) => {
              const operations = duplicateEntryKey(ops, i, j, ['opId']);
              const candidates = proposal.candidates.map((entry, index) =>
                index === c ? { ...entry, operations } : entry,
              );
              return { document: { ...proposal, candidates }, c, j };
            });
          }),
        ({ document, c, j }) => {
          expectSingleDuplicate(
            'PlanningProposal',
            document,
            `/candidates/${String(c)}/operations/${String(j)}/opId`,
          );
        },
      ),
    );

    // --- candidateId across a PlanningProposal (RF-14, 14.5) ---------------
    fc.assert(
      fc.property(
        typedProposalArbitrary
          .filter((proposal) => proposal.candidates.length >= 2)
          .chain((proposal) =>
            indexPair(proposal.candidates.length).map(([i, j]) => {
              const candidates = duplicateEntryKey(proposal.candidates, i, j, ['candidateId']);
              return { document: { ...proposal, candidates }, j };
            }),
          ),
        ({ document, j }) => {
          expectSingleDuplicate(
            'PlanningProposal',
            document,
            `/candidates/${String(j)}/candidateId`,
          );
        },
      ),
    );

    // --- OD_Key across a standalone OdMatrix (RF-19, 24.56) ----------------
    fc.assert(
      fc.property(
        odMatrixArbitrary
          .filter((cells) => cells.length >= 2)
          .chain((cells) =>
            indexPair(cells.length).map(([i, j]) => ({
              document: duplicateEntryKey(cells, i, j, OD_KEY_FIELDS),
              j,
            })),
          ),
        ({ document, j }) => {
          expectSingleDuplicate('OdMatrix', document, `/${String(j)}`);
        },
      ),
    );

    // --- OD_Key across a nested odMatrix, two Contracts (RF-19, 24.17) -----
    const nestedOdCases: readonly {
      name: ContractName;
      arbitrary: fc.Arbitrary<Doc>;
    }[] = [
      { name: 'CreateDemandBuildRequest', arbitrary: createDemandBuildRequestArbitrary },
      { name: 'DemandRequest', arbitrary: demandRequestArbitrary },
    ];
    for (const { name, arbitrary } of nestedOdCases) {
      fc.assert(
        fc.property(
          arbitrary
            .filter((draft) => (draft['odMatrix'] as readonly unknown[]).length >= 2)
            .chain((draft) => {
              const cells = draft['odMatrix'] as readonly unknown[];
              return indexPair(cells.length).map(([i, j]) => ({
                document: { ...draft, odMatrix: duplicateEntryKey(cells, i, j, OD_KEY_FIELDS) },
                j,
              }));
            }),
          ({ document, j }) => {
            expectSingleDuplicate(name, document, `/odMatrix/${String(j)}`);
          },
        ),
      );
    }

    // --- trafficInputs[].edgeId across a demand draft (RF-20, 24.21) -------
    for (const { name, arbitrary } of nestedOdCases) {
      fc.assert(
        fc.property(
          arbitrary
            .filter((draft) => (draft['trafficInputs'] as readonly unknown[]).length >= 2)
            .chain((draft) => {
              const inputs = draft['trafficInputs'] as readonly unknown[];
              return indexPair(inputs.length).map(([i, j]) => ({
                document: { ...draft, trafficInputs: duplicateEntryKey(inputs, i, j, ['edgeId']) },
                j,
              }));
            }),
          ({ document, j }) => {
            expectSingleDuplicate(name, document, `/trafficInputs/${String(j)}`);
          },
        ),
      );
    }

    // --- Invariant: every accepted OdMatrix has pairwise-distinct OD_Keys --
    fc.assert(
      fc.property(odMatrixArbitrary, (cells) => {
        const result = parseContract('OdMatrix', cells);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const keys = (result.value as readonly Doc[]).map((cell) =>
          OD_KEY_FIELDS.map((field) => String(cell[field])).join('\u0000'),
        );
        expect(new Set(keys).size).toBe(keys.length);
      }),
    );
  });
});
