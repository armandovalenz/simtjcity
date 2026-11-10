// Iot_Authorizer Lambda handler (Requirements 1, 12). Fails closed: any error is the uniform deny.
import { createHash } from 'node:crypto';
import { PERMISSION_MATRIX, type Role } from '@simtj/contracts';
import { buildAuthorizerLogLine, userRef } from '../log.js';
import { buildRunTopics, TOPIC_RUN_ID_PATTERN } from '../topics.js';
import type { AuthorizerConfig } from './config.js';
import { decideConnection, readRole, type ProjectState, type ReasonCode } from './decide.js';
import { parseConnectionParams, readConnectionId } from './parse-event.js';
import {
  buildConnectionPolicy,
  connectionTtls,
  DENY_RESPONSE,
  type IotPolicyDocument,
} from './policy.js';
import type { MembershipLookup, ProjectLookup, RunLookup } from './ports.js';
import type { TokenCheck, TokenVerifier } from './token.js';

export interface AuthorizerDeps {
  config: AuthorizerConfig;
  verifier: TokenVerifier;
  runs: RunLookup;
  projects: ProjectLookup;
  members: MembershipLookup;
  clock: { nowMs(): number };
  log: (line: string) => void;
}

export type AuthorizerResponse =
  | typeof DENY_RESPONSE
  | {
      isAuthenticated: true;
      principalId: string;
      policyDocuments: IotPolicyDocument[];
      disconnectAfterInSeconds: number;
      refreshAfterInSeconds: 300;
    };

const principalIdFor = (sub: string): string =>
  createHash('sha256').update(sub, 'utf8').digest('hex').slice(0, 32);

/** `arn:aws:lambda:<region>:<account>:function:<name>` → account. */
function accountFrom(invokedFunctionArn: string): string {
  const account = invokedFunctionArn.split(':')[4];
  if (account === undefined || !/^\d{12}$/.test(account)) throw new Error('account');
  return account;
}

export function createAuthorizerHandler(
  deps: AuthorizerDeps,
): (event: unknown, context: { invokedFunctionArn: string }) => Promise<AuthorizerResponse> {
  return async (event, context) => {
    const startMs = deps.clock.nowMs();
    const params = parseConnectionParams(event);
    const connectionId = readConnectionId(event);
    let reason: ReasonCode = 'AUTHORIZER_ERROR';
    let response: AuthorizerResponse = DENY_RESPONSE;
    let role: Role | null = null;
    let projectId: string | undefined;
    let sub: string | undefined;
    let tokenOk = false;
    try {
      const token: TokenCheck = await deps.verifier.verify(params.token);
      if (token.ok) {
        tokenOk = true;
        sub = token.sub;
        role = readRole(token.groups);
      }
      const granted =
        token.ok && role !== null && PERMISSION_MATRIX[role]['run.viewLive'] === 'ALLOW';
      const runId = params.runId;
      let run: { found: false } | { found: true; projectId: string } = { found: false };
      let project: ProjectState | null = null;
      let isMember: boolean | null = null;
      if (granted && runId !== null && TOPIC_RUN_ID_PATTERN.test(runId)) {
        const found = await deps.runs.getRunProjectId(runId);
        if (found !== null) {
          run = { found: true, projectId: found };
          projectId = found;
          const needsMember = role !== 'simtj-admin';
          [project, isMember] = await Promise.all([
            deps.projects.getProjectState(found),
            needsMember && sub !== undefined
              ? deps.members.isMember(found, sub)
              : Promise.resolve(null),
          ]);
        }
      }
      const decision = decideConnection({ token, role, run, project, isMember });
      reason = decision.reason;
      if (decision.allowed && token.ok && runId !== null) {
        const topics = buildRunTopics(deps.config.env, decision.projectId, runId);
        const nowSeconds = Math.floor(deps.clock.nowMs() / 1000);
        response = {
          isAuthenticated: true,
          principalId: principalIdFor(token.sub),
          policyDocuments: buildConnectionPolicy({
            region: deps.config.region,
            accountId: accountFrom(context.invokedFunctionArn),
            callerSub: token.sub,
            topics,
          }),
          ...connectionTtls(token.exp, nowSeconds),
        };
      }
    } catch {
      // Any thrown error, timeout or dependency failure: uniform deny (12.10).
      reason = 'AUTHORIZER_ERROR';
      response = DENY_RESPONSE;
    }
    const secrets = [params.token ?? '', sub ?? ''];
    const rawRunId = params.runId;
    deps.log(
      buildAuthorizerLogLine(
        {
          event: 'authorizer.decision',
          runId: rawRunId !== null && TOPIC_RUN_ID_PATTERN.test(rawRunId) ? rawRunId : 'invalid',
          projectId,
          role: tokenOk && role !== null ? role : undefined,
          decision: response.isAuthenticated ? 'allow' : 'deny',
          reason,
          durationMs: Math.max(0, deps.clock.nowMs() - startMs),
          userRef: sub === undefined ? undefined : userRef(sub),
          connectionId,
        },
        secrets,
      ),
    );
    return response;
  };
}
