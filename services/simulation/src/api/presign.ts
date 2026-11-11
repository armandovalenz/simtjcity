import type { ResultManifest } from '@simtj/contracts';

/**
 * Property 30: only keys that the manifest lists (`metricsKey`, `trajectoryKeys`, `edgeMetricsKey`) and that
 * start with the run's Output_Prefix are presigned. Order is the manifest's; no duplicates.
 */
export function presignableKeys(
  manifest: Pick<ResultManifest, 'metricsKey' | 'trajectoryKeys' | 'edgeMetricsKey'>,
  outputPrefix: string,
): string[] {
  const listed = [
    ...(manifest.metricsKey === undefined ? [] : [manifest.metricsKey]),
    ...manifest.trajectoryKeys,
    ...(manifest.edgeMetricsKey === undefined ? [] : [manifest.edgeMetricsKey]),
  ];
  return [...new Set(listed)].filter((key) => key.startsWith(outputPrefix));
}
