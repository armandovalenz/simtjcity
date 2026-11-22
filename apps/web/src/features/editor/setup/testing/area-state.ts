// Test-only: an Area_Mode EditorState with the zone set read, built by driving main's reducer with
// the same scripted answers `session/reduce-default-demand.test.ts` uses. Labeled fakes, no network.
import { indexOf } from '@simtj/scenario-engine/testing';
import {
  AREA_ID,
  FEATURE_INDEX_STUB,
  NET_ID,
  PROJECT_ID,
  drive,
  ok,
  smallRoads,
  smallZoneSet,
  studyArea,
  zoneManifest,
  zonePointer,
} from '../../testing/fixtures';
import { initialEditorState, type EditorState } from '../../session/editor-state';
import type { ReducerEnv } from '../../session/reduce';
import { parseEditorRoute } from '../../session/route-params';
export function areaWithZones(env: ReducerEnv): EditorState {
  const route = parseEditorRoute(`areaId=${AREA_ID}`);
  const started = drive(initialEditorState(PROJECT_ID, route), env, [
    { type: 'loadRequested', route, projectId: PROJECT_ID },
  ]);
  const token = started.state.loadToken;
  const roads = smallRoads();
  const presign = (role: string): unknown => ({
    role,
    url: `https://s3.example.invalid/${role}`,
    expiresAt: '2026-10-30T20:10:00Z',
  });
  return drive(started.state, env, [
    { type: 'apiResult', tag: 'area', token, result: ok(studyArea({})) },
    { type: 'artifactResult', role: 'roads', token, outcome: { ok: true, value: roads } },
    {
      type: 'artifactResult',
      role: 'networkIdIndex',
      token,
      outcome: { ok: true, value: indexOf(roads) },
    },
    { type: 'artifactResult', role: 'networkGeometry', token, outcome: { ok: true, value: null } },
    {
      type: 'artifactResult',
      role: 'featureIndex',
      token,
      outcome: { ok: true, value: { ...FEATURE_INDEX_STUB, networkRevisionId: NET_ID } },
    },
    {
      type: 'apiResult',
      tag: 'zonePointers',
      token,
      result: ok({ items: [zonePointer()], nextCursor: null }),
    },
    {
      type: 'apiResult',
      tag: 'zoneSet',
      token,
      result: ok({ pointer: zonePointer(), manifest: zoneManifest() }),
    },
    { type: 'apiResult', tag: 'zonePresign', token, result: ok(presign('zonesGeojson')) },
    {
      type: 'artifactResult',
      role: 'zonesGeojson',
      token,
      outcome: { ok: true, value: smallZoneSet() },
    },
  ]).state;
}
