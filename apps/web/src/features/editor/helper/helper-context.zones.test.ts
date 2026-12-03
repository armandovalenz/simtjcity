// AI Helper zone context (DC-58): selected zone, selected trip line and the Active_Zone_Set.
import {
  HelperChatContextSchema,
  HelperDesireLineSchema,
  ID_SCHEMAS,
  MAX_HELPER_ID_LIST,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { desireLineId } from '../demand/logic/desire-lines';
import type { Selection } from '../session/editor-state';
import { initialZones } from '../session/editor-state';
import { areaContext, zonePointer, ZONE_SET_ID } from '../testing/fixtures';
import {
  activeZoneSetOf,
  boundedDesireLines,
  deriveHelperContext,
  type HelperZoneInput,
} from './helper-context';

/** Both zone reads answered, one `READY` pointer, nothing chosen or highlighted. */
function zones(over: Partial<HelperZoneInput> = {}): HelperZoneInput {
  return {
    ...initialZones(),
    reads: { list: true, demand: true },
    pointers: [zonePointer()],
    ...over,
  };
}
function derive(
  selection: Selection | null,
  zoneInput: HelperZoneInput | undefined,
  activeRouteId: string | null = null,
) {
  return deriveHelperContext({
    state: {
      area: areaContext(),
      version: null,
      selection,
      ...(zoneInput === undefined ? {} : { zones: zoneInput }),
    },
    tool: 'pointer',
    activeRouteId,
  });
}

describe('Feature: 2d-editor AI Helper zone context (DC-58)', () => {
  it('publishes a highlighted zone with the active zone set', () => {
    const out = derive(null, zones({ selectedZoneId: 'zone-a' }));
    expect(out.zoneSetRevisionId).toBe(ZONE_SET_ID);
    expect(out.context.selectedZoneIds).toEqual(['zone-a']);
    expect(out.context.selectedDesireLines).toBeUndefined();
    expect(HelperChatContextSchema.safeParse(out.context).success).toBe(true);
  });
  it('publishes a zone selection', () => {
    const out = derive({ kind: 'zone', id: 'zone-b' }, zones());
    expect(out.context.selectedZoneIds).toEqual(['zone-b']);
  });
  it('decodes a selected trip line into its origin and destination zones', () => {
    const out = derive({ kind: 'desireLine', id: desireLineId('zone-a', 'zone-b') }, zones());
    expect(out.zoneSetRevisionId).toBe(ZONE_SET_ID);
    expect(out.context.selectedDesireLines).toEqual([
      { originZoneId: 'zone-a', destinationZoneId: 'zone-b' },
    ]);
    // A trip line is the session selection: no road segment or intersection rides along.
    expect(out.context.selectedEdgeIds).toEqual([]);
    expect(out.context.selectedJunctionIds).toEqual([]);
    expect(out.context.selectedZoneIds).toBeUndefined();
    expect(HelperChatContextSchema.safeParse(out.context).success).toBe(true);
  });
  it('skips a trip line that does not decode, or joins a zone to itself', () => {
    for (const id of ['%E0%A4%A', 'no-separator', desireLineId('zone-a', 'zone-a')]) {
      const out = derive({ kind: 'desireLine', id }, zones());
      expect(out.context.selectedDesireLines).toBeUndefined();
      // The zone set is still published: it is active, whatever is selected.
      expect(out.zoneSetRevisionId).toBe(ZONE_SET_ID);
    }
    expect(
      boundedDesireLines(['%E0%A4%A', desireLineId('a', 'a'), desireLineId('a b', 'c')]),
    ).toEqual([]);
  });
  it('publishes no zone, trip line or zone set when no zone set is active', () => {
    const none = zones({ pointers: [], selectedZoneId: 'zone-a' });
    for (const zoneInput of [none, undefined]) {
      const zone = derive({ kind: 'zone', id: 'zone-a' }, zoneInput);
      const line = derive({ kind: 'desireLine', id: desireLineId('zone-a', 'zone-b') }, zoneInput);
      for (const out of [zone, line]) {
        expect(out.zoneSetRevisionId).toBeUndefined();
        expect(out.context.selectedZoneIds).toBeUndefined();
        expect(out.context.selectedDesireLines).toBeUndefined();
      }
    }
    // Not decided until both zone reads answered, as the session decides it.
    expect(activeZoneSetOf(zones({ reads: { list: true, demand: false } }))).toBeNull();
  });
  it('keeps the route selection and adds the zone set when nothing else is selected', () => {
    const out = derive(null, zones(), 'osm-route-1');
    expect(out.context.selectedTransitRouteIds).toEqual(['osm-route-1']);
    expect(out.zoneSetRevisionId).toBe(ZONE_SET_ID);
    expect(out.context.selectedZoneIds).toBeUndefined();
    expect(out.context.selectedDesireLines).toBeUndefined();
  });
  it('takes the "Choose zone set" pick over the demand zone set and the newest pointer', () => {
    const pointers = [zonePointer('zones-newest', '2026-11-01T00:00:00Z'), zonePointer()];
    expect(activeZoneSetOf(zones({ pointers }))).toBe('zones-newest');
    expect(activeZoneSetOf(zones({ pointers, demandZoneSet: 'zones-demand' }))).toBe(
      'zones-demand',
    );
    expect(
      activeZoneSetOf(
        zones({ pointers, demandZoneSet: 'zones-demand', userChoice: 'zones-picked' }),
      ),
    ).toBe('zones-picked');
    // A malformed ID is never published; the contract would reject the whole request.
    expect(activeZoneSetOf(zones({ userChoice: 'not a zone set' }))).toBeNull();
  });

  const sumoId = fc.stringMatching(/^[!-.0-~]{1,40}$/);
  const zoneId = fc.oneof(fc.constantFrom('zone-a', 'zone-b', 'zone-c'), sumoId, fc.string());
  const lineId = fc.oneof(
    fc.tuple(zoneId, zoneId).map(([a, b]) => desireLineId(a, b)),
    fc.string(),
  );
  const zoneSetId = fc.oneof(
    fc.constant(null),
    fc.stringMatching(/^zones-[a-z0-9][a-z0-9-]{0,20}$/),
    fc.string(),
  );
  const selection: fc.Arbitrary<Selection | null> = fc.oneof(
    fc.constant(null),
    fc.record({
      kind: fc.constantFrom<Selection['kind']>('edge', 'junction', 'stop', 'zone'),
      id: fc.oneof(sumoId, fc.string()),
    }),
    lineId.map((id): Selection => ({ kind: 'desireLine', id })),
  );
  const zoneInput: fc.Arbitrary<HelperZoneInput | undefined> = fc.option(
    fc.record({
      reads: fc.record({ list: fc.boolean(), demand: fc.boolean() }),
      userChoice: zoneSetId,
      demandZoneSet: zoneSetId,
      pointers: fc.array(
        fc.stringMatching(/^zones-[a-z0-9]{1,12}$/).map((id) => zonePointer(id)),
        { maxLength: 3 },
      ),
      selectedZoneId: fc.oneof(fc.constant(null), zoneId),
    }),
    { nil: undefined },
  );

  // Property DC58-1 — Validates: DC-58 HelperChatContext bounds and HelperChatRequest zone refinement (2d-editor R32.14 follow-up; no design.md entry yet)
  it('Property DC58-1: published zone lists are within contract bounds and need their zone set', () => {
    fc.assert(
      fc.property(
        selection,
        zoneInput,
        fc.option(sumoId, { nil: null }),
        (sel, zoneState, route) => {
          const out = derive(sel, zoneState, route);
          const ids = out.context.selectedZoneIds ?? [];
          const lines = out.context.selectedDesireLines ?? [];
          expect(ids.length).toBeLessThanOrEqual(MAX_HELPER_ID_LIST);
          expect(lines.length).toBeLessThanOrEqual(MAX_HELPER_ID_LIST);
          for (const l of lines) expect(l.originZoneId).not.toBe(l.destinationZoneId);
          expect(HelperChatContextSchema.safeParse(out.context).success).toBe(true);
          if (ids.length > 0 || lines.length > 0) expect(out.zoneSetRevisionId).toBeDefined();
          if (out.zoneSetRevisionId !== undefined) {
            expect(ID_SCHEMAS.zones.safeParse(out.zoneSetRevisionId).success).toBe(true);
          }
          // #311: the route choice still feeds selectedTransitRouteIds, zone set or not.
          expect(out.context.selectedTransitRouteIds).toEqual(route === null ? [] : [route]);
        },
      ),
    );
  });
  // Property DC58-2 — Validates: DC-58 HelperDesireLine (origin and destination differ) and list bound
  it('Property DC58-2: boundedDesireLines is bounded, unique and never joins a zone to itself', () => {
    fc.assert(
      fc.property(fc.array(lineId, { maxLength: 200 }), (ids) => {
        const out = boundedDesireLines(ids);
        expect(out.length).toBeLessThanOrEqual(MAX_HELPER_ID_LIST);
        const keys = out.map((l) => `${l.originZoneId}|${l.destinationZoneId}`);
        expect(new Set(keys).size).toBe(keys.length);
        for (const l of out) {
          expect(l.originZoneId).not.toBe(l.destinationZoneId);
          expect(HelperDesireLineSchema.safeParse(l).success).toBe(true);
        }
      }),
    );
  });
});
