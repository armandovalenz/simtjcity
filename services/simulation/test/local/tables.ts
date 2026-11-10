// DynamoDB Local harness (task 1.4): endpoint check, client and the table definitions of
// the design (Simulations_Table and the Projects_Table key schema). Environment-dependent:
// needs `docker compose -f services/simulation/test/local/compose.yaml up -d --wait`.
// Nothing here talks to real AWS; credentials are emulator-only dummies.
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  type CreateTableCommandInput,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { randomBytes } from 'node:crypto';
import { AwsDb } from '../../src/adapters/aws/db.js';
import { PROJECT_ITEMS_INDEX } from '../../src/adapters/table-routing.js';

export const ENV_ENDPOINT = 'DYNAMODB_LOCAL_ENDPOINT';
export const MISSING_ENDPOINT_MESSAGE = 'DynamoDB Local endpoint missing';

/** Reads the endpoint; fails (never skips) when it is unset. */
export function endpointFromEnv(env: Readonly<Record<string, string | undefined>>): string {
  const endpoint = env[ENV_ENDPOINT];
  if (endpoint === undefined || endpoint === '') {
    throw new Error(
      `${MISSING_ENDPOINT_MESSAGE}: set ${ENV_ENDPOINT}. Start it with ` +
        '`docker compose -f services/simulation/test/local/compose.yaml up -d --wait`.',
    );
  }
  return endpoint;
}

/** Fails (never skips) when the endpoint does not answer. */
export async function assertReachable(endpoint: string): Promise<void> {
  try {
    await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
  } catch {
    throw new Error(
      `${MISSING_ENDPOINT_MESSAGE}: DynamoDB Local is unreachable at ${endpoint}. Start it with ` +
        '`docker compose -f services/simulation/test/local/compose.yaml up -d --wait`.',
    );
  }
}

const str = (AttributeName: string) => ({ AttributeName, AttributeType: 'S' as const });
const keySchema = [
  { AttributeName: 'PK', KeyType: 'HASH' as const },
  { AttributeName: 'SK', KeyType: 'RANGE' as const },
];
const gsi1 = {
  IndexName: 'GSI1',
  KeySchema: [
    { AttributeName: 'GSI1PK', KeyType: 'HASH' as const },
    { AttributeName: 'GSI1SK', KeyType: 'RANGE' as const },
  ],
  Projection: { ProjectionType: 'ALL' as const },
};

/** Key schema of the design; `ProjectItemsIndex` on the Simulations_Table projects `status`. */
export function tableDefinitions(names: {
  projects: string;
  simulations: string;
}): CreateTableCommandInput[] {
  return [
    {
      TableName: names.projects,
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: keySchema,
      AttributeDefinitions: [str('PK'), str('SK')],
    },
    {
      TableName: names.simulations,
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: keySchema,
      AttributeDefinitions: [
        str('PK'),
        str('SK'),
        str('GSI1PK'),
        str('GSI1SK'),
        str('ProjectItemsPK'),
      ],
      GlobalSecondaryIndexes: [
        gsi1,
        {
          IndexName: PROJECT_ITEMS_INDEX,
          KeySchema: [{ AttributeName: 'ProjectItemsPK', KeyType: 'HASH' }],
          Projection: { ProjectionType: 'INCLUDE', NonKeyAttributes: ['status'] },
        },
      ],
    },
  ];
}

export interface LocalStack {
  readonly endpoint: string;
  readonly names: { projects: string; simulations: string };
  readonly db: AwsDb;
  readonly doc: DynamoDBDocumentClient;
  destroy(): Promise<void>;
}

/** A fresh, uniquely named pair of tables. */
export async function createStack(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<LocalStack> {
  const endpoint = endpointFromEnv(env);
  await assertReachable(endpoint);
  const suffix = randomBytes(5).toString('hex');
  const names = {
    projects: `SimTJ-Sim-Projects-${suffix}`,
    simulations: `SimTJ-Sim-Simulations-${suffix}`,
  };
  const raw = new DynamoDBClient({
    endpoint,
    region: process.env['AWS_REGION'] ?? 'us-east-1',
    credentials: { accessKeyId: 'simtjlocal', secretAccessKey: 'simtjlocalsecret' },
  });
  const doc = DynamoDBDocumentClient.from(raw);
  for (const definition of tableDefinitions(names))
    await raw.send(new CreateTableCommand(definition));
  return {
    endpoint,
    names,
    db: new AwsDb({
      client: doc,
      projectsTable: names.projects,
      simulationsTable: names.simulations,
    }),
    doc,
    async destroy() {
      await raw.send(new DeleteTableCommand({ TableName: names.projects }));
      await raw.send(new DeleteTableCommand({ TableName: names.simulations }));
    },
  };
}
