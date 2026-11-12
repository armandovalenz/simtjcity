// Feature: 2d-editor, Property 56: "Create" is enabled exactly when the dialog is complete
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createControlState, toCreateScenarioRequest } from './create-scenario';

const arbName = fc.oneof(
  fc.constant(''),
  fc.constantFrom(' ', '   ', '\t', '\n '),
  fc.string({ maxLength: 20 }),
  fc
    .tuple(fc.constantFrom('', ' ', '  '), fc.stringMatching(/^[A-Za-z0-9]{1,12}$/))
    .map(([pad, n]) => `${pad}${n}${pad}`),
);
const arbRevisions = fc.uniqueArray(fc.stringMatching(/^demand-[a-z0-9]{1,8}$/), { maxLength: 6 });

describe('Feature: 2d-editor', () => {
  it('Property 56: "Create" is enabled exactly when the dialog is complete (Validates: Requirements 25.10, 25.11, 25.19)', () => {
    fc.assert(
      fc.property(
        arbName,
        arbRevisions,
        fc.option(fc.stringMatching(/^demand-[a-z0-9]{1,8}$/), { nil: null }),
        fc.boolean(),
        fc.boolean(),
        fc.nat({ max: 5 }),
        (name, revisions, unlisted, hasReadyZoneSet, inFlight, pick) => {
          // Selections: none, a listed revision, or one that is not listed.
          const selections = [
            null,
            unlisted,
            ...(revisions.length > 0 ? [revisions[pick % revisions.length] ?? null] : []),
          ];
          for (const selectedId of selections) {
            const state = createControlState({
              name,
              revisions: revisions.map((demandRevisionId) => ({ demandRevisionId })),
              selectedId,
              hasReadyZoneSet,
              inFlight,
            });
            const complete =
              name.trim() !== '' &&
              selectedId !== null &&
              revisions.includes(selectedId) &&
              !inFlight &&
              hasReadyZoneSet &&
              revisions.length > 0;
            expect(state.kind === 'enabled').toBe(complete);
            if (!hasReadyZoneSet || revisions.length === 0) {
              expect(state).toEqual({
                kind: 'disabled',
                reasonKey: 'editor.createScenario.noDemand',
              });
            }
          }
        },
      ),
    );
  });

  it('builds exactly name (trimmed), areaId and demandRevisionId (25.12)', () => {
    expect(toCreateScenarioRequest('  Centro  ', 'area-a', 'demand-b')).toEqual({
      name: 'Centro',
      areaId: 'area-a',
      demandRevisionId: 'demand-b',
    });
  });
});
