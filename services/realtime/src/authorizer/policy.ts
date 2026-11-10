// Connection policy and TTLs (Requirements 1.5, 1.6, 1.7; RT-3).
import type { RunTopics } from '../topics.js';

export interface IotPolicyStatement {
  readonly Effect: 'Allow' | 'Deny';
  readonly Action: string | readonly string[];
  readonly Resource: string | readonly string[];
}
export interface IotPolicyDocument {
  readonly Version: '2012-10-17';
  readonly Statement: readonly IotPolicyStatement[];
}

export interface PolicyInput {
  region: string;
  accountId: string;
  callerSub: string;
  topics: RunTopics;
}

export const MAX_DISCONNECT_SECONDS = 86_400;
export const MIN_DISCONNECT_SECONDS = 300;
export const REFRESH_AFTER_SECONDS = 300 as const;

/** Pure. Two documents: the allow (connect, subscribe, receive) and the publish deny. */
export function buildConnectionPolicy(i: PolicyInput): IotPolicyDocument[] {
  const arn = `arn:aws:iot:${i.region}:${i.accountId}`;
  const { events, telemetry } = i.topics;
  return [
    {
      Version: '2012-10-17',
      Statement: [
        { Effect: 'Allow', Action: 'iot:Connect', Resource: `${arn}:client/${i.callerSub}-*` },
        {
          Effect: 'Allow',
          Action: 'iot:Subscribe',
          Resource: [`${arn}:topicfilter/${events}`, `${arn}:topicfilter/${telemetry}`],
        },
        {
          Effect: 'Allow',
          Action: 'iot:Receive',
          Resource: [`${arn}:topic/${events}`, `${arn}:topic/${telemetry}`],
        },
      ],
    },
    {
      Version: '2012-10-17',
      Statement: [{ Effect: 'Deny', Action: ['iot:Publish', 'iot:RetainPublish'], Resource: '*' }],
    },
  ];
}

/** `disconnectAfterInSeconds = min(86400, max(300, exp − now))`, refresh every 300 s. */
export function connectionTtls(
  exp: number,
  nowSeconds: number,
): { disconnectAfterInSeconds: number; refreshAfterInSeconds: typeof REFRESH_AFTER_SECONDS } {
  const remaining = Math.floor(exp - nowSeconds);
  return {
    disconnectAfterInSeconds: Math.min(
      MAX_DISCONNECT_SECONDS,
      Math.max(MIN_DISCONNECT_SECONDS, remaining),
    ),
    refreshAfterInSeconds: REFRESH_AFTER_SECONDS,
  };
}

/** Identical for every deny reason (12.7). */
export const DENY_RESPONSE: Readonly<{ isAuthenticated: false }> = Object.freeze({
  isAuthenticated: false as const,
});
