// Link audit of the editor: every path or search string the editor builds resolves to a route that
// exists, with the parameters that route reads. The route patterns below mirror
// `ROUTE_PERMISSION_TABLE` in `src/app/guard/route-permissions.ts` (a feature must not import
// `src/app`); the editor is mounted at `editor`, the live run page at `runs/:runId/live`.
import { matchPath } from 'react-router';
import { describe, expect, it } from 'vitest';
import { versionSearch } from '../panels/ModeIndicator';
import { liveRunPath } from '../run/simulate-rules';
import { parseEditorRoute } from '../session/route-params';
import { openAreaSearch, openScenarioSearch } from './PickerHome';

const LIVE_PATTERN = '/projects/:projectId/runs/:runId/live';

describe('editor link builders', () => {
  it('liveRunPath matches the live run route with both params', () => {
    const match = matchPath(LIVE_PATTERN, liveRunPath('prj-test0001', 'run-01abc'));
    expect(match?.params).toEqual({ projectId: 'prj-test0001', runId: 'run-01abc' });
  });

  it('liveRunPath encodes ids so a hostile id cannot add a path segment', () => {
    expect(matchPath(LIVE_PATTERN, liveRunPath('prj-a', 'run/../x'))?.params.runId).toBe(
      'run/../x',
    );
  });

  it('the picker area link opens Area_Mode on that area', () => {
    expect(parseEditorRoute(openAreaSearch('area-test0001'))).toEqual({
      mode: 'area',
      areaId: 'area-test0001',
    });
  });

  it('the picker scenario link opens Version mode on the head version', () => {
    const scenario = {
      scenarioId: 'scn-test0001',
      headVersionId: 'v000003',
      areaId: 'area-test0001',
    } as Parameters<typeof openScenarioSearch>[0];
    expect(parseEditorRoute(openScenarioSearch(scenario))).toEqual({
      mode: 'version',
      scenarioId: 'scn-test0001',
      versionId: 'v000003',
      areaId: 'area-test0001',
    });
  });

  it('the version switcher link opens that version, with and without an area', () => {
    expect(parseEditorRoute(versionSearch('scn-test0001', 'v000002', 'area-test0001'))).toEqual({
      mode: 'version',
      scenarioId: 'scn-test0001',
      versionId: 'v000002',
      areaId: 'area-test0001',
    });
    expect(parseEditorRoute(versionSearch('scn-test0001', 'v000001'))).toEqual({
      mode: 'version',
      scenarioId: 'scn-test0001',
      versionId: 'v000001',
    });
  });

  it('the "Back to scenarios" link (empty search) and "New study area" resolve to the picker', () => {
    expect(parseEditorRoute('').mode).toBe('picker');
    expect(parseEditorRoute('view=studyArea')).toEqual({ mode: 'picker', view: 'studyArea' });
  });
});
