export const FEATURE_NAMES: readonly string[];
export function checkFeatureChunks(
  manifest: Record<string, { file?: string; isDynamicEntry?: boolean }>,
  sourceExists?: (name: string) => boolean,
): string[];
export function checkBundle(options: {
  dir: string;
  testBuild?: boolean;
  allowlist?: readonly object[];
  sourceExists?: (name: string) => boolean;
}): string[];
