// Requirement 26.1 and 26.2 in the reducer: the geometry presign is part of the load, an absent
// artifact (NOT_FOUND) finishes the load with the simplified view, and a geometry of another
// network revision is a mismatch.
import { describe, expect, it } from 'vitest';
import {
  FEATURE_INDEX_STUB,
  PROJECT_ID,
  SCENARIO_ID,
  drive,
  fail,
  loadedState,
  ok,
  scenario,
  scenarioVersion,
  smallRoads,
  studyArea,
  testEnv,
  emptyPatchSet,
} from '../testing/fixtures';
import { smallGeometry } from '../testing/geometry';
import { indexOf } from '@simtj/scenario-engine/testing';
import { initialEditorState } from './editor-state';
import { parseEditorRoute } from './route-params';

const route = parseEditorRoute(`scenarioId=${SCENARIO_ID}`);

describe('Feature: 2d-editor load with the SUMO geometry (Requirements 26.1, 26.2)', () => {
  it('requests the networkGeometry role through the artifacts endpoint with the other network roles', () => {
    const env = testEnv();
    const started = drive(initialEditorState(PROJECT_ID, route), env, [
      { type: 'loadRequested', route, projectId: PROJECT_ID },
    ]);
    const token = started.state.loadToken;
    const afterArea = drive(started.state, env, [
      { type: 'apiResult', tag: 'scenario', token, result: ok(scenario()) },
      { type: 'apiResult', tag: 'version', token, result: ok(scenarioVersion()) },
      { type: 'apiResult', tag: 'area', token, result: ok(studyArea()) },
    ]);
    const request = afterArea.effects.find(
      (e) => e.kind === 'api' && e.tag === 'presign.networkGeometry',
    );
    expect(request).toMatchObject({
      endpoint: 'network.artifact',
      params: {
        projectId: PROJECT_ID,
        networkRevisionId: 'net-unit-0001',
        role: 'networkGeometry',
      },
    });
  });

  it('a loaded geometry is kept in the area context', () => {
    const geometry = smallGeometry();
    const state = loadedState(testEnv(), { geometry });
    expect(state.load.kind).toBe('ready');
    expect(state.area?.geometry).toEqual(geometry);
  });

  it('an absent artifact finishes the load with geometry null (the simplified view)', () => {
    const state = loadedState(testEnv());
    expect(state.load.kind).toBe('ready');
    expect(state.area?.geometry).toBeNull();
  });

  it('a presign NOT_FOUND for the geometry means absent, and the load still completes', () => {
    const env = testEnv();
    const started = drive(initialEditorState(PROJECT_ID, route), env, [
      { type: 'loadRequested', route, projectId: PROJECT_ID },
    ]);
    const token = started.state.loadToken;
    const roads = smallRoads();
    const out = drive(started.state, env, [
      { type: 'apiResult', tag: 'scenario', token, result: ok(scenario()) },
      { type: 'apiResult', tag: 'version', token, result: ok(scenarioVersion()) },
      { type: 'apiResult', tag: 'area', token, result: ok(studyArea()) },
      {
        type: 'apiResult',
        tag: 'presign.networkGeometry',
        token,
        result: fail('NOT_FOUND', { status: 404 }),
      },
      { type: 'artifactResult', role: 'roads', token, outcome: { ok: true, value: roads } },
      {
        type: 'artifactResult',
        role: 'networkIdIndex',
        token,
        outcome: { ok: true, value: indexOf(roads) },
      },
      {
        type: 'artifactResult',
        role: 'featureIndex',
        token,
        outcome: { ok: true, value: FEATURE_INDEX_STUB },
      },
      {
        type: 'artifactResult',
        role: 'interventions',
        token,
        outcome: { ok: true, value: emptyPatchSet() },
      },
    ]);
    expect(out.state.load.kind).toBe('ready');
    expect(out.state.area?.geometry).toBeNull();
  });

  it('another presign failure for the geometry fails the load, with Try again', () => {
    const env = testEnv();
    const started = drive(initialEditorState(PROJECT_ID, route), env, [
      { type: 'loadRequested', route, projectId: PROJECT_ID },
    ]);
    const token = started.state.loadToken;
    const out = drive(started.state, env, [
      { type: 'apiResult', tag: 'scenario', token, result: ok(scenario()) },
      { type: 'apiResult', tag: 'version', token, result: ok(scenarioVersion()) },
      { type: 'apiResult', tag: 'area', token, result: ok(studyArea()) },
      {
        type: 'apiResult',
        tag: 'presign.networkGeometry',
        token,
        result: fail('SERVICE_UNAVAILABLE', { status: 503, retryable: true }),
      },
    ]);
    expect(out.state.load.kind).toBe('error');
  });

  it('a geometry of another network revision is a revision mismatch', () => {
    const state = loadedState(testEnv(), { geometry: smallGeometry('net-other-0002') });
    expect(state.load.kind).toBe('mismatch');
    expect(state.area).toBeNull();
  });

  it('a geometry that is not a document the contract accepts never reaches the reducer as ready', () => {
    const env = testEnv();
    const started = drive(initialEditorState(PROJECT_ID, route), env, [
      { type: 'loadRequested', route, projectId: PROJECT_ID },
    ]);
    const token = started.state.loadToken;
    const out = drive(started.state, env, [
      { type: 'apiResult', tag: 'scenario', token, result: ok(scenario()) },
      { type: 'apiResult', tag: 'version', token, result: ok(scenarioVersion()) },
      { type: 'apiResult', tag: 'area', token, result: ok(studyArea()) },
      {
        type: 'artifactResult',
        role: 'networkGeometry',
        token,
        outcome: {
          ok: false,
          error: {
            envelope: {
              code: 'VALIDATION_ERROR',
              message: 'x',
              correlationId: 'c',
              retryable: false,
            },
            status: null,
            source: 'client',
          },
        },
      },
    ]);
    expect(out.state.load.kind).toBe('invalid');
  });
});
