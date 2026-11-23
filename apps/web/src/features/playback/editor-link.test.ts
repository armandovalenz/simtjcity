import { describe, expect, it } from 'vitest';
import { editorHref } from './editor-link';

describe('editorHref', () => {
  it('without a run opens the editor of the project (the scenario picker)', () => {
    expect(editorHref('prj-a')).toBe('/projects/prj-a/editor');
    expect(editorHref('prj-a', null)).toBe('/projects/prj-a/editor');
  });
  it('with a run passes the scenario and the version the editor reads', () => {
    const href = editorHref('prj-a', { scenarioId: 'scn-b', scenarioVersionId: 'v000003' });
    expect(href).toBe('/projects/prj-a/editor?scenarioId=scn-b&versionId=v000003');
    const query = new URLSearchParams(href.slice(href.indexOf('?')));
    expect(query.get('scenarioId')).toBe('scn-b');
    expect(query.get('versionId')).toBe('v000003');
  });
});
