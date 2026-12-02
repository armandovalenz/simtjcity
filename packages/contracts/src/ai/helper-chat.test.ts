// DC-49: the AI Helper chat and memory contracts. Example tests per rule (happy path,
// invalid input with the documented field code, a fixture boundary), and six properties.
// The Helper has no numbered spec yet, so its properties are numbered H1 to H6:
//
//   Property H1: every generated Helper document parses and survives a JSON round trip.
//   Property H2: a request that selects an edge or a junction parses with a network
//     revision and is rejected at /networkRevisionId without one; a transit-route-only
//     selection never needs one.
//   Property H3: a clear request parses exactly when `recordIds` follows `scope`.
//   Property H4: a UI action whose `type` is not a known type is rejected at
//     /uiActions/{k}/type, whatever else it carries.
//   Property H5: memory is never evidence: a citation from any source outside
//     HELPER_CITATION_SOURCES is rejected, and a memory record or reply with an extra
//     key (a metric, an email) is rejected as an undeclared property.
//   Property H6: a message parses exactly when it has 1 to MAX_HELPER_MESSAGE_LENGTH
//     characters, and every bounded list rejects one item over its bound.
//   Property H7 (DC-58): a request that selects a zone or a Desire_Line parses with a zone
//     set and is rejected at /zoneSetRevisionId without one; dropping the DC-58 fields
//     leaves a request that still parses.
//
// Validates: DC-49 (AI Helper chat and memory contracts)
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CONTRACTS,
  HELPER_CITATION_SOURCES,
  HELPER_CITATION_TYPES,
  HELPER_PLAYBACK_LAYERS,
  HELPER_PLAYBACK_MODES,
  HELPER_PLAYBACK_VIEWS,
  HELPER_UI_ACTION_TYPES,
  MAX_HELPER_CITATIONS,
  MAX_HELPER_ID_LIST,
  MAX_HELPER_MEMORY_PAGE,
  MAX_HELPER_MESSAGE_LENGTH,
  MAX_HELPER_UI_ACTIONS,
  parseContract,
  type ContractName,
} from '../index.js';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import {
  helperChatContextArbitrary,
  helperChatRequestArbitrary,
  helperChatResponseArbitrary,
  helperMemoryClearRequestArbitrary,
  helperMemoryClearResponseArbitrary,
  helperMemoryListRequestArbitrary,
  helperMemoryListResponseArbitrary,
  helperMemoryRecordArbitrary,
} from '../testing/index.js';

const HELPER_CONTRACTS = [
  'HelperChatContext',
  'HelperChatRequest',
  'HelperChatResponse',
  'HelperMemoryRecord',
  'HelperMemoryListRequest',
  'HelperMemoryListResponse',
  'HelperMemoryClearRequest',
  'HelperMemoryClearResponse',
] as const satisfies readonly ContractName[];

const ARBITRARIES: Record<(typeof HELPER_CONTRACTS)[number], fc.Arbitrary<unknown>> = {
  HelperChatContext: helperChatContextArbitrary,
  HelperChatRequest: helperChatRequestArbitrary,
  HelperChatResponse: helperChatResponseArbitrary,
  HelperMemoryRecord: helperMemoryRecordArbitrary,
  HelperMemoryListRequest: helperMemoryListRequestArbitrary,
  HelperMemoryListResponse: helperMemoryListResponseArbitrary,
  HelperMemoryClearRequest: helperMemoryClearRequestArbitrary,
  HelperMemoryClearResponse: helperMemoryClearResponseArbitrary,
};

function fieldPairs(name: ContractName, doc: unknown): [string, string][] {
  const result = parseContract(name, doc);
  if (result.ok) return [];
  return result.issues.fieldErrors.map((fe): [string, string] => [fe.path, fe.code]);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** A copy of `value` without `key`. */
function omit(value: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(clone(value)).filter(([name]) => name !== key));
}

const SESSION_ID = 'session-0123456789abcdef';
const IDEMPOTENCY_KEY = 'idem-0123456789abcdef';
const CORRELATION_ID = '11111111-2222-3333-4444-555555555555';
const EMPTY_CONTEXT = {
  selectedEdgeIds: [],
  selectedJunctionIds: [],
  selectedTransitRouteIds: [],
};
const REQUEST = {
  projectId: 'prj-demo',
  sessionId: SESSION_ID,
  idempotencyKey: IDEMPOTENCY_KEY,
  message: 'What is a junction?',
  locale: 'en-US',
  context: EMPTY_CONTEXT,
};
const RESPONSE = {
  sessionId: SESSION_ID,
  reply: 'A junction is where edges meet.',
  citations: [
    {
      type: 'junction',
      junctionId: 'j-12',
      networkRevisionId: 'net-osm001',
      source: 'NETWORK_REVISION',
    },
  ],
  uiActions: [{ type: 'highlightTransitRoutes', routeIds: ['bus-01'] }],
  disclosure: 'AI',
  correlationId: CORRELATION_ID,
};

describe('registration (DC-49)', () => {
  it.each(HELPER_CONTRACTS)('%s is a registered unversioned contract', (name) => {
    expect(CONTRACTS[name].currentVersion).toBeNull();
    expect(['request', 'view', 'embedded']).toContain(CONTRACTS[name].kind);
  });

  it('classifies requests, views and embedded shapes', () => {
    expect(CONTRACTS.HelperChatRequest.kind).toBe('request');
    expect(CONTRACTS.HelperChatResponse.kind).toBe('view');
    expect(CONTRACTS.HelperMemoryListRequest.kind).toBe('request');
    expect(CONTRACTS.HelperMemoryClearRequest.kind).toBe('request');
    expect(CONTRACTS.HelperMemoryRecord.kind).toBe('embedded');
  });

  it('has the highlight action and the proposal review action (DC-55)', () => {
    expect(HELPER_UI_ACTION_TYPES).toEqual([
      'highlightTransitRoutes',
      'reviewScenarioProposal',
      'showDelegation',
    ]);
  });

  it('memory is not a citation source', () => {
    expect(HELPER_CITATION_SOURCES).not.toContain('MEMORY');
    expect(HELPER_CITATION_SOURCES.map((s) => s.toLowerCase())).not.toContain('memory');
  });
});

describe('HelperChatRequest', () => {
  it('accepts a request with only the required scope', () => {
    expect(fieldPairs('HelperChatRequest', REQUEST)).toEqual([]);
  });

  it('accepts a full request with a selection and an active tool', () => {
    const doc = {
      ...REQUEST,
      areaId: 'area-demo',
      scenarioId: 'scn-001',
      scenarioVersionId: 'v000002',
      networkRevisionId: 'net-osm001',
      locale: 'es-MX',
      context: {
        selectedEdgeIds: ['edge-105'],
        selectedJunctionIds: ['j-12'],
        selectedTransitRouteIds: ['bus-01'],
        activeTool: 'TRANSIT',
      },
    };
    expect(fieldPairs('HelperChatRequest', doc)).toEqual([]);
  });

  it.each([
    ['an empty message', { ...REQUEST, message: '' }, '/message', 'TOO_SHORT'],
    ['an unknown locale', { ...REQUEST, locale: 'fr-FR' }, '/locale', 'INVALID_ENUM'],
    ['a short session ID', { ...REQUEST, sessionId: 'short' }, '/sessionId', 'TOO_SHORT'],
    [
      'an unknown active tool',
      { ...REQUEST, context: { ...EMPTY_CONTEXT, activeTool: 'DRAW' } },
      '/context/activeTool',
      'INVALID_ENUM',
    ],
    [
      'a server-set correlationId',
      { ...REQUEST, correlationId: CORRELATION_ID },
      '/correlationId',
      'UNDECLARED_PROPERTY',
    ],
    [
      'a caller identity in the body',
      { ...REQUEST, userId: CORRELATION_ID },
      '/userId',
      'UNDECLARED_PROPERTY',
    ],
  ])('rejects %s', (_label, doc, path, code) => {
    expect(fieldPairs('HelperChatRequest', doc)).toContainEqual([path, code]);
  });

  it('rejects a missing idempotencyKey as REQUIRED', () => {
    expect(fieldPairs('HelperChatRequest', omit(REQUEST, 'idempotencyKey'))).toEqual([
      ['/idempotencyKey', 'REQUIRED'],
    ]);
  });

  it('rejects a selected edge without a network revision as INVARIANT_VIOLATED', () => {
    const doc = { ...REQUEST, context: { ...EMPTY_CONTEXT, selectedEdgeIds: ['edge-105'] } };
    expect(fieldPairs('HelperChatRequest', doc)).toEqual([
      ['/networkRevisionId', 'INVARIANT_VIOLATED'],
    ]);
  });

  it('accepts a scenarioId without a scenarioVersionId', () => {
    expect(fieldPairs('HelperChatRequest', { ...REQUEST, scenarioId: 'scn-001' })).toEqual([]);
  });
  it('rejects a scenarioVersionId without a scenarioId as INVARIANT_VIOLATED', () => {
    expect(fieldPairs('HelperChatRequest', { ...REQUEST, scenarioVersionId: 'v000002' })).toEqual([
      ['/scenarioId', 'INVARIANT_VIOLATED'],
    ]);
  });
  it('accepts a transit route selection without a network revision', () => {
    const doc = {
      ...REQUEST,
      context: { ...EMPTY_CONTEXT, selectedTransitRouteIds: ['bus-01'] },
    };
    expect(fieldPairs('HelperChatRequest', doc)).toEqual([]);
  });
});

describe('HelperChatRequest signals and map focus (DC-53)', () => {
  const FOCUS = {
    center: [-117.0178, 32.5296],
    zoom: 16.5,
    bearing: 30,
    pitch: 55,
    bounds: [-117.022, 32.527, -117.014, 32.532],
  };
  const withContext = (extra: Record<string, unknown>, networkRevisionId?: string) => ({
    ...REQUEST,
    ...(networkRevisionId === undefined ? {} : { networkRevisionId }),
    context: { ...EMPTY_CONTEXT, ...extra },
  });
  it('accepts selected signals and a full focus with a network revision', () => {
    const doc = withContext({ selectedSignalIds: ['tls-12'], focus: FOCUS }, 'net-osm001');
    expect(fieldPairs('HelperChatRequest', doc)).toEqual([]);
  });
  it('is backward compatible: no selectedSignalIds and no focus still parses', () => {
    expect(fieldPairs('HelperChatRequest', REQUEST)).toEqual([]);
    expect(fieldPairs('HelperChatRequest', withContext({ selectedSignalIds: [] }))).toEqual([]);
  });
  it('accepts a focus with only a center and a zoom, at the limits', () => {
    const focus = { center: [-180, -90], zoom: 24, bearing: 360, pitch: 85 };
    expect(fieldPairs('HelperChatRequest', withContext({ focus }, 'net-osm001'))).toEqual([]);
    expect(
      fieldPairs(
        'HelperChatRequest',
        withContext({ focus: { center: [180, 90], zoom: 0 } }, 'net-osm001'),
      ),
    ).toEqual([]);
  });
  it('rejects a selected signal or a focus without a network revision', () => {
    for (const extra of [{ selectedSignalIds: ['tls-12'] }, { focus: FOCUS }]) {
      expect(fieldPairs('HelperChatRequest', withContext(extra))).toEqual([
        ['/networkRevisionId', 'INVARIANT_VIOLATED'],
      ]);
    }
  });
  it.each([
    [
      { ...FOCUS, bounds: [-117.014, 32.527, -117.022, 32.532] },
      '/context/focus/bounds',
      'INVARIANT_VIOLATED',
    ],
    [
      { ...FOCUS, bounds: [-117.022, 32.532, -117.014, 32.527] },
      '/context/focus/bounds',
      'INVARIANT_VIOLATED',
    ],
    [
      { ...FOCUS, bounds: [-117.2, 32.5, -116.9, 32.6] },
      '/context/focus/bounds',
      'INVARIANT_VIOLATED',
    ],
    [
      { ...FOCUS, bounds: [-117.02, 32.5, -117.0, 32.8] },
      '/context/focus/bounds',
      'INVARIANT_VIOLATED',
    ],
    [
      { ...FOCUS, bounds: [-180.05, 32.5, -179.95, 32.6] },
      '/context/focus/bounds/0',
      'OUT_OF_RANGE',
    ],
    [{ ...FOCUS, center: [-117, 91] }, '/context/focus/center/1', 'OUT_OF_RANGE'],
    [{ ...FOCUS, center: [181, 32] }, '/context/focus/center/0', 'OUT_OF_RANGE'],
    [{ ...FOCUS, zoom: 25 }, '/context/focus/zoom', 'OUT_OF_RANGE'],
    [{ ...FOCUS, zoom: -1 }, '/context/focus/zoom', 'OUT_OF_RANGE'],
    [{ ...FOCUS, bearing: 361 }, '/context/focus/bearing', 'OUT_OF_RANGE'],
    [{ ...FOCUS, pitch: 86 }, '/context/focus/pitch', 'OUT_OF_RANGE'],
    [{ ...FOCUS, label: 'near the mall' }, '/context/focus/label', 'UNDECLARED_PROPERTY'],
  ])('rejects focus %j at %s', (focus, path, code) => {
    expect(fieldPairs('HelperChatRequest', withContext({ focus }, 'net-osm001'))).toEqual([
      [path, code],
    ]);
  });
  it('accepts a span just under MAX_HELPER_FOCUS_SPAN_DEGREES', () => {
    const focus = { ...FOCUS, bounds: [-117.25, 32.5, -117.06, 32.69] };
    expect(fieldPairs('HelperChatRequest', withContext({ focus }, 'net-osm001'))).toEqual([]);
  });
  it('bounds selectedSignalIds at MAX_HELPER_ID_LIST', () => {
    const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `tls-${String(i)}`);
    expect(
      fieldPairs('HelperChatRequest', withContext({ selectedSignalIds: ids(50) }, 'net-osm001')),
    ).toEqual([]);
    expect(
      fieldPairs('HelperChatRequest', withContext({ selectedSignalIds: ids(51) }, 'net-osm001')),
    ).toEqual([['/context/selectedSignalIds', 'TOO_MANY_ITEMS']]);
  });
  it('cites a traffic signal from the network revision or a patch set only', () => {
    const response = (source: string) => ({
      sessionId: 'session-0123456789abcdef',
      reply: 'Signal tls-12.',
      citations: [
        { type: 'trafficSignal', signalId: 'tls-12', networkRevisionId: 'net-osm001', source },
      ],
      uiActions: [],
      disclosure: 'AI',
      correlationId: '11111111-2222-3333-4444-555555555555',
    });
    expect(HELPER_CITATION_TYPES).toContain('trafficSignal');
    for (const ok of ['NETWORK_REVISION', 'PATCH_SET']) {
      expect(fieldPairs('HelperChatResponse', response(ok))).toEqual([]);
    }
    for (const bad of ['RUN', 'TRANSIT_CATALOG', 'MEMORY']) {
      expect(fieldPairs('HelperChatResponse', response(bad))).toEqual([
        ['/citations/0/source', 'INVALID_ENUM'],
      ]);
    }
  });
});
describe('HelperChatRequest selected zones and Desire_Lines (DC-58)', () => {
  const LINE = { originZoneId: 'zone-centro', destinationZoneId: 'zone-otay' };
  const withZones = (extra: Record<string, unknown>, zoneSetRevisionId?: string) => ({
    ...REQUEST,
    ...(zoneSetRevisionId === undefined ? {} : { zoneSetRevisionId }),
    context: { ...EMPTY_CONTEXT, ...extra },
  });
  it('accepts selected zones and Desire_Lines with a zone set', () => {
    const doc = withZones(
      { selectedZoneIds: ['zone-centro'], selectedDesireLines: [LINE] },
      'zones-demo001',
    );
    expect(fieldPairs('HelperChatRequest', doc)).toEqual([]);
    expect(fieldPairs('HelperChatContext', doc.context)).toEqual([]);
  });
  it('is backward compatible: no zone fields, or empty ones, still parse', () => {
    expect(fieldPairs('HelperChatRequest', REQUEST)).toEqual([]);
    expect(
      fieldPairs('HelperChatRequest', withZones({ selectedZoneIds: [], selectedDesireLines: [] })),
    ).toEqual([]);
  });
  it('rejects a selected zone or Desire_Line without a zone set', () => {
    for (const extra of [{ selectedZoneIds: ['zone-centro'] }, { selectedDesireLines: [LINE] }]) {
      expect(fieldPairs('HelperChatRequest', withZones(extra))).toEqual([
        ['/zoneSetRevisionId', 'INVARIANT_VIOLATED'],
      ]);
    }
  });
  it('does not need a network revision for zones alone', () => {
    const doc = withZones({ selectedZoneIds: ['zone-centro'] }, 'zones-demo001');
    expect('networkRevisionId' in doc).toBe(false);
    expect(fieldPairs('HelperChatRequest', doc)).toEqual([]);
  });
  it.each([
    [
      { selectedDesireLines: [{ ...LINE, destinationZoneId: 'zone-centro' }] },
      '/context/selectedDesireLines/0',
      'INVARIANT_VIOLATED',
    ],
    [
      { selectedDesireLines: [{ ...LINE, vehiclesPerHour: 120 }] },
      '/context/selectedDesireLines/0/vehiclesPerHour',
      'UNDECLARED_PROPERTY',
    ],
    [
      { selectedDesireLines: [{ originZoneId: 'zone-centro' }] },
      '/context/selectedDesireLines/0/destinationZoneId',
      'REQUIRED',
    ],
    [
      { selectedDesireLines: ['zone-centro%00zone-otay'] },
      '/context/selectedDesireLines/0',
      'INVALID_TYPE',
    ],
    [{ selectedZoneIds: ['zone centro'] }, '/context/selectedZoneIds/0', 'INVALID_FORMAT'],
    [{ selectedZoneIds: ['z'.repeat(129)] }, '/context/selectedZoneIds/0', 'TOO_LONG'],
  ])('rejects %j at %s', (extra, path, code) => {
    // A SUMO ID over 128 characters also fails the length-bounded pattern, so only the path
    // set is exact and the documented code must be among the codes at it.
    const pairs = fieldPairs('HelperChatRequest', withZones(extra, 'zones-demo001'));
    expect(new Set(pairs.map(([p]) => p))).toEqual(new Set([path]));
    expect(pairs).toContainEqual([path, code]);
  });
  it('rejects a zoneSetRevisionId without the zones- prefix', () => {
    expect(
      fieldPairs('HelperChatRequest', withZones({ selectedZoneIds: ['z1'] }, 'zoneset-001')),
    ).toEqual([['/zoneSetRevisionId', 'INVALID_FORMAT']]);
  });
  it('bounds both lists at MAX_HELPER_ID_LIST', () => {
    const zones = (n: number): string[] => Array.from({ length: n }, (_, i) => `zone-${String(i)}`);
    const lines = (n: number) => zones(n).map((originZoneId) => ({ ...LINE, originZoneId }));
    expect(
      fieldPairs(
        'HelperChatRequest',
        withZones(
          {
            selectedZoneIds: zones(MAX_HELPER_ID_LIST),
            selectedDesireLines: lines(MAX_HELPER_ID_LIST),
          },
          'zones-demo001',
        ),
      ),
    ).toEqual([]);
    expect(
      fieldPairs(
        'HelperChatRequest',
        withZones({ selectedZoneIds: zones(MAX_HELPER_ID_LIST + 1) }, 'zones-demo001'),
      ),
    ).toEqual([['/context/selectedZoneIds', 'TOO_MANY_ITEMS']]);
    expect(
      fieldPairs(
        'HelperChatRequest',
        withZones({ selectedDesireLines: lines(MAX_HELPER_ID_LIST + 1) }, 'zones-demo001'),
      ),
    ).toEqual([['/context/selectedDesireLines', 'TOO_MANY_ITEMS']]);
  });
  it('reports a same-zone Desire_Line at the pair on a bare context', () => {
    const context = {
      ...EMPTY_CONTEXT,
      selectedDesireLines: [LINE, { ...LINE, originZoneId: 'zone-otay' }],
    };
    expect(fieldPairs('HelperChatContext', context)).toEqual([
      ['/selectedDesireLines/1', 'INVARIANT_VIOLATED'],
    ]);
  });
});

describe('HelperChatRequest playback context (DC-52)', () => {
  const PLAYBACK = {
    mode: 'REPLAY',
    view: '3D',
    simTimeSeconds: 120.5,
    durationSeconds: 900,
    playbackRate: 1,
    paused: false,
    layers: ['congestion', 'signals'],
  };
  const withPlayback = (playback: unknown, extra: Record<string, unknown> = {}) => ({
    ...REQUEST,
    scenarioId: 'scn-001',
    runId: 'run-001',
    context: { ...EMPTY_CONTEXT, playback },
    ...extra,
  });
  it('accepts a replay of a run, with and without a followed vehicle', () => {
    expect(fieldPairs('HelperChatRequest', withPlayback(PLAYBACK))).toEqual([]);
    expect(
      fieldPairs('HelperChatRequest', withPlayback({ ...PLAYBACK, followedVehicleId: 'veh-12' })),
    ).toEqual([]);
  });
  it('accepts a runId with a scenarioId and no playback context', () => {
    expect(
      fieldPairs('HelperChatRequest', { ...REQUEST, scenarioId: 'scn-001', runId: 'run-001' }),
    ).toEqual([]);
  });
  it('is backward compatible: a request without runId or playback still parses', () => {
    expect(fieldPairs('HelperChatRequest', REQUEST)).toEqual([]);
  });
  it('rejects a runId without a scenarioId as INVARIANT_VIOLATED', () => {
    expect(fieldPairs('HelperChatRequest', { ...REQUEST, runId: 'run-001' })).toEqual([
      ['/scenarioId', 'INVARIANT_VIOLATED'],
    ]);
  });
  it('rejects a playback context without a runId as INVARIANT_VIOLATED', () => {
    expect(fieldPairs('HelperChatRequest', withPlayback(PLAYBACK, { runId: undefined }))).toEqual([
      ['/runId', 'INVARIANT_VIOLATED'],
    ]);
  });
  it.each([
    [{ ...PLAYBACK, mode: 'PAUSED' }, '/context/playback/mode', 'INVALID_ENUM'],
    [{ ...PLAYBACK, view: '4D' }, '/context/playback/view', 'INVALID_ENUM'],
    [{ ...PLAYBACK, playbackRate: 0.1 }, '/context/playback/playbackRate', 'OUT_OF_RANGE'],
    [{ ...PLAYBACK, playbackRate: 32 }, '/context/playback/playbackRate', 'OUT_OF_RANGE'],
    [{ ...PLAYBACK, layers: ['buildings'] }, '/context/playback/layers/0', 'INVALID_ENUM'],
    [{ ...PLAYBACK, simTimeSeconds: -1 }, '/context/playback/simTimeSeconds', 'OUT_OF_RANGE'],
    [{ ...PLAYBACK, simTimeSeconds: 7_201 }, '/context/playback/simTimeSeconds', 'OUT_OF_RANGE'],
    [{ ...PLAYBACK, durationSeconds: 10 }, '/context/playback/durationSeconds', 'OUT_OF_RANGE'],
    [{ ...PLAYBACK, note: 'free text' }, '/context/playback/note', 'UNDECLARED_PROPERTY'],
  ])('rejects %j at %s', (playback, path, code) => {
    expect(fieldPairs('HelperChatRequest', withPlayback(playback))).toEqual([[path, code]]);
  });
  it('exports the closed vocabularies in the documented order', () => {
    expect(HELPER_PLAYBACK_MODES).toEqual(['REPLAY', 'LIVE']);
    expect(HELPER_PLAYBACK_VIEWS).toEqual(['2D', '3D']);
    expect(HELPER_PLAYBACK_LAYERS).toEqual([
      'congestion',
      'lanes',
      'arrows',
      'signals',
      'pedestrians',
    ]);
  });
});
describe('HelperChatResponse scenario citations (DC-51)', () => {
  const NR = 'net-osm001';
  it.each([
    { type: 'scenario', scenarioId: 'scn-001', networkRevisionId: NR, source: 'SCENARIO' },
    {
      type: 'scenarioVersion',
      scenarioId: 'scn-001',
      scenarioVersionId: 'v000002',
      networkRevisionId: NR,
      source: 'SCENARIO_VERSION',
    },
    {
      type: 'demandRevision',
      demandRevisionId: 'demand-001',
      networkRevisionId: NR,
      source: 'DEMAND_REVISION',
    },
    { type: 'zoneSet', zoneSetRevisionId: 'zones-001', networkRevisionId: NR, source: 'ZONE_SET' },
    { type: 'run', runId: 'run-001', networkRevisionId: NR, source: 'RUN' },
    {
      type: 'metric',
      metric: 'meanStopCount',
      runId: 'run-001',
      networkRevisionId: NR,
      source: 'RESULT_MANIFEST',
    },
  ])('accepts a $type citation', (citation) => {
    expect(fieldPairs('HelperChatResponse', { ...RESPONSE, citations: [citation] })).toEqual([]);
  });
  it.each([
    [
      'a scenario citation with a run ID',
      { type: 'scenario', scenarioId: 'run-001', networkRevisionId: NR, source: 'SCENARIO' },
      '/citations/0/scenarioId',
    ],
    [
      'a scenarioVersion with v000000',
      {
        type: 'scenarioVersion',
        scenarioId: 'scn-001',
        scenarioVersionId: 'v000000',
        networkRevisionId: NR,
        source: 'SCENARIO_VERSION',
      },
      '/citations/0/scenarioVersionId',
    ],
    [
      'a demandRevision with a net ID',
      {
        type: 'demandRevision',
        demandRevisionId: 'net-osm001',
        networkRevisionId: NR,
        source: 'DEMAND_REVISION',
      },
      '/citations/0/demandRevisionId',
    ],
    [
      'a zoneSet with a wrong prefix',
      { type: 'zoneSet', zoneSetRevisionId: 'zone-001', networkRevisionId: NR, source: 'ZONE_SET' },
      '/citations/0/zoneSetRevisionId',
    ],
    [
      'a run with a scenario ID',
      { type: 'run', runId: 'scn-001', networkRevisionId: NR, source: 'RUN' },
      '/citations/0/runId',
    ],
    [
      'a metric outside D-02',
      {
        type: 'metric',
        metric: 'averageSpeed',
        runId: 'run-001',
        networkRevisionId: NR,
        source: 'RESULT_MANIFEST',
      },
      '/citations/0/metric',
    ],
    [
      'a metric without a run',
      { type: 'metric', metric: 'meanStopCount', networkRevisionId: NR, source: 'RESULT_MANIFEST' },
      '/citations/0/runId',
    ],
    [
      'a metric not from a result manifest',
      {
        type: 'metric',
        metric: 'meanStopCount',
        runId: 'run-001',
        networkRevisionId: NR,
        source: 'RUN',
      },
      '/citations/0/source',
    ],
  ])('rejects %s', (_label, citation, path) => {
    const pairs = fieldPairs('HelperChatResponse', { ...RESPONSE, citations: [citation] });
    expect(pairs.map(([p]) => p)).toContain(path);
  });
  it('still has no memory citation source or type', () => {
    expect(HELPER_CITATION_SOURCES.map((s) => s.toLowerCase())).not.toContain('memory');
  });
});
describe('HelperChatResponse', () => {
  it('accepts a reply with a citation and a highlight action', () => {
    expect(fieldPairs('HelperChatResponse', RESPONSE)).toEqual([]);
  });

  it('accepts a reply with no citations and no actions', () => {
    expect(fieldPairs('HelperChatResponse', { ...RESPONSE, citations: [], uiActions: [] })).toEqual(
      [],
    );
  });

  it.each([
    [
      'an unknown UI action type',
      { ...RESPONSE, uiActions: [{ type: 'applyPatchSet', routeIds: ['bus-01'] }] },
      '/uiActions/0/type',
      'INVALID_ENUM',
    ],
    [
      'a highlight action with no routes',
      { ...RESPONSE, uiActions: [{ type: 'highlightTransitRoutes', routeIds: [] }] },
      '/uiActions/0/routeIds',
      'TOO_FEW_ITEMS',
    ],
    [
      'a disclosure other than AI',
      { ...RESPONSE, disclosure: 'HUMAN' },
      '/disclosure',
      'INVALID_ENUM',
    ],
    [
      'a citation from memory',
      {
        ...RESPONSE,
        citations: [
          { type: 'edge', edgeId: 'e1', networkRevisionId: 'net-osm001', source: 'MEMORY' },
        ],
      },
      '/citations/0/source',
      'INVALID_ENUM',
    ],
    [
      'a citation without its network revision',
      {
        ...RESPONSE,
        citations: [{ type: 'edge', edgeId: 'e1', source: 'NETWORK_REVISION' }],
      },
      '/citations/0/networkRevisionId',
      'REQUIRED',
    ],
    [
      'a metric on the reply',
      { ...RESPONSE, meanTravelTimeSeconds: 210 },
      '/meanTravelTimeSeconds',
      'UNDECLARED_PROPERTY',
    ],
  ])('rejects %s', (_label, doc, path, code) => {
    expect(fieldPairs('HelperChatResponse', doc)).toContainEqual([path, code]);
  });
});

describe('HelperMemory', () => {
  const RECORD = {
    memoryId: 'mem-0001',
    kind: 'summary',
    text: 'The user is studying Avenida Revolucion.',
    createdAt: '2026-11-12T18:30:00Z',
  };

  it('accepts a record of each kind', () => {
    for (const kind of ['summary', 'semantic', 'preference']) {
      expect(fieldPairs('HelperMemoryRecord', { ...RECORD, kind })).toEqual([]);
    }
  });

  it('rejects an unknown kind, a metric and an email on a record', () => {
    expect(fieldPairs('HelperMemoryRecord', { ...RECORD, kind: 'episodic' })).toEqual([
      ['/kind', 'INVALID_ENUM'],
    ]);
    expect(fieldPairs('HelperMemoryRecord', { ...RECORD, throughputVehicles: 5 })).toEqual([
      ['/throughputVehicles', 'UNDECLARED_PROPERTY'],
    ]);
    expect(fieldPairs('HelperMemoryRecord', { ...RECORD, email: 'a@example.com' })).toEqual([
      ['/email', 'UNDECLARED_PROPERTY'],
    ]);
  });

  it('lists with only a projectId and rejects a caller in the body', () => {
    expect(fieldPairs('HelperMemoryListRequest', { projectId: 'prj-demo' })).toEqual([]);
    expect(
      fieldPairs('HelperMemoryListRequest', { projectId: 'prj-demo', userSub: CORRELATION_ID }),
    ).toEqual([['/userSub', 'UNDECLARED_PROPERTY']]);
  });

  it('rejects a listing that does not state it is context only', () => {
    const doc = {
      projectId: 'prj-demo',
      records: [],
      nextCursor: null,
      contextOnly: false,
      disclosure: 'AI',
      correlationId: CORRELATION_ID,
    };
    expect(fieldPairs('HelperMemoryListResponse', doc)).toEqual([['/contextOnly', 'INVALID_ENUM']]);
  });

  it('clears all, or the named records, never both or neither', () => {
    const base = { projectId: 'prj-demo', idempotencyKey: IDEMPOTENCY_KEY };
    expect(fieldPairs('HelperMemoryClearRequest', { ...base, scope: 'ALL' })).toEqual([]);
    expect(
      fieldPairs('HelperMemoryClearRequest', { ...base, scope: 'SELECTED', recordIds: ['m1'] }),
    ).toEqual([]);
    expect(fieldPairs('HelperMemoryClearRequest', { ...base, scope: 'SELECTED' })).toEqual([
      ['/recordIds', 'INVARIANT_VIOLATED'],
    ]);
    expect(
      fieldPairs('HelperMemoryClearRequest', { ...base, scope: 'ALL', recordIds: ['m1'] }),
    ).toEqual([['/recordIds', 'INVARIANT_VIOLATED']]);
    expect(
      fieldPairs('HelperMemoryClearRequest', { ...base, scope: 'SELECTED', recordIds: [] }),
    ).toEqual([['/recordIds', 'TOO_FEW_ITEMS']]);
  });

  it('requires an idempotencyKey on a clear request', () => {
    expect(fieldPairs('HelperMemoryClearRequest', { projectId: 'prj-demo', scope: 'ALL' })).toEqual(
      [['/idempotencyKey', 'REQUIRED']],
    );
  });

  it('rejects a negative deletedCount', () => {
    expect(
      fieldPairs('HelperMemoryClearResponse', {
        projectId: 'prj-demo',
        deletedCount: -1,
        correlationId: CORRELATION_ID,
      }),
    ).toEqual([['/deletedCount', 'OUT_OF_RANGE']]);
  });
});

describe('Helper fixtures (fixture-based boundary)', () => {
  const kebab = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

  it.each(HELPER_CONTRACTS)(
    '%s has valid fixtures that parse and invalid ones that fail',
    (name) => {
      const validDir = join(CONTRACT_FIXTURES_DIR, 'valid', kebab(name), 'unversioned');
      const valid = readdirSync(validDir).filter((f) => f.endsWith('.json'));
      expect(valid.length).toBeGreaterThan(0);
      for (const file of valid) {
        const doc = JSON.parse(readFileSync(join(validDir, file), 'utf8')) as unknown;
        expect(fieldPairs(name, doc), file).toEqual([]);
      }
      const invalidDir = join(CONTRACT_FIXTURES_DIR, 'invalid', kebab(name));
      const invalid = readdirSync(invalidDir).filter(
        (f) => f.endsWith('.json') && !f.endsWith('.expected.json'),
      );
      expect(invalid.length).toBeGreaterThan(0);
      for (const file of invalid) {
        const doc = JSON.parse(readFileSync(join(invalidDir, file), 'utf8')) as unknown;
        expect(fieldPairs(name, doc), file).not.toEqual([]);
      }
    },
  );
});

describe('Helper properties', () => {
  it('Property H1: generated Helper documents parse and round-trip through JSON', () => {
    // Validates: DC-49
    for (const name of HELPER_CONTRACTS) {
      fc.assert(
        fc.property(ARBITRARIES[name], (doc) => {
          const first = parseContract(name, doc);
          expect(first.ok).toBe(true);
          const again = parseContract(name, JSON.parse(JSON.stringify(doc)) as unknown);
          expect(again).toEqual(first);
        }),
      );
    }
  });

  it('Property H2: a selected edge or junction needs a network revision', () => {
    // Validates: DC-49 (IDs are scoped to a network revision)
    fc.assert(
      fc.property(helperChatRequestArbitrary, (request) => {
        const needsRevision =
          request.context.selectedEdgeIds.length > 0 ||
          request.context.selectedJunctionIds.length > 0 ||
          (request.context.selectedSignalIds?.length ?? 0) > 0 ||
          request.context.focus !== undefined;
        const pairs = fieldPairs('HelperChatRequest', omit(request, 'networkRevisionId'));
        if (needsRevision) {
          expect(pairs).toEqual([['/networkRevisionId', 'INVARIANT_VIOLATED']]);
        } else {
          expect(pairs).toEqual([]);
        }
        expect(fieldPairs('HelperChatRequest', request)).toEqual([]);
      }),
    );
  });

  it('Property H7: a selected zone or Desire_Line needs a zone set', () => {
    // Validates: DC-58 (zone IDs are scoped to a zone set; absent lists need nothing)
    fc.assert(
      fc.property(helperChatRequestArbitrary, (request) => {
        const needsZoneSet =
          (request.context.selectedZoneIds?.length ?? 0) > 0 ||
          (request.context.selectedDesireLines?.length ?? 0) > 0;
        const pairs = fieldPairs('HelperChatRequest', omit(request, 'zoneSetRevisionId'));
        if (needsZoneSet) {
          expect(pairs).toEqual([['/zoneSetRevisionId', 'INVARIANT_VIOLATED']]);
        } else {
          expect(pairs).toEqual([]);
        }
        const stripped = {
          ...request,
          context: omit(omit(request.context, 'selectedZoneIds'), 'selectedDesireLines'),
        };
        // Dropping every DC-58 field leaves the pre-DC-58 request, which still parses.
        expect(fieldPairs('HelperChatRequest', omit(stripped, 'zoneSetRevisionId'))).toEqual([]);
      }),
    );
  });

  it('Property H3: recordIds follow scope on a clear request', () => {
    // Validates: DC-49
    fc.assert(
      fc.property(helperMemoryClearRequestArbitrary, (request) => {
        expect(fieldPairs('HelperMemoryClearRequest', request)).toEqual([]);
        const flipped =
          request.scope === 'ALL' ? { ...request, scope: 'SELECTED' } : omit(request, 'recordIds');
        expect(fieldPairs('HelperMemoryClearRequest', flipped)).toEqual([
          ['/recordIds', 'INVARIANT_VIOLATED'],
        ]);
      }),
    );
  });

  it('Property H4: an unknown UI action type is rejected', () => {
    // Validates: DC-49 (reject unknown uiAction types)
    const unknownType = fc
      .string({ minLength: 0, maxLength: 24 })
      .filter((t) => !(HELPER_UI_ACTION_TYPES as readonly string[]).includes(t));
    fc.assert(
      fc.property(
        helperChatResponseArbitrary,
        unknownType,
        fc.array(fc.string({ maxLength: 8 }), { maxLength: 3 }),
        (response, type, routeIds) => {
          const doc = clone(response);
          doc.uiActions = [{ type, routeIds } as never];
          const pairs = fieldPairs('HelperChatResponse', doc);
          expect(pairs.map(([path]) => path)).toContain('/uiActions/0/type');
        },
      ),
    );
  });

  it('Property H5: memory is never evidence and carries no extra keys', () => {
    // Validates: DC-49 (memory is context only, never a source of numeric metrics)
    const otherSource = fc
      .string({ maxLength: 16 })
      .filter((s) => !(HELPER_CITATION_SOURCES as readonly string[]).includes(s));
    fc.assert(
      fc.property(
        helperChatResponseArbitrary,
        otherSource,
        fc.constantFrom('meanTravelTimeSeconds', 'throughputVehicles', 'email', 'userSub'),
        fc.integer(),
        helperMemoryRecordArbitrary,
        (response, source, extraKey, extraValue, record) => {
          const cited = clone(response);
          cited.citations = [
            { type: 'edge', edgeId: 'e1', networkRevisionId: 'net-1', source } as never,
          ];
          expect(fieldPairs('HelperChatResponse', cited)).toContainEqual([
            '/citations/0/source',
            'INVALID_ENUM',
          ]);
          expect(fieldPairs('HelperChatResponse', { ...response, [extraKey]: extraValue })).toEqual(
            [[`/${extraKey}`, 'UNDECLARED_PROPERTY']],
          );
          expect(fieldPairs('HelperMemoryRecord', { ...record, [extraKey]: extraValue })).toEqual([
            [`/${extraKey}`, 'UNDECLARED_PROPERTY'],
          ]);
        },
      ),
    );
  });

  it('Property H6: message length and list bounds are exact', () => {
    // Validates: DC-49 (bound every payload)
    fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_HELPER_MESSAGE_LENGTH + 5 }), (length) => {
        const pairs = fieldPairs('HelperChatRequest', { ...REQUEST, message: 'a'.repeat(length) });
        if (length >= 1 && length <= MAX_HELPER_MESSAGE_LENGTH) expect(pairs).toEqual([]);
        else expect(pairs.map(([path]) => path)).toEqual(['/message']);
      }),
    );
    const ids = (count: number): string[] =>
      Array.from({ length: count }, (_, i) => `e${String(i)}`);
    for (const key of ['selectedEdgeIds', 'selectedJunctionIds', 'selectedTransitRouteIds']) {
      const at = fieldPairs('HelperChatRequest', {
        ...REQUEST,
        networkRevisionId: 'net-osm001',
        context: { ...EMPTY_CONTEXT, [key]: ids(MAX_HELPER_ID_LIST) },
      });
      const over = fieldPairs('HelperChatRequest', {
        ...REQUEST,
        networkRevisionId: 'net-osm001',
        context: { ...EMPTY_CONTEXT, [key]: ids(MAX_HELPER_ID_LIST + 1) },
      });
      expect(at, key).toEqual([]);
      expect(over, key).toEqual([[`/context/${key}`, 'TOO_MANY_ITEMS']]);
    }
    const citation = RESPONSE.citations[0];
    const action = RESPONSE.uiActions[0];
    const record = {
      memoryId: 'mem-1',
      kind: 'summary',
      text: 'x',
      createdAt: '2026-11-12T18:30:00Z',
    };
    const cases: [ContractName, unknown, string, number][] = [
      [
        'HelperChatResponse',
        {
          ...RESPONSE,
          citations: Array.from({ length: MAX_HELPER_CITATIONS + 1 }, () => citation),
        },
        '/citations',
        MAX_HELPER_CITATIONS,
      ],
      [
        'HelperChatResponse',
        { ...RESPONSE, uiActions: Array.from({ length: MAX_HELPER_UI_ACTIONS + 1 }, () => action) },
        '/uiActions',
        MAX_HELPER_UI_ACTIONS,
      ],
      [
        'HelperChatResponse',
        {
          ...RESPONSE,
          uiActions: [{ type: 'highlightTransitRoutes', routeIds: ids(MAX_HELPER_ID_LIST + 1) }],
        },
        '/uiActions/0/routeIds',
        MAX_HELPER_ID_LIST,
      ],
      [
        'HelperMemoryListResponse',
        {
          projectId: 'prj-demo',
          records: Array.from({ length: MAX_HELPER_MEMORY_PAGE + 1 }, () => record),
          nextCursor: null,
          contextOnly: true,
          disclosure: 'AI',
          correlationId: CORRELATION_ID,
        },
        '/records',
        MAX_HELPER_MEMORY_PAGE,
      ],
    ];
    for (const [name, doc, path] of cases) {
      expect(fieldPairs(name, doc), path).toEqual([[path, 'TOO_MANY_ITEMS']]);
    }
  });
});
