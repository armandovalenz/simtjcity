import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { TrafficInput } from '@simtj/contracts';
import type { PlaceVM } from '../model/types';
import { ENTRANCE_CHOICES, choiceOf, countChoices, setChoice, surroundingInputs } from './choice';
const place = (directions: (TrafficInput['direction'] | null)[]): PlaceVM => ({
  zoneId: 'west',
  name: 'Acceso oeste',
  kind: 'SURROUNDING',
  gateways: directions.map((direction, i) => ({
    edgeId: `e${String(i)}`,
    zoneId: 'west',
    roadName: 'Calle',
    direction,
  })),
});
describe('entrance choice (R5.2, R5.5)', () => {
  it('maps the three words to SOURCE, SINK and BOTH, and "none" removes the mark', () => {
    expect(setChoice([], 'e1', 'west', 'enter')).toEqual([
      { edgeId: 'e1', zoneId: 'west', direction: 'SOURCE' },
    ]);
    expect(setChoice([], 'e1', 'west', 'leave')[0]?.direction).toBe('SINK');
    expect(setChoice([], 'e1', 'west', 'both')[0]?.direction).toBe('BOTH');
    const marked = setChoice([], 'e1', 'west', 'enter');
    expect(setChoice(marked, 'e1', 'west', 'none')).toEqual([]);
  });
  it('keeps one Traffic_Input per road (RF-20) when the choice changes', () => {
    const a = setChoice([], 'e1', 'west', 'enter');
    const b = setChoice(a, 'e1', 'west', 'both');
    expect(b).toHaveLength(1);
    expect(b[0]?.direction).toBe('BOTH');
  });
  it('choiceOf is the inverse of the mapping', () => {
    for (const c of ENTRANCE_CHOICES) {
      const input = setChoice([], 'e', 'z', c)[0];
      expect(choiceOf(input?.direction ?? null)).toBe(c);
    }
  });
  it('counts "Both" as an entrance and an exit', () => {
    expect(countChoices(place(['SOURCE', 'SINK', 'BOTH', null]))).toEqual({ enters: 2, leaves: 2 });
  });
  it('derives progress inputs: a direction is used only when a positive cell uses it', () => {
    const out = surroundingInputs(
      [place(['SOURCE'])],
      [
        {
          originZoneId: 'west',
          destinationZoneId: 'x',
          vehicleClass: 'passenger',
          vehiclesPerHour: 10,
        },
      ],
    );
    expect(out).toEqual([
      {
        zoneId: 'west',
        name: 'Acceso oeste',
        usesAsOrigin: true,
        usesAsDestination: false,
        entranceCount: 1,
        exitCount: 0,
      },
    ]);
  });
  it('setChoice never leaves two inputs for one road (any sequence)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(fc.constantFrom('e1', 'e2', 'e3'), fc.constantFrom(...ENTRANCE_CHOICES)),
          { maxLength: 25 },
        ),
        (steps) => {
          const end = steps.reduce<TrafficInput[]>(
            (acc, [edge, c]) => setChoice(acc, edge, 'z', c),
            [],
          );
          expect(new Set(end.map((i) => i.edgeId)).size).toBe(end.length);
        },
      ),
    );
  });
});
