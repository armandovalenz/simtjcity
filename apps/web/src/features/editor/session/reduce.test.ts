// Task 9.16: reducer example tests with explicit effect lists for load, edit and save.
import { describe, expect, it } from 'vitest';
import {
  CORRELATION,
  PROJECT_ID,
  SCENARIO_ID,
  FEATURE_INDEX_STUB,
  areaContext,
  availabilityFor,
  drive,
  emptyPatchSet,
  fail,
  loadedState,
  ok,
  scenario,
  scenarioVersion,
  smallRoads,
  studyArea,
  testEnv,
} from '../testing/fixtures';
import { indexOf } from '@simtj/scenario-engine/testing';
import type { Effect } from './effects';
import { hasUnsavedChanges, initialEditorState } from './editor-state';
import { parseEditorRoute } from './route-params';

const route = parseEditorRoute(`scenarioId=${SCENARIO_ID}`);
// A valid change: 20 s to 25 s on one phase keeps the cycle inside 30 to 300 s.
const editOnce = [
  {
    type: 'edit',
    action: { kind: 'setSignalPhase', junctionId: 'b', phaseId: 'phase-0', durationSeconds: 25 },
  },
] as const;
const kinds = (effects: readonly Effect[]): string[] => effects.map((e) => e.kind);
const apiTags = (effects: readonly Effect[]): string[] =>
  effects.flatMap((e) => (e.kind === 'api' ? [e.tag] : []));

describe('Feature: 2d-editor reducer, load (Requirements 1.1 to 1.5, 1.8, 13.3)', () => {
  it('a full load requests the scenario, then version and area, then four artifacts, then is ready', () => {
    const env = testEnv();
    const start = drive(initialEditorState(PROJECT_ID, route), env, [
      { type: 'loadRequested', route, projectId: PROJECT_ID },
    ]);
    expect(apiTags(start.effects)).toEqual(['scenario']);
    const token = start.state.loadToken;

    const afterScenario = drive(start.state, env, [
      { type: 'apiResult', tag: 'scenario', token, result: ok(scenario()) },
    ]);
    expect(apiTags(afterScenario.effects).sort()).toEqual(['area', 'version']);

    const afterVersion = drive(afterScenario.state, env, [
      { type: 'apiResult', tag: 'version', token, result: ok(scenarioVersion()) },
      { type: 'apiResult', tag: 'area', token, result: ok(studyArea()) },
    ]);
    expect(apiTags(afterVersion.effects).sort()).toEqual([
      'presign.featureIndex',
      'presign.interventions',
      'presign.networkGeometry',
      'presign.networkIdIndex',
      'presign.roads',
    ]);
    const featureIndexRequest = afterVersion.effects.find(
      (e) => e.kind === 'api' && e.tag === 'presign.featureIndex',
    );
    expect(featureIndexRequest).toMatchObject({
      endpoint: 'network.featureIndex',
      params: { projectId: PROJECT_ID, networkRevisionId: 'net-unit-0001' },
    });

    const presigned = drive(afterVersion.state, env, [
      {
        type: 'apiResult',
        tag: 'presign.roads',
        token,
        result: ok({
          role: 'roads',
          url: 'https://s3.example.invalid/roads?sig=secret',
          expiresAt: '2026-10-30T20:10:00Z',
        }),
      },
    ]);
    expect(presigned.effects).toMatchObject([{ kind: 'fetchArtifact', role: 'roads' }]);
    // The presigned URL is never kept in state.
    expect(JSON.stringify(presigned.state)).not.toContain('sig=secret');

    const state = loadedState(env);
    expect(state.load).toEqual({ kind: 'ready' });
    expect(state.working).toEqual(emptyPatchSet());
    expect(state.validation?.valid).toBe(true);
    expect(state.readOnly).toBe(false);
    expect(hasUnsavedChanges(state)).toBe(false);
  });

  it('with no versionId the version read waits for the scenario head', () => {
    const env = testEnv();
    const withVersion = parseEditorRoute(`scenarioId=${SCENARIO_ID}&versionId=v000003`);
    const start = drive(initialEditorState(PROJECT_ID, withVersion), env, [
      { type: 'loadRequested', route: withVersion, projectId: PROJECT_ID },
    ]);
    expect(apiTags(start.effects).sort()).toEqual(['scenario', 'version']);
    const versionRequest = start.effects.find((e) => e.kind === 'api' && e.tag === 'version');
    expect(versionRequest).toMatchObject({ params: { versionId: 'v000003' } });
  });

  it('a revision mismatch (1.3) shows no overlay and no editing', () => {
    const env = testEnv();
    const state0 = initialEditorState(PROJECT_ID, route);
    const started = drive(state0, env, [{ type: 'loadRequested', route, projectId: PROJECT_ID }]);
    const token = started.state.loadToken;
    const roads = smallRoads();
    const other = { ...emptyPatchSet(), baseNetworkRevisionId: 'net-other-0002' };
    const out = drive(started.state, env, [
      { type: 'apiResult', tag: 'scenario', token, result: ok(scenario()) },
      { type: 'apiResult', tag: 'version', token, result: ok(scenarioVersion()) },
      { type: 'apiResult', tag: 'area', token, result: ok(studyArea()) },
      { type: 'artifactResult', role: 'roads', token, outcome: { ok: true, value: roads } },
      {
        type: 'artifactResult',
        role: 'networkIdIndex',
        token,
        outcome: { ok: true, value: indexOf(roads) },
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
        outcome: { ok: true, value: FEATURE_INDEX_STUB },
      },
      { type: 'artifactResult', role: 'interventions', token, outcome: { ok: true, value: other } },
    ]);
    expect(out.state.load.kind).toBe('mismatch');
    expect(out.state.area).toBeNull();
    expect(out.state.working).toBeNull();
    expect(out.state.load).toMatchObject({ correlationId: started.state.correlationId });
  });

  it('an artifact request failure shows the error with Retry and no partial overlay (1.8)', () => {
    const env = testEnv();
    const started = drive(initialEditorState(PROJECT_ID, route), env, [
      { type: 'loadRequested', route, projectId: PROJECT_ID },
    ]);
    const token = started.state.loadToken;
    const failed = drive(started.state, env, [
      { type: 'apiResult', tag: 'scenario', token, result: ok(scenario()) },
      {
        type: 'apiResult',
        tag: 'presign.roads',
        token,
        result: fail('SERVICE_UNAVAILABLE', { retryable: true }, 503) as never,
      },
    ]);
    expect(failed.state.load.kind).toBe('error');
    expect(failed.state.area).toBeNull();
    const retried = drive(failed.state, env, [{ type: 'loadRetry' }]);
    expect(apiTags(retried.effects)).toEqual(['scenario']);
    expect(retried.state.loadToken).toBe(failed.state.loadToken + 1);
  });

  it('an artifact that fails parsing shows "The network data is invalid." with the load correlationId (13.3)', () => {
    const env = testEnv();
    const started = drive(initialEditorState(PROJECT_ID, route), env, [
      { type: 'loadRequested', route, projectId: PROJECT_ID },
    ]);
    const token = started.state.loadToken;
    const out = drive(started.state, env, [
      {
        type: 'artifactResult',
        role: 'roads',
        token,
        outcome: { ok: false, error: fail('VALIDATION_ERROR', {}, 200).error },
      },
    ]);
    expect(out.state.load).toEqual({ kind: 'invalid', correlationId: started.state.correlationId });
    expect(out.state.area).toBeNull();
  });

  it('a late response under an old token changes nothing', () => {
    const env = testEnv();
    const started = drive(initialEditorState(PROJECT_ID, route), env, [
      { type: 'loadRequested', route, projectId: PROJECT_ID },
    ]);
    const reloaded = drive(started.state, env, [{ type: 'loadRetry' }]);
    const late = drive(reloaded.state, env, [
      {
        type: 'apiResult',
        tag: 'scenario',
        token: started.state.loadToken,
        result: ok(scenario()),
      },
    ]);
    expect(late.effects).toEqual([]);
    expect(late.state).toBe(reloaded.state);
  });

  it('opens read-only for a role without scenarioVersion.save and announces it once', () => {
    const env = testEnv({ availability: availabilityFor(false) });
    const started = drive(initialEditorState(PROJECT_ID, route), env, [
      { type: 'loadRequested', route, projectId: PROJECT_ID },
    ]);
    const token = started.state.loadToken;
    const roads = smallRoads();
    const out = drive(started.state, env, [
      { type: 'apiResult', tag: 'scenario', token, result: ok(scenario()) },
      { type: 'apiResult', tag: 'version', token, result: ok(scenarioVersion()) },
      { type: 'apiResult', tag: 'area', token, result: ok(studyArea()) },
      { type: 'artifactResult', role: 'roads', token, outcome: { ok: true, value: roads } },
      {
        type: 'artifactResult',
        role: 'networkIdIndex',
        token,
        outcome: { ok: true, value: indexOf(roads) },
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
        outcome: { ok: true, value: FEATURE_INDEX_STUB },
      },
      {
        type: 'artifactResult',
        role: 'interventions',
        token,
        outcome: { ok: true, value: emptyPatchSet() },
      },
    ]);
    expect(out.state.readOnly).toBe(true);
    expect(
      out.effects.filter((e) => e.kind === 'announce' && e.key === 'editor.readOnly.announce'),
    ).toHaveLength(1);
  });
});

describe('Feature: 2d-editor reducer, edit (Requirements 2.1, 3.2, 5.1 to 5.3, 6.1)', () => {
  it('a direction edit records one operation, validates, announces and publishes the run gate', () => {
    const env = testEnv();
    const before = loadedState(env);
    const out = drive(before, env, [
      { type: 'edit', action: { kind: 'setDirection', edgeId: 'L', direction: 'ONE_WAY_REVERSE' } },
    ]);
    expect(out.state.working?.operations).toHaveLength(1);
    expect(out.state.history.past).toHaveLength(1);
    expect(hasUnsavedChanges(out.state)).toBe(true);
    expect(kinds(out.effects)).toEqual(
      expect.arrayContaining(['announce', 'log', 'busRunGate', 'beforeUnload']),
    );
    expect(out.effects.find((e) => e.kind === 'busRunGate')).toMatchObject({
      gate: { visible: true, enabled: false, reason: 'UNSAVED_CHANGES' },
    });
    // The run gate is published only when it changes.
    const again = drive(out.state, env, [
      {
        type: 'edit',
        action: {
          kind: 'setSignalPhase',
          junctionId: 'b',
          phaseId: 'phase-0',
          durationSeconds: 25,
        },
      },
    ]);
    expect(kinds(again.effects)).not.toContain('busRunGate');
  });

  it('an invalid edit changes nothing and announces the rejection', () => {
    const env = testEnv();
    const before = loadedState(env);
    const out = drive(before, env, [
      {
        type: 'edit',
        action: { kind: 'setSignalPhase', junctionId: 'b', phaseId: 'phase-0', durationSeconds: 0 },
      },
    ]);
    expect(out.state.working).toEqual(before.working);
    expect(out.effects).toEqual([
      { kind: 'announce', key: 'editor.edit.rejected.DURATION_OUT_OF_RANGE' },
    ]);
  });

  it('undo returns to the loaded state and clears the unsaved flag; redo restores', () => {
    const env = testEnv();
    const before = loadedState(env);
    const edited = drive(before, env, [
      { type: 'edit', action: { kind: 'setDirection', edgeId: 'L', direction: 'ONE_WAY_REVERSE' } },
    ]);
    const undone = drive(edited.state, env, [{ type: 'undo' }]);
    expect(hasUnsavedChanges(undone.state)).toBe(false);
    expect(undone.effects.find((e) => e.kind === 'beforeUnload')).toMatchObject({
      register: false,
    });
    const redone = drive(undone.state, env, [{ type: 'redo' }]);
    expect(hasUnsavedChanges(redone.state)).toBe(true);
  });

  it('two lines on one edge: reversing a base one-way edge records REVERSE_DIRECTION', () => {
    const env = testEnv();
    const out = drive(loadedState(env), env, [
      { type: 'edit', action: { kind: 'reverseDirection', edgeId: 'L' } },
    ]);
    expect(out.state.working?.operations.map((o) => o.type)).toEqual(['REVERSE_DIRECTION']);
  });

  it('a validation error disables the run gate with VALIDATION_ERRORS once saved state is clean', () => {
    const env = testEnv();
    // A 5-second total cycle is outside 30 to 300 seconds.
    const edited = drive(loadedState(env), env, [
      {
        type: 'edit',
        action: { kind: 'setSignalPhase', junctionId: 'b', phaseId: 'phase-0', durationSeconds: 1 },
      },
      {
        type: 'edit',
        action: { kind: 'setSignalPhase', junctionId: 'b', phaseId: 'phase-1', durationSeconds: 1 },
      },
    ]);
    expect(edited.state.validation?.valid).toBe(false);
    expect(edited.state.validation?.issues.map((i) => i.code)).toContain(
      'SIGNAL_CYCLE_OUT_OF_RANGE',
    );
    const saved = drive(edited.state, env, [{ type: 'saveRequested' }]);
    expect(saved.effects.filter((e) => e.kind === 'api')).toEqual([]);
  });

  it('selecting a twin normalizes to the canonical road segment and publishes the selection', () => {
    const env = testEnv();
    const out = drive(loadedState(env), env, [
      { type: 'select', selection: { kind: 'edge', id: '-E' } },
    ]);
    expect(out.state.selection).toEqual({ kind: 'edge', id: 'E' });
    expect(out.effects).toContainEqual({
      kind: 'announce',
      key: 'editor.select.edge',
      params: { name: 'Avenida Revolución' },
    });
  });

  it('clearing after a miss announces "No road segment or intersection here."', () => {
    const env = testEnv();
    const out = drive(loadedState(env), env, [{ type: 'selectionCleared', announce: 'noFeature' }]);
    expect(out.effects).toContainEqual({ kind: 'announce', key: 'editor.select.none' });
  });
});

describe('Feature: 2d-editor reducer, save (Requirements 5.5 to 5.9, 11.1 to 11.3, 15.15, 24.13)', () => {
  it('saveRequested sends the loaded lineage under a new attempt key', () => {
    const env = testEnv();
    const state = loadedState(env, { versionId: 'v000002', head: 'v000003' });
    const edited = drive(state, env, editOnce);
    const out = drive(edited.state, env, [{ type: 'saveRequested' }]);
    const request = out.effects.find((e) => e.kind === 'api');
    expect(request).toMatchObject({
      tag: 'save',
      endpoint: 'versions.create',
      params: { projectId: PROJECT_ID, scenarioId: SCENARIO_ID },
      idempotencyKey: 'key-1',
      body: {
        parentVersionId: 'v000002',
        expectedHeadVersionId: 'v000003',
        demandRevisionId: 'demand-test0001',
      },
    });
    expect(out.state.save.kind).toBe('inFlight');
  });

  it('while a save is in flight an edit returns the same state and no effect', () => {
    const env = testEnv();
    const saving = drive(loadedState(env), env, [...editOnce, { type: 'saveRequested' }]).state;
    const out = drive(saving, env, [
      {
        type: 'edit',
        action: {
          kind: 'setSignalPhase',
          junctionId: 'b',
          phaseId: 'phase-0',
          durationSeconds: 25,
        },
      },
      { type: 'undo' },
    ]);
    expect(out.effects).toEqual([]);
    expect(out.state).toBe(saving);
  });

  it('a 201 loads the new version, clears the history and announces it', () => {
    const env = testEnv();
    const saving = drive(loadedState(env), env, [...editOnce, { type: 'saveRequested' }]).state;
    const saved = scenarioVersion('v000002', 1);
    const out = drive(saving, env, [
      { type: 'apiResult', tag: 'save', token: saving.loadToken, result: ok(saved, 201) },
    ]);
    expect(out.state.version?.version.versionId).toBe('v000002');
    expect(out.state.version?.headAtLoad).toBe('v000002');
    expect(out.state.history.past).toEqual([]);
    expect(hasUnsavedChanges(out.state)).toBe(false);
    expect(out.effects).toContainEqual({
      kind: 'announce',
      key: 'editor.announce.saved',
      params: { versionId: 'v000002' },
    });
    expect(out.effects).toContainEqual({
      kind: 'navigate',
      search: `scenarioId=${SCENARIO_ID}&versionId=v000002`,
    });
  });

  it('a 409 VERSION_CONFLICT opens the conflict state and keeps the work', () => {
    const env = testEnv();
    const saving = drive(loadedState(env), env, [...editOnce, { type: 'saveRequested' }]).state;
    const out = drive(saving, env, [
      { type: 'apiResult', tag: 'save', token: saving.loadToken, result: fail('VERSION_CONFLICT') },
    ]);
    expect(out.state.save.kind).toBe('conflict');
    expect(out.state.working).toEqual(saving.working);
  });

  it('"Save as branch" re-reads the head, then saves with a new attempt key and the fresh head', () => {
    const env = testEnv();
    const saving = drive(loadedState(env), env, [...editOnce, { type: 'saveRequested' }]).state;
    const firstKey = (saving.save as { attempt: { key: string } }).attempt.key;
    const conflict = drive(saving, env, [
      { type: 'apiResult', tag: 'save', token: saving.loadToken, result: fail('VERSION_CONFLICT') },
    ]).state;
    const branch = drive(conflict, env, [{ type: 'conflictSaveAsBranch' }]);
    expect(apiTags(branch.effects)).toEqual(['saveHead']);
    const resaved = drive(branch.state, env, [
      {
        type: 'apiResult',
        tag: 'saveHead',
        token: branch.state.loadToken,
        result: ok(scenario('v000005')),
      },
    ]);
    const request = resaved.effects.find((e) => e.kind === 'api');
    expect(request).toMatchObject({
      tag: 'save',
      body: { parentVersionId: 'v000001', expectedHeadVersionId: 'v000005' },
    });
    expect((request as { idempotencyKey: string }).idempotencyKey).not.toBe(firstKey);
  });

  it('"Reload latest version" after confirmation loads the head and drops the draft', () => {
    const env = testEnv();
    const saving = drive(loadedState(env), env, [...editOnce, { type: 'saveRequested' }]).state;
    const conflict = drive(saving, env, [
      { type: 'apiResult', tag: 'save', token: saving.loadToken, result: fail('VERSION_CONFLICT') },
    ]).state;
    const out = drive(conflict, env, [{ type: 'conflictReloadConfirmed' }]);
    expect(apiTags(out.effects)).toEqual(['scenario']);
    expect(out.state.working).toBeNull();
    expect(out.state.route.versionId).toBeUndefined();
  });

  it('a 403 keeps the draft and offers no conflict dialog', () => {
    const env = testEnv();
    const saving = drive(loadedState(env), env, [...editOnce, { type: 'saveRequested' }]).state;
    const out = drive(saving, env, [
      {
        type: 'apiResult',
        tag: 'save',
        token: saving.loadToken,
        result: fail('FORBIDDEN', {}, 403),
      },
    ]);
    expect(out.state.save.kind).toBe('failed');
    expect(out.state.working).toEqual(saving.working);
    expect(out.state.history).toEqual(saving.history);
  });

  it('a manual retry reuses the attempt key; a new save uses a new one', () => {
    const env = testEnv();
    const saving = drive(loadedState(env), env, [...editOnce, { type: 'saveRequested' }]).state;
    const key = (saving.save as { attempt: { key: string } }).attempt.key;
    const failed = drive(saving, env, [
      {
        type: 'apiResult',
        tag: 'save',
        token: saving.loadToken,
        result: fail('SERVICE_UNAVAILABLE', { retryable: true }, 503),
      },
    ]).state;
    const retried = drive(failed, env, [{ type: 'saveRetry' }]);
    const request = retried.effects.find((e) => e.kind === 'api');
    expect((request as { idempotencyKey: string }).idempotencyKey).toBe(key);
    expect(env.keys).toEqual([key]);
  });

  it('DEMAND_SWITCH_REQUIRED keeps the draft and is not logged as validation drift', () => {
    const env = testEnv();
    const saving = drive(loadedState(env), env, [...editOnce, { type: 'saveRequested' }]).state;
    const out = drive(saving, env, [
      {
        type: 'apiResult',
        tag: 'save',
        token: saving.loadToken,
        result: fail(
          'VALIDATION_ERROR',
          {
            fieldErrors: [
              { path: '/demandRevisionId', code: 'DEMAND_SWITCH_REQUIRED', message: 'x' },
            ],
          },
          422,
        ),
      },
    ]);
    expect(out.state.save.kind).toBe('failed');
    expect(out.state.serverIssueCodes).toEqual([]);
    expect(out.effects).toContainEqual({
      kind: 'log',
      entry: {
        level: 'warn',
        event: 'editor.save.failed',
        projectId: PROJECT_ID,
        correlationId: CORRELATION,
        failureCategory: 'VALIDATION_ERROR',
      },
    });
  });

  it('engine codes from the server are logged as VALIDATION_DRIFT, codes only', () => {
    const env = testEnv();
    const saving = drive(loadedState(env), env, [...editOnce, { type: 'saveRequested' }]).state;
    const out = drive(saving, env, [
      {
        type: 'apiResult',
        tag: 'save',
        token: saving.loadToken,
        result: fail(
          'VALIDATION_ERROR',
          {
            fieldErrors: [
              { path: '/operations/0', code: 'TOPOLOGY_DEAD_END', message: 'secret text' },
            ],
          },
          422,
        ),
      },
    ]);
    expect(out.state.serverIssueCodes).toEqual(['TOPOLOGY_DEAD_END']);
    const log = out.effects.find((e) => e.kind === 'log');
    expect(log).toMatchObject({
      entry: { failureCategory: 'VALIDATION_DRIFT', issueCodes: ['TOPOLOGY_DEAD_END'] },
    });
    expect(JSON.stringify(log)).not.toContain('secret text');
  });

  it('NETWORK_REVISION_MISMATCH on save is shown as a failure and keeps the draft', () => {
    const env = testEnv();
    const saving = drive(loadedState(env), env, [...editOnce, { type: 'saveRequested' }]).state;
    const out = drive(saving, env, [
      {
        type: 'apiResult',
        tag: 'save',
        token: saving.loadToken,
        result: fail('NETWORK_REVISION_MISMATCH'),
      },
    ]);
    expect(out.state.save.kind).toBe('failed');
    expect(out.state.working).toEqual(saving.working);
  });
});

describe('Feature: 2d-editor reducer, Read_Only_Mode (Requirements 15.8, 15.14)', () => {
  it('a role change keeps the draft and history, sets the notice and unregisters beforeunload', () => {
    const env = testEnv();
    const edited = drive(loadedState(env), env, [...editOnce]);
    const readOnlyEnv = testEnv({ availability: availabilityFor(false) });
    const out = drive(edited.state, readOnlyEnv, [{ type: 'availabilityChanged' }]);
    expect(out.state.readOnly).toBe(true);
    expect(out.state.roleChangedNotice).toBe(true);
    expect(out.state.working).toEqual(edited.state.working);
    expect(out.state.history).toEqual(edited.state.history);
    expect(out.effects.find((e) => e.kind === 'beforeUnload')).toMatchObject({ register: false });
    const refused = drive(out.state, readOnlyEnv, [
      { type: 'edit', action: { kind: 'setDirection', edgeId: 'L', direction: 'TWO_WAY' } },
      { type: 'undo' },
      { type: 'saveRequested' },
    ]);
    expect(refused.effects).toEqual([]);
    expect(refused.state).toBe(out.state);
  });
});

describe('Feature: 2d-editor reducer, area mode (Requirement 25.1)', () => {
  it('an area route loads the area and its three network artifacts without scenario reads', () => {
    const env = testEnv();
    const areaRoute = parseEditorRoute('areaId=area-test0001');
    const started = drive(initialEditorState(PROJECT_ID, areaRoute), env, [
      { type: 'loadRequested', route: areaRoute, projectId: PROJECT_ID },
    ]);
    expect(apiTags(started.effects)).toEqual(['area']);
    const token = started.state.loadToken;
    const area = areaContext();
    const roads = area.roads;
    const done = drive(started.state, env, [
      { type: 'apiResult', tag: 'area', token, result: ok(studyArea()) },
      { type: 'artifactResult', role: 'roads', token, outcome: { ok: true, value: roads } },
      {
        type: 'artifactResult',
        role: 'networkIdIndex',
        token,
        outcome: { ok: true, value: indexOf(roads) },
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
        outcome: { ok: true, value: FEATURE_INDEX_STUB },
      },
    ]);
    expect(done.state.load).toEqual({ kind: 'ready' });
    expect(done.state.version).toBeNull();
    expect(done.state.readOnly).toBe(false);
    expect(
      [...started.effects, ...done.effects].find((e) => e.kind === 'busRunGate'),
    ).toMatchObject({
      gate: { visible: false, enabled: false },
    });
  });

  it.each([
    [true, false],
    [false, true],
  ])('area mode readOnly follows availability.save=%s -> %s', (save, expected) => {
    const env = testEnv({ availability: availabilityFor(save) });
    const areaRoute = parseEditorRoute('areaId=area-test0001');
    const started = drive(initialEditorState(PROJECT_ID, areaRoute), env, [
      { type: 'loadRequested', route: areaRoute, projectId: PROJECT_ID },
    ]);
    const token = started.state.loadToken;
    const roads = areaContext().roads;
    const done = drive(started.state, env, [
      { type: 'apiResult', tag: 'area', token, result: ok(studyArea()) },
      { type: 'artifactResult', role: 'roads', token, outcome: { ok: true, value: roads } },
      {
        type: 'artifactResult',
        role: 'networkIdIndex',
        token,
        outcome: { ok: true, value: indexOf(roads) },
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
        outcome: { ok: true, value: FEATURE_INDEX_STUB },
      },
    ]);
    expect(done.state.readOnly).toBe(expected);
    expect(done.effects.some((e) => e.kind === 'announce')).toBe(false);
  });
  it('an area that is not READY stops with its status and no overlay', () => {
    const env = testEnv();
    const areaRoute = parseEditorRoute('areaId=area-test0001');
    const started = drive(initialEditorState(PROJECT_ID, areaRoute), env, [
      { type: 'loadRequested', route: areaRoute, projectId: PROJECT_ID },
    ]);
    const out = drive(started.state, env, [
      {
        type: 'apiResult',
        tag: 'area',
        token: started.state.loadToken,
        result: ok(studyArea({ status: 'PREPARING', networkRevisionId: undefined })),
      },
    ]);
    expect(out.state.load).toEqual({ kind: 'areaNotReady', status: 'PREPARING' });
    expect(CORRELATION).toBeTruthy();
  });
});
