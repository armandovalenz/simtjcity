// DC-58 in the shell: selected zones, trip lines (Desire_Lines) and the active zone set through
// the bridge and the chat request.
import { MAX_HELPER_ID_LIST, SUMO_ID_PATTERN, parseContract } from '@simtj/contracts';
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HelperBridgeProvider,
  createHelperBridge,
  useHelperContext,
  type HelperContextValue,
} from './helper-bridge';
import { buildChatRequest } from './use-helper-chat';

afterEach(() => {
  cleanup();
});

const base = {
  projectId: 'prj-1',
  sessionId: 'session-helper-test-one',
  idempotencyKey: 'idem-helper-test-one',
  message: 'What is here?',
  locale: 'en-US' as const,
};
const ZONE_SET = 'zones-1';
const line = (o: string, d: string): { originZoneId: string; destinationZoneId: string } => ({
  originZoneId: o,
  destinationZoneId: d,
});
const build = (context: HelperContextValue): ReturnType<typeof buildChatRequest> =>
  buildChatRequest({ ...base, context });
const parses = (request: unknown): boolean => parseContract('HelperChatRequest', request).ok;

function Register({ value }: { value: HelperContextValue }): null {
  useHelperContext(value);
  return null;
}

describe('buildChatRequest, DC-58 zone context', () => {
  it('copies zones and trip lines into context and the zone set onto the request', () => {
    const request = build({
      zoneSetRevisionId: ZONE_SET,
      selectedZoneIds: ['z1', 'ext_north'],
      selectedDesireLines: [line('z1', 'z2')],
    });
    expect(request.zoneSetRevisionId).toBe(ZONE_SET);
    expect(request.context.selectedZoneIds).toEqual(['z1', 'ext_north']);
    expect(request.context.selectedDesireLines).toEqual([line('z1', 'z2')]);
    expect('zoneSetRevisionId' in request.context).toBe(false);
    expect(parses(request)).toBe(true);
  });

  it('omits an empty list rather than sending []', () => {
    const request = build({
      zoneSetRevisionId: ZONE_SET,
      selectedZoneIds: [],
      selectedDesireLines: [],
    });
    expect('selectedZoneIds' in request.context).toBe(false);
    expect('selectedDesireLines' in request.context).toBe(false);
    expect(parses(request)).toBe(true);
  });

  it('sends the zone set without a selection, as it does the network revision', () => {
    const request = build({ zoneSetRevisionId: ZONE_SET });
    expect(request.zoneSetRevisionId).toBe(ZONE_SET);
    expect(parses(request)).toBe(true);
  });

  it('drops both lists when there is no zone set, so the server never sees an invalid request', () => {
    const context = {
      selectedZoneIds: ['z1'],
      selectedDesireLines: [line('z1', 'z2')],
    };
    const request = build(context);
    expect('zoneSetRevisionId' in request).toBe(false);
    expect('selectedZoneIds' in request.context).toBe(false);
    expect('selectedDesireLines' in request.context).toBe(false);
    expect(parses(request)).toBe(true);
    // The same lists without the guard are what the contract rejects.
    const raw = { ...request, context: { ...request.context, ...context } };
    const result = parseContract('HelperChatRequest', raw);
    expect(result.ok).toBe(false);
  });

  it('drops a trip line whose two zone IDs are equal and keeps the others', () => {
    const request = build({
      zoneSetRevisionId: ZONE_SET,
      selectedDesireLines: [line('z1', 'z1'), line('z1', 'z2'), line('z3', 'z3')],
    });
    expect(request.context.selectedDesireLines).toEqual([line('z1', 'z2')]);
    expect(parses(request)).toBe(true);
  });

  it('omits the trip lines when every one has equal IDs', () => {
    const request = build({ zoneSetRevisionId: ZONE_SET, selectedDesireLines: [line('z', 'z')] });
    expect('selectedDesireLines' in request.context).toBe(false);
  });

  it('caps each list at MAX_HELPER_ID_LIST, counting trip lines after equal pairs are dropped', () => {
    const over = MAX_HELPER_ID_LIST + 7;
    const zones = Array.from({ length: over }, (_, i) => `z${String(i)}`);
    const lines = [
      line('same', 'same'),
      ...Array.from({ length: over }, (_, i) => line(`o${String(i)}`, `d${String(i)}`)),
    ];
    const request = build({
      zoneSetRevisionId: ZONE_SET,
      selectedZoneIds: zones,
      selectedDesireLines: lines,
    });
    expect(request.context.selectedZoneIds).toEqual(zones.slice(0, MAX_HELPER_ID_LIST));
    expect(request.context.selectedDesireLines).toHaveLength(MAX_HELPER_ID_LIST);
    expect(request.context.selectedDesireLines?.[0]).toEqual(line('o0', 'd0'));
    expect(parses(request)).toBe(true);
  });

  it('sends only the two contract fields of a trip line', () => {
    const richer = { ...line('z1', 'z2'), desireLineId: 'z1%00z2' };
    const request = build({ zoneSetRevisionId: ZONE_SET, selectedDesireLines: [richer] });
    expect(request.context.selectedDesireLines).toEqual([line('z1', 'z2')]);
    expect(parses(request)).toBe(true);
  });

  it('an old-shape context gives exactly the request it gave before DC-58', () => {
    const context: HelperContextValue = {
      networkRevisionId: 'net-1',
      areaId: 'area-1',
      scenarioId: 'scn-1',
      scenarioVersionId: 'v000002',
      selectedEdgeIds: ['e1'],
      selectedJunctionIds: ['j1'],
      selectedSignalIds: ['tl1'],
      selectedTransitRouteIds: ['r1'],
      activeTool: 'SIGNAL',
    };
    // Hand-written from the pre-DC-58 builder: key order and contents are part of the check.
    const before = {
      projectId: 'prj-1',
      areaId: 'area-1',
      scenarioId: 'scn-1',
      scenarioVersionId: 'v000002',
      networkRevisionId: 'net-1',
      sessionId: base.sessionId,
      idempotencyKey: base.idempotencyKey,
      message: base.message,
      locale: 'en-US',
      context: {
        selectedEdgeIds: ['e1'],
        selectedJunctionIds: ['j1'],
        selectedSignalIds: ['tl1'],
        selectedTransitRouteIds: ['r1'],
        activeTool: 'SIGNAL',
      },
    };
    const request = build(context);
    expect(request).toStrictEqual(before);
    expect(JSON.stringify(request)).toBe(JSON.stringify(before));
    expect(JSON.stringify(build({}))).toBe(
      JSON.stringify({
        projectId: 'prj-1',
        sessionId: base.sessionId,
        idempotencyKey: base.idempotencyKey,
        message: base.message,
        locale: 'en-US',
        context: { selectedEdgeIds: [], selectedJunctionIds: [], selectedTransitRouteIds: [] },
      }),
    );
  });

  it('Property: any context with zone fields yields a contract-valid request (Validates: DC-58 request invariant)', () => {
    // SUMO IDs (printable ASCII except `/`); a small alphabet makes equal pairs common.
    const sumoId = fc.oneof(
      fc.constantFrom('z1', 'z2', 'z3', 'ext_north'),
      fc.stringMatching(SUMO_ID_PATTERN),
    );
    const ids = fc.array(sumoId, { maxLength: MAX_HELPER_ID_LIST + 20 });
    const lines = fc.array(fc.record({ originZoneId: sumoId, destinationZoneId: sumoId }), {
      maxLength: MAX_HELPER_ID_LIST + 20,
    });
    const absent = <T,>(arb: fc.Arbitrary<T>): fc.Arbitrary<T | undefined> =>
      fc.option(arb, { nil: undefined });
    fc.assert(
      fc.property(
        absent(fc.constantFrom('zones-1', 'zones-abc-2')),
        absent(fc.constant('net-1')),
        absent(ids),
        absent(lines),
        absent(ids),
        (zoneSetRevisionId, networkRevisionId, zones, desire, edges) => {
          const request = build({
            zoneSetRevisionId,
            networkRevisionId,
            selectedZoneIds: zones,
            selectedDesireLines: desire,
            selectedEdgeIds: edges,
          });
          const result = parseContract('HelperChatRequest', request);
          expect(result.ok).toBe(true);
          const sentZones = request.context.selectedZoneIds;
          const sentLines = request.context.selectedDesireLines;
          if (request.zoneSetRevisionId === undefined) {
            expect(sentZones).toBeUndefined();
            expect(sentLines).toBeUndefined();
          }
          expect(sentZones?.length ?? 1).toBeGreaterThan(0);
          expect(sentLines?.length ?? 1).toBeGreaterThan(0);
          for (const l of sentLines ?? []) expect(l.originZoneId).not.toBe(l.destinationZoneId);
        },
      ),
    );
  });
});

describe('bridge, DC-58 zone context', () => {
  it('merges the zone fields across registrations, a later defined field winning', () => {
    const bridge = createHelperBridge();
    bridge.register(Symbol('a'), { zoneSetRevisionId: 'zones-1', selectedZoneIds: ['z1'] });
    bridge.register(Symbol('b'), {
      zoneSetRevisionId: 'zones-2',
      selectedDesireLines: [line('z1', 'z2')],
    });
    expect(bridge.snapshot()).toEqual({
      zoneSetRevisionId: 'zones-2',
      selectedZoneIds: ['z1'],
      selectedDesireLines: [line('z1', 'z2')],
    });
  });

  it('compares the zone fields by content: same IDs do not re-register, new ones do', () => {
    const bridge = createHelperBridge();
    const spy = vi.spyOn(bridge, 'register');
    const view = (zones: string[], o: string): ReactElement => (
      <HelperBridgeProvider bridge={bridge}>
        <Register
          value={{
            zoneSetRevisionId: ZONE_SET,
            selectedZoneIds: zones,
            selectedDesireLines: [line(o, 'z9')],
          }}
        />
      </HelperBridgeProvider>
    );
    const { rerender } = render(view(['z1'], 'z1'));
    rerender(view(['z1'], 'z1'));
    rerender(view(['z1'], 'z1'));
    expect(spy).toHaveBeenCalledTimes(1);
    rerender(view(['z1', 'z2'], 'z1'));
    expect(spy).toHaveBeenCalledTimes(2);
    rerender(view(['z1', 'z2'], 'z3'));
    expect(spy).toHaveBeenCalledTimes(3);
    expect(bridge.snapshot().selectedDesireLines).toEqual([line('z3', 'z9')]);
  });
});
