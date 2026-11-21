// Fixture boundary test: the editor's load, selection, edit, validation and save request over the
// committed Zona Río reference artifacts (fixtures/zona-rio/reference, read-only). No network.
import { must } from '../testing/fixtures';
import { readFileSync } from 'node:fs';
import { CURRENT_SCHEMA_VERSION, parseContract } from '@simtj/contracts';
import { RoadsFeatureCollectionSchema, lookupFeature } from '@simtj/geospatial';
import { describe, expect, it } from 'vitest';
import { clickToEvent } from '../map/interactions';
import {
  FEATURE_INDEX_STUB,
  drive,
  ok,
  scenario,
  scenarioVersion,
  studyArea,
  testEnv,
} from '../testing/fixtures';
import { featureListEntries, initialEditorState } from './editor-state';
import { isValidSaveRequest } from './reduce';
import { parseEditorRoute } from './route-params';

const DIR = `${process.cwd()}/../../fixtures/zona-rio/reference`;
const read = (name: string): unknown =>
  JSON.parse(readFileSync(`${DIR}/${name}`, 'utf8')) as unknown;

const roads = RoadsFeatureCollectionSchema.parse(read('roads.geojson'));
const indexParsed = parseContract('NetworkIdIndex', read('network-id-index.json'));
const featureIndexParsed = parseContract('FeatureIndex', read('feature-index.json'));
const NET = roads.networkRevisionId;

function loadZonaRio() {
  if (!indexParsed.ok || !featureIndexParsed.ok) throw new Error('fixture does not parse');
  const env = testEnv();
  const route = parseEditorRoute('scenarioId=scn-test0001');
  const started = drive(initialEditorState('prj-test0001', route), env, [
    { type: 'loadRequested', route, projectId: 'prj-test0001' },
  ]);
  const token = started.state.loadToken;
  const patch = {
    schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
    baseNetworkRevisionId: NET,
    operations: [],
  };
  const done = drive(started.state, env, [
    { type: 'apiResult', tag: 'scenario', token, result: ok(scenario('v000001', NET)) },
    { type: 'apiResult', tag: 'version', token, result: ok(scenarioVersion('v000001', 0, NET)) },
    { type: 'apiResult', tag: 'area', token, result: ok(studyArea({ networkRevisionId: NET })) },
    { type: 'artifactResult', role: 'roads', token, outcome: { ok: true, value: roads } },
    {
      type: 'artifactResult',
      role: 'networkIdIndex',
      token,
      outcome: { ok: true, value: indexParsed.value },
    },
    {
      type: 'artifactResult',
      role: 'networkGeometry',
      token,
      outcome: { ok: true, value: null },
    },
    {
      type: 'artifactResult',
      role: 'featureIndex',
      token,
      outcome: { ok: true, value: featureIndexParsed.value },
    },
    { type: 'artifactResult', role: 'interventions', token, outcome: { ok: true, value: patch } },
  ]);
  return { env, state: done.state };
}

describe('Feature: 2d-editor over the Zona Río reference artifacts', () => {
  it('the committed artifacts parse with the contracts the editor uses', () => {
    expect(indexParsed.ok).toBe(true);
    expect(featureIndexParsed.ok).toBe(true);
    expect(FEATURE_INDEX_STUB.networkRevisionId).not.toBe(NET);
  });

  it('loads to a ready, valid, clean state with a feature list of canonical in-area road segments', () => {
    const { state } = loadZonaRio();
    expect(state.load).toEqual({ kind: 'ready' });
    expect(state.validation).toEqual({ valid: true, issues: [], truncated: false });
    const ctx = must(state.area).context;
    const entries = featureListEntries(roads, ctx, '');
    expect(entries.length).toBeGreaterThan(100);
    for (const entry of entries.filter((e) => e.kind === 'edge')) {
      const info = must(ctx.edges.get(entry.id));
      expect(info.inStudyArea && info.canonicalEdgeId === entry.id).toBe(true);
    }
  });

  it('a click on an edge resolves to a select event on that edge; a click outside the index is ignored', () => {
    if (!featureIndexParsed.ok) throw new Error('fixture');
    const edge = must(featureIndexParsed.value.edges.find((e) => e.coordinates.length >= 2));
    const [a, b] = [must(edge.coordinates[0]), must(edge.coordinates[1])];
    const mid = { lng: (a[0] + b[0]) / 2, lat: (a[1] + b[1]) / 2 };
    const direct = lookupFeature(featureIndexParsed.value, [mid.lng, mid.lat], 15);
    expect(direct.ok && direct.match !== null).toBe(true);
    const event = clickToEvent(featureIndexParsed.value, NET, mid);
    expect(event).toMatchObject({ type: 'select' });
    expect(clickToEvent(featureIndexParsed.value, 'net-other-0002', mid)).toEqual({
      type: 'networkMismatchOnClick',
    });
    const far = {
      lng: featureIndexParsed.value.bboxWgs84[0] - 0.2,
      lat: featureIndexParsed.value.bboxWgs84[1] - 0.2,
    };
    // A point outside the index bbox is a lookup error, not a miss: the click is ignored.
    expect(clickToEvent(featureIndexParsed.value, NET, far)).toBeNull();
  });

  it('a signal timing edit validates and the save request is a schema-valid contract', () => {
    const { env, state } = loadZonaRio();
    const edited = drive(state, env, [
      {
        type: 'edit',
        action: {
          kind: 'setSignalPhase',
          junctionId: '282877573',
          phaseId: 'phase-0',
          durationSeconds: 85,
        },
      },
    ]);
    expect(edited.state.validation?.valid).toBe(true);
    const saved = drive(edited.state, env, [{ type: 'saveRequested' }]);
    const request = saved.effects.find((e) => e.kind === 'api' && e.tag === 'save') as {
      body: unknown;
    };
    expect(request).toBeDefined();
    expect(isValidSaveRequest(request.body)).toBe(true);
  });

  it('a direction edit on a twin pair adds the TRIPS_MAY_REROUTE warning, which does not block saving', () => {
    const { env, state } = loadZonaRio();
    const pair = must(
      [...must(state.area).context.edges.values()].find(
        (e) => e.twinEdgeId !== null && e.canonicalEdgeId === e.edgeId && e.inStudyArea,
      ),
    );
    const edited = drive(state, env, [
      {
        type: 'edit',
        action: { kind: 'setDirection', edgeId: pair.edgeId, direction: 'ONE_WAY_FORWARD' },
      },
    ]);
    const codes = must(edited.state.validation).issues.map((i) => i.code);
    expect(codes).toContain('TRIPS_MAY_REROUTE');
    // Warnings never disable the save: only ERROR issues do (12.5).
    const errors = must(edited.state.validation).issues.filter((i) => i.severity === 'ERROR');
    expect(must(edited.state.validation).valid).toBe(errors.length === 0);
  });
});
