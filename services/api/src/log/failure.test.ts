import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { AwsDb } from '../adapters/aws/db.js';
import { createMemoryPorts } from '../adapters/memory/index.js';
import { route } from '../http/pipeline.js';
import { describeFailure } from './failure.js';
import { buildLogLine, createCapturingLogger, LOG_FIELD_NAMES } from './logger.js';

const ARN = 'arn:aws:dynamodb:us-west-2:123456789012:table/SimTJ-Dev-project';
const DENIED_MESSAGE = `User: arn:aws:sts::123456789012:assumed-role/api/fn is not authorized to perform: dynamodb:Query on resource: ${ARN}`;

function deniedClient(): DynamoDBDocumentClient {
  const base = new DynamoDBClient({
    region: 'us-west-2',
    credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'placeholder-not-a-secret' },
    requestHandler: {
      handle: () =>
        Promise.reject(
          Object.assign(new Error(DENIED_MESSAGE), {
            name: 'AccessDeniedException',
            $fault: 'client',
            $metadata: { httpStatusCode: 400 },
          }),
        ),
      updateHttpClientConfig: () => undefined,
      httpHandlerConfigs: () => ({}),
    } as never,
    maxAttempts: 1,
  });
  return DynamoDBDocumentClient.from(base);
}

describe('failure fields (Requirement 18.4, 18.5)', () => {
  it('an AccessDeniedException from an SDK client yields exactly the closed fields and no message or ARN', async () => {
    const db = new AwsDb({
      client: deniedClient(),
      projectsTable: 'Projects-T',
      simulationsTable: 'Simulations-T',
      projectItemsIndexName: 'ProjectItemsIndex',
      clock: { now: () => new Date('2026-01-01T00:00:00Z') },
    });
    const logger = createCapturingLogger();
    const ports = createMemoryPorts();
    const handler = route<undefined, undefined>(
      {
        routeKey: 'GET /projects',
        permission: 'ROLE_ONLY',
        projectScoped: false,
        idempotent: false,
        path: {},
        response: 'Project',
      },
      async () => {
        await db.get({ PK: 'A', SK: 'B' });
        return { status: 200 };
      },
    );
    const sub = '11111111-1111-4111-8111-111111111111';
    const res = await handler(
      {
        headers: {},
        pathParameters: {},
        queryStringParameters: {},
        requestContext: {
          requestId: 'req-1',
          authorizer: { jwt: { claims: { sub, 'cognito:groups': ['simtj-admin'] } } },
        },
      },
      { ...ports, logger },
    );
    expect(res.statusCode).toBe(500);
    const line = JSON.parse(logger.lines.at(-1) as string) as Record<string, unknown>;
    expect(line).toMatchObject({
      message: 'request.rejected',
      outcome: '500',
      errorCode: 'INTERNAL_ERROR',
      failureCategory: 'DEPENDENCY_ACCESS_DENIED',
      errorName: 'AccessDeniedException',
      awsService: 'DynamoDB',
      awsOperation: 'GetItem',
      httpStatusCode: 400,
    });
    const raw = logger.lines.at(-1) as string;
    expect(raw).not.toContain('arn:');
    expect(raw).not.toContain('not authorized');
    expect(raw).not.toContain('123456789012');
  });

  it('classifies throttling, other SDK errors, contract errors and unknown errors', () => {
    expect(
      describeFailure({ name: 'ThrottlingException', $metadata: { httpStatusCode: 400 } }),
    ).toMatchObject({ failureCategory: 'DEPENDENCY_THROTTLED' });
    expect(
      describeFailure({ name: 'InternalServerError', $metadata: { httpStatusCode: 500 } }),
    ).toMatchObject({ failureCategory: 'DEPENDENCY_ERROR', httpStatusCode: 500 });
    const stored = new Error('x');
    stored.name = 'StoredContractError';
    expect(describeFailure(stored)).toEqual({
      failureCategory: 'VALIDATION_INTERNAL',
      errorName: 'StoredContractError',
    });
    expect(describeFailure(new TypeError('boom'))).toEqual({
      failureCategory: 'UNEXPECTED',
      errorName: 'TypeError',
    });
    expect(describeFailure('a string')).toEqual({ failureCategory: 'UNEXPECTED' });
    expect(describeFailure(null)).toEqual({ failureCategory: 'UNEXPECTED' });
  });

  it('Property: no logged failure field holds "@", "arn:" or a JWT shape for any error message or name', () => {
    const jwt = fc
      .tuple(fc.stringMatching(/^[\w-]{1,12}$/), fc.stringMatching(/^[\w-]{1,12}$/))
      .map(([a, b]) => `eyJ${a}.${b}.sig`);
    const text = fc.oneof(
      fc.string(),
      jwt,
      fc.constant(ARN),
      fc.constant('user@example.test'),
      fc.constant(DENIED_MESSAGE),
    );
    fc.assert(
      fc.property(
        text,
        text,
        fc.option(fc.integer({ min: -10, max: 1000 })),
        (message, name, status) => {
          const error = Object.assign(new Error(message), {
            name,
            ...(status === null ? {} : { $metadata: { httpStatusCode: status } }),
          });
          const line = buildLogLine('error', 'request.rejected', describeFailure(error));
          for (const [key, value] of Object.entries(line)) {
            if (key === 'level' || key === 'message') continue;
            expect(LOG_FIELD_NAMES.has(key)).toBe(true);
            const asText = JSON.stringify(value);
            expect(asText).not.toContain('@');
            expect(asText).not.toContain('arn:');
            expect(asText).not.toMatch(/eyJ[\w-]+\.[\w-]+\.[\w-]*/);
            if (message.length >= 8) expect(asText).not.toContain(message);
          }
        },
      ),
    );
  });
});
