// Environment-dependent: runs against DynamoDB Local (`pnpm --filter @simtj/simulation test:ddb`).
import { afterAll, beforeAll } from 'vitest';
import { describeDbContract } from '../../../test/db-contract.js';
import { createStack, type LocalStack } from '../../../test/local/tables.js';

let stack: LocalStack;
beforeAll(async () => {
  stack = await createStack();
});
afterAll(async () => {
  await stack.destroy();
});

describeDbContract('AwsDb on DynamoDB Local', () => stack.db);
