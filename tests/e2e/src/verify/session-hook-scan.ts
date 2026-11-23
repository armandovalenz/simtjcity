export const SESSION_HOOK_MARKERS = [
  '__simtjSessionHook',
  'installSessionHook',
  'SIMTJ_TEST_BUILD',
  '__SIMTJ_TEST_BUILD__',
  'SIMTJ_E2E_CLIENT_ID',
] as const;

export interface ScannedFile {
  readonly path: string;
  readonly text: string;
}
export interface MarkerHit {
  readonly file: string;
  readonly markers: string[];
}

/** Files that contain at least one marker, each with the markers found (input order kept). */
export function findSessionHookMarkers(files: readonly ScannedFile[], markers: readonly string[] = SESSION_HOOK_MARKERS): MarkerHit[] {
  const hits: MarkerHit[] = [];
  for (const f of files) {
    const found = markers.filter((m) => f.text.includes(m));
    if (found.length > 0) hits.push({ file: f.path, markers: found });
  }
  return hits;
}

export const sessionHookFailure = (hit: MarkerHit): string => `E2E_SESSION_HOOK_IN_BUNDLE: ${hit.file}`;
