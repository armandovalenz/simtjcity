/**
 * Physical and logical naming for every SimTJ resource (8.5, 13.1).
 *
 * Every physical resource name begins with the Env_Prefix (`SimTJ-Dev-` /
 * `SimTJ-Demo-`) or, where the service requires lowercase, with the lower
 * prefix (`simtj-dev-` / `simtj-demo-`). The single exception is an AgentCore
 * runtime name, which the CreateAgentRuntime API restricts to
 * `[a-zA-Z][a-zA-Z0-9_]{0,47}` with no hyphen, so it begins with the underscore
 * prefix `simtj_<env>_` (8.5 exception, 13.1).
 *
 * These are pure functions over `Env` and a name string; they never read CDK
 * context or the environment.
 */

/** The two Environments the Infra_App supports (8.1). */
export type Env = 'dev' | 'demo';

/**
 * The kinds of physical name `checkPhysicalName` validates:
 * - `stack`      — a CloudFormation stack, `SimTJ-<Env>-<Name>` (mixed case).
 * - `mixedCase`  — any resource that accepts the mixed-case Env_Prefix.
 * - `lowercase`  — a resource (bucket, ECR repo, Cognito domain prefix) whose
 *                  service requires the lowercase prefix `simtj-<env>-`.
 * - `agentCoreRuntime` — the only exception: `simtj_<env>_<suffix>`, no hyphen,
 *                  matching `[a-zA-Z][a-zA-Z0-9_]{0,47}` (13.1).
 */
export type NameKind = 'stack' | 'mixedCase' | 'lowercase' | 'agentCoreRuntime';

/** `dev` → `Dev`, `demo` → `Demo`. */
function titleCaseEnv(env: Env): string {
  return env === 'dev' ? 'Dev' : 'Demo';
}

/**
 * The mixed-case Env_Prefix for `env`: `SimTJ-Dev-` or `SimTJ-Demo-`.
 * Every mixed-case physical name and every stack name begins with this.
 */
export function envPrefix(env: Env): string {
  return `SimTJ-${titleCaseEnv(env)}-`;
}

/**
 * The lowercase prefix for `env`: `simtj-dev-` or `simtj-demo-`.
 * Used where the AWS service requires lowercase names (S3 buckets, ECR
 * repositories, the Cognito domain prefix).
 */
export function lowerPrefix(env: Env): string {
  return `simtj-${env}-`;
}

/**
 * The underscore prefix for AgentCore runtime names: `simtj_dev_` / `simtj_demo_`.
 * The CreateAgentRuntime API forbids hyphens (13.1).
 */
export function runtimePrefix(env: Env): string {
  return `simtj_${env}_`;
}

/** The CloudFormation stack name for `name` in `env`: `SimTJ-<Env>-<Name>`. */
export function stackName(env: Env, name: string): string {
  return `${envPrefix(env)}${name}`;
}

/** AgentCore runtime name constraint: `[a-zA-Z][a-zA-Z0-9_]{0,47}`, no hyphen. */
const AGENTCORE_RUNTIME_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/;

/**
 * Validates that a physical name begins with the prefix required by its `kind`
 * in `env`, and that AgentCore runtime names satisfy the CreateAgentRuntime
 * constraint. Returns `name` unchanged when valid; throws `RangeError`
 * otherwise, so a misnamed resource fails at synth rather than at deploy.
 */
export function checkPhysicalName(kind: NameKind, name: string, env: Env): string {
  switch (kind) {
    case 'stack':
    case 'mixedCase': {
      const prefix = envPrefix(env);
      if (!name.startsWith(prefix)) {
        throw new RangeError(`name "${name}" must begin with "${prefix}" (8.5)`);
      }
      return name;
    }
    case 'lowercase': {
      const prefix = lowerPrefix(env);
      if (!name.startsWith(prefix)) {
        throw new RangeError(`name "${name}" must begin with "${prefix}" (8.5)`);
      }
      return name;
    }
    case 'agentCoreRuntime': {
      const prefix = runtimePrefix(env);
      if (!name.startsWith(prefix)) {
        throw new RangeError(`runtime name "${name}" must begin with "${prefix}" (8.5, 13.1)`);
      }
      if (name.includes('-')) {
        throw new RangeError(`runtime name "${name}" must not contain a hyphen (13.1)`);
      }
      if (!AGENTCORE_RUNTIME_NAME.test(name)) {
        throw new RangeError(
          `runtime name "${name}" must match [a-zA-Z][a-zA-Z0-9_]{0,47} (13.1)`,
        );
      }
      return name;
    }
  }
}
