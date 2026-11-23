// The 2D editor link of the replay. The editor opens the right scenario version only when it gets
// `?scenarioId=&versionId=` (route-params.ts in the editor); without them it shows the scenario
// picker, which is a valid page but not where the viewer came from. The ids come from the run when
// it is known.
export interface EditorLinkRun {
  readonly scenarioId: string;
  readonly scenarioVersionId: string;
}
export function editorHref(projectId: string, run?: EditorLinkRun | null): string {
  const base = `/projects/${encodeURIComponent(projectId)}/editor`;
  if (run === undefined || run === null) return base;
  const query = new URLSearchParams({
    scenarioId: run.scenarioId,
    versionId: run.scenarioVersionId,
  });
  return `${base}?${query.toString()}`;
}
