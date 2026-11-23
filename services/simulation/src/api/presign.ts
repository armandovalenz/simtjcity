import type { ResultManifest } from '@simtj/contracts';

/**
 * Property 30: only keys that the manifest lists (`metricsKey`, `trajectoryKeys`, `edgeMetricsKey`,
 * `signalStateKeys`) and that start with the run's Output_Prefix are presigned. Order is the manifest's; no duplicates.
 */
export function presignableKeys(
  manifest: Pick<ResultManifest, 'metricsKey' | 'trajectoryKeys'> &
    Partial<Pick<ResultManifest, 'edgeMetricsKey' | 'signalStateKeys'>>,
  outputPrefix: string,
): string[] {
  const listed = [
    ...(manifest.metricsKey === undefined ? [] : [manifest.metricsKey]),
    ...manifest.trajectoryKeys,
    ...(manifest.edgeMetricsKey === undefined ? [] : [manifest.edgeMetricsKey]),
    // 3d-sumo-scene 7.4: absent (older runs) and empty (no signalized junction) add no URL.
    ...(manifest.signalStateKeys ?? []),
  ];
  return [...new Set(listed)].filter((key) => key.startsWith(outputPrefix));
}
