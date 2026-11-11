// Task 8.4: every EditorRoute form parses; an invalid value gives the picker; editorLog drops extras.
import { describe, expect, it } from 'vitest';
import { editorLog } from './editor-log';
import { parseEditorRoute } from './route-params';

describe('Feature: 2d-editor route parsing (Requirements 1.1, 25.1)', () => {
  it('a scenario opens Version mode at its head', () => {
    expect(parseEditorRoute('scenarioId=scn-abc123')).toEqual({
      mode: 'version',
      scenarioId: 'scn-abc123',
    });
  });

  it('a scenario with a version and an area keeps all three', () => {
    expect(parseEditorRoute('scenarioId=scn-abc123&versionId=v000002&areaId=area-x1')).toEqual({
      mode: 'version',
      scenarioId: 'scn-abc123',
      versionId: 'v000002',
      areaId: 'area-x1',
    });
  });

  it('an area without a scenario opens Area_Mode', () => {
    expect(parseEditorRoute('areaId=area-x1')).toEqual({ mode: 'area', areaId: 'area-x1' });
    expect(parseEditorRoute('areaId=area-x1&view=studyArea')).toEqual({
      mode: 'area',
      areaId: 'area-x1',
      view: 'studyArea',
    });
  });

  it('no parameters give the scenario picker', () => {
    expect(parseEditorRoute('')).toEqual({ mode: 'picker' });
  });

  it.each([
    'scenarioId=nope',
    'scenarioId=scn-abc123&versionId=v0',
    'scenarioId=scn-abc123&versionId=v000000',
    'areaId=scn-abc123',
    'scenarioId=scn-abc123&view=zones',
    'versionId=v000001',
  ])('an invalid value gives the picker: %s', (query) => {
    expect(parseEditorRoute(query)).toEqual({ mode: 'picker' });
  });
});

describe('Feature: 2d-editor log type (Requirement 13.4)', () => {
  it('keeps the closed key set', () => {
    expect(
      editorLog({ event: 'editor.edit', projectId: 'prj-a', operationCount: 3, issueCodes: ['X'] }),
    ).toEqual({
      level: 'info',
      event: 'editor.edit',
      projectId: 'prj-a',
      operationCount: 3,
      issueCodes: ['X'],
    });
  });

  it('drops an extra key passed through a cast', () => {
    const entry = { event: 'e', patchSet: { operations: [] }, url: 'https://x', name: 'Mine' };
    const out = editorLog(entry);
    expect(Object.keys(out).sort()).toEqual(['event', 'level']);
  });
});
