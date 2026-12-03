// The in-app path that opens one scenario version in the editor. src/shared may not import the
// editor, so this repeats the shape of `editorVersionHref` in
// `features/editor/helper/proposal-port-logic.ts`, which the editor's `parseEditorRoute` reads:
// `/projects/{projectId}/editor?scenarioId=..&versionId=..[&areaId=..]`. `editor-href.test.ts`
// pins the shape with examples and a round-trip property; change both files together.

/** Path of the editor route (`ROUTE_PERMISSION_TABLE.editor.path` in src/app). */
const EDITOR_PATH = '/projects/:projectId/editor';

export function editorScenarioVersionHref(
  projectId: string,
  scenarioId: string,
  versionId: string,
  areaId?: string,
): string {
  const params = new URLSearchParams({ scenarioId, versionId });
  if (areaId !== undefined) params.set('areaId', areaId);
  return `${EDITOR_PATH.replace(':projectId', encodeURIComponent(projectId))}?${params.toString()}`;
}
