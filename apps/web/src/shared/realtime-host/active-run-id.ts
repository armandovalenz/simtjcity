// Active_Run_Id (Requirements 20.2, 20.3): read from the two route shapes that name a run.
//   /projects/:projectId/runs/:runId/live
//   /projects/:projectId/playback?runId=:runId
// An ID that fails `ID_PATTERNS` counts as none, so no controller starts for a malformed URL.
import { ID_PATTERNS } from '@simtj/contracts';

export type ActiveRun = { projectId: string; runId: string } | null;

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function checked(projectId: string | null, runId: string | null): ActiveRun {
  if (projectId === null || runId === null) return null;
  if (!ID_PATTERNS.prj.test(projectId) || !ID_PATTERNS.run.test(runId)) return null;
  return { projectId, runId };
}

export function activeRunFromLocation(pathname: string, search: string): ActiveRun {
  const live = /^\/projects\/([^/]+)\/runs\/([^/]+)\/live\/?$/.exec(pathname);
  if (live !== null) return checked(decode(live[1] ?? ''), decode(live[2] ?? ''));
  const playback = /^\/projects\/([^/]+)\/playback\/?$/.exec(pathname);
  if (playback !== null) {
    const params = new URLSearchParams(search);
    const all = params.getAll('runId');
    if (all.length !== 1) return null;
    return checked(decode(playback[1] ?? ''), all[0] ?? null);
  }
  return null;
}
