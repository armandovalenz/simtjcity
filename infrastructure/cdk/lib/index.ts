export const PACKAGE_NAME = '@simtj/infrastructure' as const;

/** Reads the target region from CDK context, then the environment. Never a literal (11.4). */
export function resolveTargetRegion(
  context: { tryGetContext(key: string): unknown },
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const fromContext = context.tryGetContext('region');
  if (typeof fromContext === 'string' && fromContext !== '') return fromContext;
  return env['CDK_DEFAULT_REGION'] ?? env['AWS_REGION'];
}
