// Local emulator harness: clients, key schema and a per-test-file stack of tables
// and a versioned bucket on DynamoDB Local and MinIO. Environment-dependent: it
// needs `docker compose -f services/api/test/local/compose.yaml up -d --wait`.
// Nothing here talks to real AWS, and the credentials are emulator-only dummies.
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectsCommand,
  ListObjectVersionsCommand,
  PutBucketVersioningCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  type CreateTableCommandInput,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { randomBytes } from 'node:crypto';
import { AwsBlob, AwsDb } from '../../src/adapters/aws/index.js';
import { TestClock } from '../../src/adapters/memory/clock.js';

export const ENV_DYNAMODB = 'AWS_ENDPOINT_URL_DYNAMODB';
export const ENV_S3 = 'AWS_ENDPOINT_URL_S3';
export const PROJECT_ITEMS_INDEX = 'ProjectItemsIndex';

export interface Endpoints {
  readonly dynamodb: string;
  readonly s3: string;
}

/** Reads the emulator endpoints. Fails with a message that says how to start them. */
export function endpointsFromEnv(env: Readonly<Record<string, string | undefined>>): Endpoints {
  const dynamodb = env[ENV_DYNAMODB];
  const s3 = env[ENV_S3];
  if (dynamodb === undefined || dynamodb === '' || s3 === undefined || s3 === '') {
    throw new Error(
      `${ENV_DYNAMODB} and ${ENV_S3} must point at the local emulators. Start them with ` +
        '`docker compose -f services/api/test/local/compose.yaml up -d --wait`.',
    );
  }
  return { dynamodb, s3 };
}

/** The unit-visible reason an integration run cannot proceed; never a skip. */
export async function assertReachable(endpoints: Endpoints): Promise<void> {
  for (const [name, url] of [
    ['DynamoDB Local', endpoints.dynamodb],
    ['MinIO', endpoints.s3],
  ] as const) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(5000) });
    } catch {
      throw new Error(
        `${name} is unreachable at ${url}. Start the emulators with ` +
          '`docker compose -f services/api/test/local/compose.yaml up -d --wait`; ' +
          'these tests never skip.',
      );
    }
  }
}

const REGION = process.env['AWS_REGION'] ?? 'us-east-1';

export function rawClients(endpoints: Endpoints): { ddb: DynamoDBClient; s3: S3Client } {
  return {
    ddb: new DynamoDBClient({ endpoint: endpoints.dynamodb, region: REGION }),
    s3: new S3Client({
      endpoint: endpoints.s3,
      region: REGION,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    }),
  };
}

type Gsi = NonNullable<CreateTableCommandInput['GlobalSecondaryIndexes']>[number];

const gsi1: Gsi = {
  IndexName: 'GSI1',
  KeySchema: [
    { AttributeName: 'GSI1PK', KeyType: 'HASH' },
    { AttributeName: 'GSI1SK', KeyType: 'RANGE' },
  ],
  Projection: { ProjectionType: 'ALL' },
};

/** Key schema of the design (table-schema.ts in infrastructure/cdk mirrors it). */
export function tableDefinitions(names: {
  projects: string;
  simulations: string;
}): CreateTableCommandInput[] {
  const base = {
    BillingMode: 'PAY_PER_REQUEST' as const,
    KeySchema: [
      { AttributeName: 'PK', KeyType: 'HASH' as const },
      { AttributeName: 'SK', KeyType: 'RANGE' as const },
    ],
  };
  const str = (AttributeName: string) => ({ AttributeName, AttributeType: 'S' as const });
  return [
    {
      ...base,
      TableName: names.projects,
      AttributeDefinitions: [
        str('PK'),
        str('SK'),
        str('GSI1PK'),
        str('GSI1SK'),
        str('MemberPK'),
        str('MemberSK'),
        str('ProjectItemsPK'),
      ],
      GlobalSecondaryIndexes: [
        gsi1,
        {
          IndexName: 'MemberIndex',
          KeySchema: [
            { AttributeName: 'MemberPK', KeyType: 'HASH' },
            { AttributeName: 'MemberSK', KeyType: 'RANGE' },
          ],
          Projection: { ProjectionType: 'INCLUDE', NonKeyAttributes: ['addedAt'] },
        },
        {
          IndexName: PROJECT_ITEMS_INDEX,
          KeySchema: [{ AttributeName: 'ProjectItemsPK', KeyType: 'HASH' }],
          Projection: { ProjectionType: 'KEYS_ONLY' },
        },
      ],
    },
    {
      ...base,
      TableName: names.simulations,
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

export async function createTables(
  ddb: DynamoDBClient,
  names: { projects: string; simulations: string },
): Promise<void> {
  for (const definition of tableDefinitions(names))
    await ddb.send(new CreateTableCommand(definition));
}

export async function createVersionedBucket(s3: S3Client, bucket: string): Promise<void> {
  await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  await s3.send(
    new PutBucketVersioningCommand({
      Bucket: bucket,
      VersioningConfiguration: { Status: 'Enabled' },
    }),
  );
}

/** Removes every version and delete marker, then the bucket. */
export async function destroyBucket(s3: S3Client, bucket: string): Promise<void> {
  let keyMarker: string | undefined;
  let versionIdMarker: string | undefined;
  do {
    const page = await s3.send(
      new ListObjectVersionsCommand({
        Bucket: bucket,
        ...(keyMarker === undefined ? {} : { KeyMarker: keyMarker }),
        ...(versionIdMarker === undefined ? {} : { VersionIdMarker: versionIdMarker }),
      }),
    );
    const all = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])].flatMap((v) =>
      v.Key === undefined
        ? []
        : [{ Key: v.Key, ...(v.VersionId ? { VersionId: v.VersionId } : {}) }],
    );
    if (all.length > 0) {
      await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: all } }));
    }
    keyMarker = page.IsTruncated === true ? page.NextKeyMarker : undefined;
    versionIdMarker = page.IsTruncated === true ? page.NextVersionIdMarker : undefined;
  } while (keyMarker !== undefined);
  await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
}

export interface LocalStack {
  readonly endpoints: Endpoints;
  readonly names: { projects: string; simulations: string; bucket: string };
  readonly clock: TestClock;
  readonly db: AwsDb;
  readonly blob: AwsBlob;
  readonly raw: { ddb: DynamoDBClient; s3: S3Client; doc: DynamoDBDocumentClient };
  /** Environment for subprocesses (the Python Network_Preparer) against this stack. */
  readonly processEnv: Record<string, string>;
  destroy(): Promise<void>;
}

/** A fresh, uniquely named pair of tables and a versioned bucket. */
export async function createStack(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<LocalStack> {
  const endpoints = endpointsFromEnv(env);
  await assertReachable(endpoints);
  const suffix = randomBytes(5).toString('hex');
  const names = {
    projects: `SimTJ-Local-Projects-${suffix}`,
    simulations: `SimTJ-Local-Simulations-${suffix}`,
    bucket: `simtj-local-${suffix}`,
  };
  const raw = rawClients(endpoints);
  const doc = DynamoDBDocumentClient.from(raw.ddb, {
    marshallOptions: { removeUndefinedValues: false },
  });
  await createTables(raw.ddb, names);
  await createVersionedBucket(raw.s3, names.bucket);
  const clock = new TestClock();
  return {
    endpoints,
    names,
    clock,
    db: new AwsDb({
      client: doc,
      projectsTable: names.projects,
      simulationsTable: names.simulations,
      projectItemsIndexName: PROJECT_ITEMS_INDEX,
      clock,
    }),
    blob: new AwsBlob({ client: raw.s3, bucket: names.bucket }),
    raw: { ...raw, doc },
    processEnv: {
      AWS_ENDPOINT_URL_DYNAMODB: endpoints.dynamodb,
      AWS_ENDPOINT_URL_S3: endpoints.s3,
      AWS_REGION: REGION,
      AWS_DEFAULT_REGION: REGION,
      PROJECTS_TABLE: names.projects,
      SIMULATIONS_TABLE: names.simulations,
      ARTIFACT_BUCKET: names.bucket,
    },
    async destroy() {
      await raw.ddb.send(new DeleteTableCommand({ TableName: names.projects }));
      await raw.ddb.send(new DeleteTableCommand({ TableName: names.simulations }));
      await destroyBucket(raw.s3, names.bucket);
    },
  };
}
