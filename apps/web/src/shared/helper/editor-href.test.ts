// @vitest-environment node
// The editor link of a Spín card. src/shared may not import the editor, so these tests pin the
// shape the editor's `editorVersionHref` writes and its `parseEditorRoute` reads
// (`features/editor/helper/proposal-port-logic.ts`, `features/editor/session/route-params.ts`).
import { ID_PATTERNS, VersionIdSchema } from '@simtj/contracts';
import {
  areaIdArbitrary,
  projectIdArbitrary,
  scenarioIdArbitrary,
  versionIdArbitrary,
} from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { editorScenarioVersionHref } from './editor-href';

const BASE = 'https://app.example';

describe('editorScenarioVersionHref', () => {
  it('writes the editor path with scenarioId then versionId', () => {
    expect(editorScenarioVersionHref('prj-1', 'scn-001', 'v000003')).toBe(
      '/projects/prj-1/editor?scenarioId=scn-001&versionId=v000003',
    );
  });

  it('adds areaId last when given', () => {
    expect(editorScenarioVersionHref('prj-1', 'scn-001', 'v000003', 'area-z')).toBe(
      '/projects/prj-1/editor?scenarioId=scn-001&versionId=v000003&areaId=area-z',
    );
  });

  it('encodes a value that is not a valid ID instead of breaking the path or query', () => {
    const href = editorScenarioVersionHref('a/b?c', 'x&y=z', 'v#1');
    const url = new URL(href, BASE);
    expect(url.pathname).toBe('/projects/a%2Fb%3Fc/editor');
    expect(url.searchParams.get('scenarioId')).toBe('x&y=z');
    expect(url.searchParams.get('versionId')).toBe('v#1');
    expect(url.hash).toBe('');
  });

  it('round-trips any valid IDs through the query the editor parses (property)', () => {
    fc.assert(
      fc.property(
        projectIdArbitrary,
        scenarioIdArbitrary,
        versionIdArbitrary,
        fc.option(areaIdArbitrary, { nil: undefined }),
        (projectId, scenarioId, versionId, areaId) => {
          const href = editorScenarioVersionHref(projectId, scenarioId, versionId, areaId);
          expect(href.startsWith('/')).toBe(true);
          const url = new URL(href, BASE);
          expect(url.origin).toBe(BASE);
          expect(url.pathname).toBe(`/projects/${projectId}/editor`);
          const params = url.searchParams;
          expect(params.get('scenarioId')).toBe(scenarioId);
          expect(params.get('versionId')).toBe(versionId);
          expect(params.get('areaId')).toBe(areaId ?? null);
          expect([...params.keys()]).toEqual(
            areaId === undefined
              ? ['scenarioId', 'versionId']
              : ['scenarioId', 'versionId', 'areaId'],
          );
          // The checks `parseEditorRoute` applies before it opens Version mode.
          expect(ID_PATTERNS.scn.test(params.get('scenarioId') ?? '')).toBe(true);
          expect(VersionIdSchema.safeParse(params.get('versionId')).success).toBe(true);
          if (areaId !== undefined) expect(ID_PATTERNS.area.test(areaId)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});
