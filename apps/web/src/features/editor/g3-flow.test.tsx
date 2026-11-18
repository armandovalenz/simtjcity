// Task 19.12: the Gate G3 flow over the committed Zona Río reference network (fixtures/zona-rio,
// read-only) with a scripted Api_Client and fetch standing in for the Version_Service and S3
// (labeled fakes; nothing is deployed and no SUMO run happens). As a Scenario Admin: set a
// direction, change a signal phase, create a bus route with 2 stops, see no ERROR issue, and
// "Save as new version". The request, the key, the new version and the absent PUT/PATCH/DELETE are
// asserted; the parent version fake is checked unchanged.
import { readFileSync } from 'node:fs';
import { CURRENT_SCHEMA_VERSION, parseContract, type PatchSet } from '@simtj/contracts';
import { RoadsFeatureCollectionSchema } from '@simtj/geospatial';
import { applyEdit, buildNetworkContext, validatePatchSet } from '@simtj/scenario-engine';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { editorEndpoints } from './endpoints';
import { featureListEntries } from './session/editor-state';
import {
  DEMAND_ID,
  SCENARIO_ID,
  emptyPatchSet,
  must,
  scenario,
  scenarioVersion,
  studyArea,
} from './testing/fixtures';
import { captureAnnouncements, errorResult, okResult, renderEditor } from './testing/render';

const REF = `${process.cwd()}/../../fixtures/zona-rio/reference`;
const read = (name: string): unknown =>
  JSON.parse(readFileSync(`${REF}/${name}`, 'utf8')) as unknown;
const roads = RoadsFeatureCollectionSchema.parse(read('roads.geojson'));
const indexParsed = parseContract('NetworkIdIndex', read('network-id-index.json'));
const featureIndexParsed = parseContract('FeatureIndex', read('feature-index.json'));
if (!indexParsed.ok || !featureIndexParsed.ok) throw new Error('Zona Río reference does not parse');
const INDEX = indexParsed.value;
const FEATURE_INDEX = featureIndexParsed.value;
const NET = roads.networkRevisionId;
const baseBuilt = buildNetworkContext(INDEX, roads);
if (!baseBuilt.ok) throw new Error('Zona Río context');

let n = 0;
const ids = { next: () => `op-g3-${String((n += 1))}` };
const EMPTY: PatchSet = {
  schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
  baseNetworkRevisionId: NET,
  operations: [],
};

/**
 * The committed Zona Río reference has no transit stops (a fixture gap reported to geo-agent), and
 * the editor only routes over existing stops (4.10). This test adds two test-only stop features on
 * two consecutive bus-permitting road segments, and their IDs to the index, so the transit step can
 * run on the real Zona Río graph. Nothing is written back to `fixtures/`.
 */
function withTestStops(): {
  roads: typeof roads;
  index: typeof INDEX;
  stops: [string, string];
} {
  const ctx = baseBuilt.ok ? baseBuilt.context : null;
  if (ctx === null) throw new Error('context');
  const geometry = new Map(
    roads.features.flatMap((f) =>
      f.properties.kind === 'edge' && f.geometry.type === 'LineString'
        ? [[f.id, f.geometry.coordinates] as const]
        : [],
    ),
  );
  for (const x of ctx.edges.values()) {
    if (!x.allowsBus || !x.inStudyArea) continue;
    for (const y of ctx.edges.values()) {
      if (
        y.edgeId === x.edgeId ||
        y.edgeId === x.twinEdgeId ||
        !y.allowsBus ||
        y.fromJunctionId !== x.toJunctionId
      )
        continue;
      const [gx, gy] = [geometry.get(x.edgeId), geometry.get(y.edgeId)];
      if (gx === undefined || gy === undefined) continue;
      const at = (g: readonly (readonly number[])[]): [number, number] => [
        g[0]?.[0] ?? 0,
        g[0]?.[1] ?? 0,
      ];
      const stops: [string, string] = ['stop-g3-test-a', 'stop-g3-test-b'];
      const nextRoads = {
        ...roads,
        features: [
          ...roads.features,
          {
            type: 'Feature' as const,
            id: stops[0],
            geometry: { type: 'Point' as const, coordinates: at(gx) },
            properties: { kind: 'stop' as const, edgeId: x.edgeId },
          },
          {
            type: 'Feature' as const,
            id: stops[1],
            geometry: { type: 'Point' as const, coordinates: at(gy) },
            properties: { kind: 'stop' as const, edgeId: y.edgeId },
          },
        ],
      };
      const nextIndex = {
        ...INDEX,
        transitStopIds: [...INDEX.transitStopIds, ...stops],
      };
      const nextBuilt = buildNetworkContext(nextIndex, nextRoads);
      if (!nextBuilt.ok) continue;
      const r = applyEdit(
        nextBuilt.context,
        EMPTY,
        {
          kind: 'upsertRoute',
          route: { routeId: 'route-g3probe', stopIds: stops, headwayMinutes: 10 },
        },
        ids,
      );
      if (r.ok && validatePatchSet(r.patchSet, nextBuilt.context).valid)
        return { roads: nextRoads, index: nextIndex, stops };
    }
  }
  throw new Error('no consecutive bus road segments');
}

const AUGMENTED = withTestStops();
const builtAug = buildNetworkContext(AUGMENTED.index, AUGMENTED.roads);
if (!builtAug.ok) throw new Error('augmented context');
const CTX = builtAug.context;

/** A listed, signalized intersection whose first phase can take 5 more seconds with no ERROR. */
function pickSignal(skip: readonly string[]): {
  junctionId: string;
  phaseId: string;
  seconds: number;
} {
  const listed = new Set(
    featureListEntries(AUGMENTED.roads, CTX, '')
      .filter((e) => e.kind === 'junction')
      .map((e) => e.id),
  );
  for (const j of CTX.junctions.values()) {
    const phase = j.phases[0];
    if (
      !j.signalized ||
      phase === undefined ||
      !listed.has(j.junctionId) ||
      skip.includes(j.junctionId)
    )
      continue;
    const seconds = phase.durationSeconds + 5;
    const r = applyEdit(
      CTX,
      EMPTY,
      {
        kind: 'setSignalPhase',
        junctionId: j.junctionId,
        phaseId: phase.phaseId,
        durationSeconds: seconds,
      },
      ids,
    );
    if (r.ok && validatePatchSet(r.patchSet, CTX).valid)
      return { junctionId: j.junctionId, phaseId: phase.phaseId, seconds };
  }
  throw new Error('no signal candidate');
}

/** A twin pair whose one-way change leaves no ERROR issue (chosen by the engine, not by hand). */
function pickDirectionEdge(): { edgeId: string; label: string } {
  const stopEdges = new Set([...CTX.stops.values()].map((s) => s.edgeId));
  for (const e of CTX.edges.values()) {
    if (e.twinEdgeId === null || e.canonicalEdgeId !== e.edgeId || !e.inStudyArea) continue;
    if (stopEdges.has(e.edgeId) || stopEdges.has(e.twinEdgeId)) continue;
    const r = applyEdit(
      CTX,
      EMPTY,
      { kind: 'setDirection', edgeId: e.edgeId, direction: 'ONE_WAY_FORWARD' },
      ids,
    );
    if (r.ok && validatePatchSet(r.patchSet, CTX).valid)
      return { edgeId: e.edgeId, label: e.name ?? e.edgeId };
  }
  throw new Error('no direction candidate');
}

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});

describe('Feature: 2d-editor Gate G3 flow (Requirements 2.1, 3.2, 4.1, 5.5, 5.7, 11.4)', () => {
  it('direction, signal and transit edits are saved as one new immutable scenario version', async () => {
    const user = userEvent.setup();
    const direction = pickDirectionEdge();
    const [stopA, stopB] = AUGMENTED.stops;
    const directionEdge = must(CTX.edges.get(direction.edgeId));
    const signal = pickSignal([directionEdge.fromJunctionId, directionEdge.toJunctionId]);
    const parent = scenarioVersion('v000001', 0, NET);
    const parentSnapshot = JSON.stringify(parent);
    const view = renderEditor(
      {
        role: 'simtj-scenario-admin',
        scene: {
          patchSet: emptyPatchSet(NET),
          override: {
            'scenarios.get': () => okResult(scenario('v000001', NET)),
            'versions.get': () => okResult(parent),
            'areas.get': () => okResult(studyArea({ networkRevisionId: NET })),
            'zoneSets.list': () => okResult({ items: [], nextCursor: null }),
            'demandRevisions.get': () => errorResult('NOT_FOUND', { status: 404 }),
          },
          saveResponse: (call) =>
            okResult(
              scenarioVersion(
                'v000002',
                (call.body as { patchSet: PatchSet }).patchSet.operations.length,
                NET,
              ),
              201,
            ),
          fetchBodies: {
            roads: AUGMENTED.roads,
            networkIdIndex: AUGMENTED.index,
            featureIndex: FEATURE_INDEX,
            interventions: emptyPatchSet(NET),
          },
        },
      },
      capture.spoken,
    );
    const search = await screen.findByLabelText('Search by street name or ID');

    // 1. Direction.
    await user.clear(search);
    await user.type(search, direction.edgeId);
    await user.click(
      within(screen.getByRole('listbox')).getAllByRole('option', {
        name: new RegExp(`^Road segment: .*${direction.label}`),
      })[0] as HTMLElement,
    );
    await user.click(screen.getByRole('radio', { name: 'One-way (forward)' }));

    // 2. Signal phase.
    await user.clear(search);
    await user.type(search, signal.junctionId);
    await user.click(screen.getByRole('option', { name: `Intersection: ${signal.junctionId}` }));
    const phase = await screen.findByLabelText(`Phase ${signal.phaseId} duration (seconds)`);
    await user.clear(phase);
    await user.type(phase, `${String(signal.seconds)}{Enter}`);

    // 3. A new bus route over two existing stops (test-only stops, see withTestStops).
    await user.click(screen.getByRole('button', { name: 'New bus route' }));
    const stopSelect = screen.getByLabelText('Existing bus stop');
    await user.selectOptions(stopSelect, stopA);
    await user.click(screen.getByRole('button', { name: 'Add stop' }));
    await user.selectOptions(screen.getByLabelText('Existing bus stop'), stopB);
    await user.click(screen.getByRole('button', { name: 'Add stop' }));

    // No ERROR issue, then save.
    await waitFor(() => {
      expect(screen.queryByText('Error')).toBeNull();
    });
    const save = screen.getByRole('button', { name: 'Save as new version' });
    expect(save.matches(':disabled')).toBe(false);
    await user.click(save);
    await waitFor(() => {
      expect(capture.spoken).toContain('Saved as version v000002.');
    });

    const creates = view.api.calls.filter((c) => c.id === 'versions.create');
    expect(creates).toHaveLength(1);
    const body = must(creates[0]).body as {
      parentVersionId: string;
      expectedHeadVersionId: string;
      demandRevisionId: string;
      patchSet: PatchSet;
    };
    expect(body.parentVersionId).toBe('v000001');
    expect(body.expectedHeadVersionId).toBe('v000001');
    expect(body.demandRevisionId).toBe(DEMAND_ID);
    expect(body.patchSet.baseNetworkRevisionId).toBe(NET);
    expect(new Set(body.patchSet.operations.map((o) => o.type))).toEqual(
      new Set(['SET_EDGE_DIRECTION', 'SET_SIGNAL_PHASE', 'UPSERT_TRANSIT_ROUTE']),
    );
    expect(parseContract('CreateScenarioVersionRequest', body).ok).toBe(true);
    expect(validatePatchSet(body.patchSet, CTX).valid).toBe(true);
    // One Idempotency-Key for the one attempt.
    expect(must(creates[0]).idempotencyKey).toMatch(/.+/);
    expect(must(creates[0]).params).toEqual({ projectId: 'prj-test0001', scenarioId: SCENARIO_ID });
    // The 201 loaded the new version: nothing unsaved, the URL names v000002 through the state.
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    // The parent version fake is unchanged, and nothing but GET and POST was sent.
    expect(JSON.stringify(parent)).toBe(parentSnapshot);
    const methods = new Map(
      Object.values(editorEndpoints).flatMap((g) =>
        Object.values(g as Record<string, { id: string; method: string }>).map(
          (e) => [e.id, e.method] as const,
        ),
      ),
    );
    for (const call of view.api.calls) expect(['GET', 'POST']).toContain(methods.get(call.id));
    expect(view.api.calls.filter((c) => methods.get(c.id) === 'POST').map((c) => c.id)).toEqual([
      'versions.create',
    ]);
  });
});
