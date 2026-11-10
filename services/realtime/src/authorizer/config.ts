// loadAuthorizerConfig: read once at container init, fails closed (design "Configuration").
import { ENV_NAMES, type EnvName } from '../topics.js';

export interface AuthorizerConfig {
  readonly userPoolId: string;
  readonly clientIds: readonly string[];
  readonly simulationsTable: string;
  readonly projectsTable: string;
  readonly topicPrefix: string;
  readonly env: EnvName;
  readonly region: string;
}

const USER_POOL_ID = /^[a-z]{2}-[a-z]+-\d_[A-Za-z0-9]+$/;
const TOPIC_PREFIX = /^simtj\/(dev|demo)\/$/;

export class AuthorizerConfigError extends Error {
  constructor(readonly variable: string) {
    super(`Invalid authorizer configuration: ${variable}`);
    this.name = 'AuthorizerConfigError';
  }
}

export function loadAuthorizerConfig(
  env: Readonly<Record<string, string | undefined>>,
): AuthorizerConfig {
  const need = (name: string): string => {
    const v = env[name];
    if (v === undefined || v.trim().length === 0) throw new AuthorizerConfigError(name);
    return v;
  };
  const userPoolId = need('USER_POOL_ID');
  if (!USER_POOL_ID.test(userPoolId)) throw new AuthorizerConfigError('USER_POOL_ID');
  const clientIds = need('ACCEPTED_CLIENT_IDS')
    .split(',')
    .map((s) => s.trim());
  if (clientIds.length < 1 || clientIds.length > 5 || clientIds.some((s) => s.length === 0)) {
    throw new AuthorizerConfigError('ACCEPTED_CLIENT_IDS');
  }
  const topicPrefix = need('TOPIC_PREFIX');
  const match = TOPIC_PREFIX.exec(topicPrefix);
  const name = match?.[1];
  if (name === undefined || !(ENV_NAMES as readonly string[]).includes(name)) {
    throw new AuthorizerConfigError('TOPIC_PREFIX');
  }
  return {
    userPoolId,
    clientIds,
    simulationsTable: need('SIMULATIONS_TABLE'),
    projectsTable: need('PROJECTS_TABLE'),
    topicPrefix,
    env: name as EnvName,
    region: need('AWS_REGION'),
  };
}
