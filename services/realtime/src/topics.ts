// Topic_Builder (Requirement 7). Browser-safe: imports only @simtj/contracts types.
import type { RunEvent } from '@simtj/contracts';

/** Mirrors infrastructure-security's `EnvName` (RT-1). */
export const ENV_NAMES = ['dev', 'demo'] as const;
export type EnvName = (typeof ENV_NAMES)[number];

export const TOPIC_PROJECT_ID_PATTERN = /^prj-[a-z0-9-]{1,64}$/;
export const TOPIC_RUN_ID_PATTERN = /^run-[a-z0-9-]{1,64}$/;
export const MAX_TOPIC_BYTES = 256;
export const MAX_TOPIC_LEVELS = 7;

export type TopicKind = 'events' | 'telemetry';

export interface RunTopics {
  readonly events: string;
  readonly telemetry: string;
}

export class TopicIdError extends Error {
  readonly code = 'TOPIC_ID_INVALID' as const;
  readonly argument: 'env' | 'projectId' | 'runId';
  constructor(argument: 'env' | 'projectId' | 'runId') {
    super(`Invalid topic argument: ${argument}`);
    this.name = 'TopicIdError';
    this.argument = argument;
  }
}

const isEnvName = (value: string): value is EnvName =>
  (ENV_NAMES as readonly string[]).includes(value);

/**
 * Builds the two topics of a run. Checks run in argument order: env, projectId, runId.
 * The patterns admit only `[a-z0-9-]` after the prefix, so `/`, `+`, `#`, whitespace and
 * non-ASCII cannot reach a topic. `$` in a JS regex without the `m` flag matches only at the
 * very end of input, so a trailing newline is rejected.
 */
export function buildRunTopics(env: string, projectId: string, runId: string): RunTopics {
  if (!isEnvName(env)) throw new TopicIdError('env');
  if (!TOPIC_PROJECT_ID_PATTERN.test(projectId)) throw new TopicIdError('projectId');
  if (!TOPIC_RUN_ID_PATTERN.test(runId)) throw new TopicIdError('runId');
  const base = `simtj/${env}/projects/${projectId}/runs/${runId}`;
  return { events: `${base}/events`, telemetry: `${base}/telemetry` };
}

/**
 * The AWS IoT custom authorizer name of an environment: `simtj-<env>-authorizer`
 * (hyphenated, G-16). Identical to `RealtimeStack.authorizerName` in infrastructure/cdk
 * (`${config.lowerPrefix}authorizer`). The browser sends it as the
 * `x-amz-customauthorizer-name` WSS query parameter. Throws `TopicIdError('env')` otherwise.
 */
export function authorizerNameFor(env: string): string {
  if (!isEnvName(env)) throw new TopicIdError('env');
  return `simtj-${env}-authorizer`;
}

/** `run.telemetry` goes to the Telemetry_Topic; every other event type to the Events_Topic. */
export function topicKindFor(eventType: RunEvent['type']): TopicKind {
  return eventType === 'run.telemetry' ? 'telemetry' : 'events';
}
