export * from './aspects/log-groups.js';
export * from './aspects/nag.js';
export * from './aspects/tags.js';
export * from './config.js';
export * from './constructs/iot-endpoint.js';
export * from './constructs/ses-identity-policy.js';
export * from './constructs/ses-verification-waiter.js';
export * from './constructs/component-function.js';
export * from './constructs/fargate-job.js';
export * from './constructs/job-state-machine.js';
export * from './constructs/simtj-stack.js';
export * from './external-references.js';
export * from './iam-exceptions.js';
export * from './iam-match.js';
export * from './limits.js';
export * from './nag-suppressions.js';
export * from './naming.js';
export * from './permissions.js';
export * from './register.js';
export * from './routes.js';
export * from './s3-prefixes.js';
export * from './stacks/agents-stack.js';
export * from './stacks/api-stack.js';
export * from './stacks/auth-stack.js';
export * from './stacks/cost-stack.js';
export * from './stacks/metadata-stack.js';
export * from './stacks/network-stack.js';
export * from './stacks/realtime-stack.js';
export * from './stacks/simulation-stack.js';
export * from './stacks/storage-stack.js';
export * from './table-schema.js';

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
