// Emulator harness for the integration test: clients, the table key schemas of the design
// (Projects_Table with GSI1, Simulations_Table) and a bucket. Nothing here talks to real AWS.
import {
  CreateTableCommand,
  DynamoDBClient,
  type CreateTableCommandInput,
} from '@aws-sdk/client-dynamodb';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export interface Endpoints {
  dynamodb: string;
  s3: string;
}

export function endpointsFromEnv(env: Readonly<Record<string, string | undefined>>): Endpoints {
  const dynamodb = env['AWS_ENDPOINT_URL_DYNAMODB'];
  const s3 = env['AWS_ENDPOINT_URL_S3'];
  if (dynamodb === undefined || dynamodb === '' || s3 === undefined || s3 === '') {
    throw new Error(
      'Emulator endpoints missing: set AWS_ENDPOINT_URL_DYNAMODB and AWS_ENDPOINT_URL_S3. Start them with ' +
        '`docker compose -f services/comparison/test/local/compose.yaml up -d --wait`.',
    );
  }
  return { dynamodb, s3 };
}

export async function assertReachable(endpoints: Endpoints): Promise<void> {
  for (const endpoint of [endpoints.dynamodb, endpoints.s3]) {
    try {
      await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
    } catch {
      throw new Error(
        `Emulator unreachable at ${endpoint}. Start it with ` +
          '`docker compose -f services/comparison/test/local/compose.yaml up -d --wait`.',
      );
    }
  }
}

const REGION = process.env['AWS_REGION'] ?? 'us-east-1';

export function rawClients(endpoints: Endpoints): {
  ddb: DynamoDBClient;
  doc: DynamoDBDocumentClient;
  s3: S3Client;
} {
  const ddb = new DynamoDBClient({ endpoint: endpoints.dynamodb, region: REGION });
  return {
    ddb,
    doc: DynamoDBDocumentClient.from(ddb),
    s3: new S3Client({
      endpoint: endpoints.s3,
      region: REGION,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    }),
  };
}

const str = (AttributeName: string): { AttributeName: string; AttributeType: 'S' } => ({
  AttributeName,
  AttributeType: 'S',
});
const keySchema = [
  { AttributeName: 'PK', KeyType: 'HASH' as const },
  { AttributeName: 'SK', KeyType: 'RANGE' as const },
];

export function tableDefinitions(names: {
  projects: string;
  simulations: string;
}): CreateTableCommandInput[] {
  return [
    {
      TableName: names.projects,
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: keySchema,
      AttributeDefinitions: [str('PK'), str('SK'), str('GSI1PK'), str('GSI1SK')],
      GlobalSecondaryIndexes: [
        {
          IndexName: 'GSI1',
          KeySchema: [
            { AttributeName: 'GSI1PK', KeyType: 'HASH' },
            { AttributeName: 'GSI1SK', KeyType: 'RANGE' },
          ],
          Projection: { ProjectionType: 'ALL' },
        },
      ],
    },
    {
      TableName: names.simulations,
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: keySchema,
      AttributeDefinitions: [str('PK'), str('SK')],
    },
  ];
}

export async function createInfrastructure(
  clients: ReturnType<typeof rawClients>,
  names: { projects: string; simulations: string; bucket: string },
): Promise<void> {
  for (const definition of tableDefinitions(names)) {
    await clients.ddb.send(new CreateTableCommand(definition));
  }
  await clients.s3.send(new CreateBucketCommand({ Bucket: names.bucket }));
}
