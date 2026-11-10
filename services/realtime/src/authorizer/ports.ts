// Lookup ports and their DynamoDB adapters (Requirements 1.3, 1.12; RT-19, X-15).
// Every read is a consistent GetItem with a 1,000 ms request timeout and at most one SDK retry.
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { TOPIC_PROJECT_ID_PATTERN, TOPIC_RUN_ID_PATTERN } from '../topics.js';
import type { ProjectState } from './decide.js';

export interface RunLookup {
  getRunProjectId(runId: string): Promise<string | null>;
}
export interface MembershipLookup {
  isMember(projectId: string, userSub: string): Promise<boolean>;
}
export interface ProjectLookup {
  getProjectState(projectId: string): Promise<ProjectState>;
}

export const DDB_REQUEST_TIMEOUT_MS = 1000;
export const DDB_MAX_ATTEMPTS = 2; // the first try plus one retry

export function createDynamoClient(region: string): DynamoDBClient {
  return new DynamoDBClient({
    region,
    maxAttempts: DDB_MAX_ATTEMPTS,
    requestHandler: {
      requestTimeout: DDB_REQUEST_TIMEOUT_MS,
      connectionTimeout: DDB_REQUEST_TIMEOUT_MS,
    },
  });
}

export interface DynamoLookupConfig {
  client: DynamoDBClient;
  simulationsTable: string;
  projectsTable: string;
}

export function createDynamoLookups(c: DynamoLookupConfig): {
  runs: RunLookup;
  members: MembershipLookup;
  projects: ProjectLookup;
} {
  const read = (
    table: string,
    pk: string,
    sk: string,
    projection: string,
    names?: Record<string, string>,
  ) =>
    c.client.send(
      new GetItemCommand({
        TableName: table,
        Key: { PK: { S: pk }, SK: { S: sk } },
        ProjectionExpression: projection,
        ...(names === undefined ? {} : { ExpressionAttributeNames: names }),
        ConsistentRead: true,
      }),
    );

  return {
    runs: {
      async getRunProjectId(runId) {
        if (!TOPIC_RUN_ID_PATTERN.test(runId)) return null;
        const out = await read(c.simulationsTable, `RUN#${runId}`, 'META', 'projectId');
        const value = out.Item?.['projectId']?.S;
        if (value === undefined || !TOPIC_PROJECT_ID_PATTERN.test(value)) return null;
        return value;
      },
    },
    members: {
      async isMember(projectId, userSub) {
        const out = await read(c.projectsTable, `PROJECT#${projectId}`, `MEMBER#${userSub}`, 'PK');
        return out.Item !== undefined;
      },
    },
    projects: {
      async getProjectState(projectId) {
        const out = await read(c.projectsTable, `PROJECT#${projectId}`, 'META', 'PK, #d', {
          '#d': 'deleting',
        });
        if (out.Item === undefined) return 'missing';
        return out.Item['deleting']?.BOOL === true ? 'deleting' : 'active';
      },
    },
  };
}
