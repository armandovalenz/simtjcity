// The reason a Helper draft was refused: structured numbers from the network, fixed
// localized sentences per issue code, at most three listed, a generic fallback.
import { CURRENT_SCHEMA_VERSION, type NetworkIdIndex, type PatchSet } from '@simtj/contracts';
import type { RoadsFeatureCollection } from '@simtj/geospatial';
import { describe, expect, it } from 'vitest';
import {
  HELPER_REFUSAL_REASON_MESSAGES,
  MAX_NAMED_REASONS,
  proposalFailureMessage,
  type RefusalReason,
} from './helper-proposal-messages.js';
import { reasonsFromIssues, safeIssueCode } from './helper-refusal-reasons.js';
import type { PatchSetIssue } from './patch-set-validation.js';

const NET = 'net-test-0001';
const point = (x: number): [number, number] => [-117 + x * 0.001, 32.5];
const roads: RoadsFeatureCollection = {
  type: 'FeatureCollection',
  schemaVersion: '1.0.0',
  networkRevisionId: NET,
  transitRoutes: [],
  features: [
    {
      type: 'Feature',
      id: 'e0',
      geometry: { type: 'LineString', coordinates: [point(0), point(1)] },
      properties: {
        kind: 'edge',
        fromJunctionId: '682887788',
        toJunctionId: 'j1',
        laneCount: 1,
        allowsVehicles: true,
        allowsBus: true,
        inStudyArea: true,
        speedMps: 8.33,
      },
    },
    {
      type: 'Feature',
      id: '682887788',
      geometry: { type: 'Point', coordinates: point(0) },
      properties: {
        kind: 'junction',
        signalized: true,
        signalPhases: [
          { phaseId: 'phase-0', durationSeconds: 35 },
          { phaseId: 'phase-1', durationSeconds: 6 },
          { phaseId: 'phase-2', durationSeconds: 35 },
          { phaseId: 'phase-3', durationSeconds: 6 },
        ],
      },
    },
    {
      type: 'Feature',
      id: 'j1',
      geometry: { type: 'Point', coordinates: point(1) },
      properties: { kind: 'junction', signalized: false },
    },
  ],
};
const index: NetworkIdIndex = {
  schemaVersion: CURRENT_SCHEMA_VERSION.NetworkIdIndex,
  networkRevisionId: NET,
  edgeIds: ['e0'],
  junctionIds: ['682887788', 'j1'],
  signalizedJunctionIds: [
    { junctionId: '682887788', phaseIds: ['phase-0', 'phase-1', 'phase-2', 'phase-3'] },
  ],
  transitStopIds: [],
  transitRouteIds: [],
};
const setPhase = (opId: string, phaseId: string, durationSeconds: number) =>
  ({
    opId,
    type: 'SET_SIGNAL_PHASE',
    junctionId: '682887788',
    phaseId,
    durationSeconds,
  }) as const;
const patchSet: PatchSet = {
  schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
  baseNetworkRevisionId: NET,
  operations: [setPhase('op-1', 'phase-0', 300), setPhase('op-2', 'phase-2', 300)],
};
const issue = (code: string, affectedIds: string[] = []): PatchSetIssue => ({
  code,
  severity: 'ERROR',
  message: 'free text that must never reach the user: 9999 seconds',
  affectedIds,
});

describe('reasonsFromIssues', () => {
  it('computes the resulting and original cycle from the network, not from the message', () => {
    const reasons = reasonsFromIssues(
      [issue('SIGNAL_CYCLE_OUT_OF_RANGE', ['682887788'])],
      patchSet,
      index,
      roads,
    );
    expect(reasons).toEqual([
      {
        code: 'SIGNAL_CYCLE_OUT_OF_RANGE',
        ids: ['682887788'],
        resultingCycleSeconds: 612,
        originalCycleSeconds: 82,
      },
    ]);
  });

  it('keeps the code and drops the numbers when the network cannot be built', () => {
    const broken = { ...roads, networkRevisionId: 'net-other' } as RoadsFeatureCollection;
    expect(
      reasonsFromIssues(
        [issue('SIGNAL_CYCLE_OUT_OF_RANGE', ['682887788'])],
        patchSet,
        index,
        broken,
      ),
    ).toEqual([{ code: 'SIGNAL_CYCLE_OUT_OF_RANGE', ids: ['682887788'] }]);
  });

  it('replaces a code that is not an identifier with UNRECOGNIZED', () => {
    expect(safeIssueCode('has space <b>')).toBe('UNRECOGNIZED');
    expect(safeIssueCode('SIGNAL_CYCLE_OUT_OF_RANGE')).toBe('SIGNAL_CYCLE_OUT_OF_RANGE');
  });
});

describe.each(['en-US', 'es-MX'] as const)('refusal wording (%s)', (locale) => {
  const base = proposalFailureMessage(locale, 'PROPOSAL_INVALID');
  const say = (...reasons: RefusalReason[]) =>
    proposalFailureMessage(locale, 'PROPOSAL_INVALID', [], reasons);

  it('states the resulting cycle, the original cycle and the 30 to 300 range', () => {
    const text = say({
      code: 'SIGNAL_CYCLE_OUT_OF_RANGE',
      ids: ['682887788'],
      resultingCycleSeconds: 3060,
      originalCycleSeconds: 82,
    });
    expect(text.startsWith(base)).toBe(true);
    for (const part of ['682887788', '3060', '82', '30', '300']) expect(text).toContain(part);
  });

  it('omits the original cycle when it is unknown, and falls back to a range-only sentence', () => {
    const noOriginal = say({
      code: 'SIGNAL_CYCLE_OUT_OF_RANGE',
      ids: ['682887788'],
      resultingCycleSeconds: 3060,
    });
    expect(noOriginal).toContain('3060');
    const generic = say({ code: 'SIGNAL_CYCLE_OUT_OF_RANGE', ids: ['682887788'] });
    expect(generic).toContain('30');
    expect(generic).toContain('300');
    expect(generic).not.toContain('NaN');
  });

  it.each([
    ['UNKNOWN_REFERENCE', undefined],
    ['UNKNOWN_REFERENCE', 'PHASE'],
    ['NETWORK_REVISION_MISMATCH', undefined],
    ['INVALID_OPERATION_TARGET', undefined],
    ['CONFLICTING_OPERATIONS', undefined],
    ['VALIDATION_ERROR', undefined],
    ['TOPOLOGY_DEAD_END', undefined],
    ['TRANSIT_ROUTE_UNROUTABLE', undefined],
    ['SOMETHING_NEW', undefined],
  ] as const)(
    '%s %s has its own sentence, names the items, and never says edge or junction',
    (code, detail) => {
      const text = say({ code, ...(detail === undefined ? {} : { detail }), ids: ['edge-77'] });
      expect(text.length).toBeGreaterThan(base.length + 10);
      expect(text.replace(/edge-77/g, '')).not.toMatch(/\bedges?\b|\bjunctions?\b/i);
      expect(text).not.toContain('free text');
    },
  );

  it('gives different wording to a phase and to another unknown reference', () => {
    expect(say({ code: 'UNKNOWN_REFERENCE', detail: 'PHASE', ids: ['phase-9'] })).not.toBe(
      say({ code: 'UNKNOWN_REFERENCE', ids: ['phase-9'] }),
    );
  });

  it('lists at most three reasons and counts the rest', () => {
    const text = say(
      { code: 'UNKNOWN_REFERENCE', ids: ['a1'] },
      { code: 'CONFLICTING_OPERATIONS', ids: ['a2'] },
      { code: 'TOPOLOGY_DEAD_END', ids: ['a3'] },
      { code: 'TRANSIT_ROUTE_UNROUTABLE', ids: ['a4'] },
      { code: 'VALIDATION_ERROR', ids: [] },
    );
    expect(text).toContain('a3');
    expect(text).not.toContain('a4');
    expect(text).toContain('2');
    expect(MAX_NAMED_REASONS).toBe(3);
  });

  it('merges ids of one code and ignores ids that are not identifier-shaped', () => {
    const text = say(
      { code: 'UNKNOWN_REFERENCE', ids: ['edge-1'] },
      { code: 'UNKNOWN_REFERENCE', ids: ['edge-2', 'bad id <script>'] },
    );
    expect(text).toContain('edge-1, edge-2');
    expect(text).not.toContain('script');
  });

  it('keeps the older id-list message when no reason is known', () => {
    expect(proposalFailureMessage(locale, 'PROPOSAL_INVALID', ['x1'])).toContain('x1');
  });
});

describe('reason templates', () => {
  it('hold the same keys and placeholders in en-US and es-MX, without edge or junction', () => {
    const en = HELPER_REFUSAL_REASON_MESSAGES['en-US'];
    const es = HELPER_REFUSAL_REASON_MESSAGES['es-MX'];
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(es[key].match(/\{[a-z]+\}/g)?.sort() ?? []).toEqual(
        en[key].match(/\{[a-z]+\}/g)?.sort() ?? [],
      );
      expect(`${en[key]} ${es[key]}`).not.toMatch(/\bedges?\b|\bjunctions?\b/i);
    }
  });
});
