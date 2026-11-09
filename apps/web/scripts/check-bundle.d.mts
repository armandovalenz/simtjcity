export const FEATURE_NAMES: readonly string[];
export function checkFeatureChunks(
  manifest: Record<string, { file?: string; isDynamicEntry?: boolean }>,
): string[];
export function checkBundle(options: {
  dir: string;
  testBuild?: boolean;
  allowlist?: readonly object[];
}): string[];
