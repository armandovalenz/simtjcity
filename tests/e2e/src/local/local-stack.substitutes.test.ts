import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadLocalConfig, startLocalStack, type LocalStack } from './local-stack.js';
import { storageSelfTest } from './self-test.js';
import { s3Request } from './s3-lite.js';
// @req REQ-INTEGRATED-E2E-01
describe('Local_Stack (MinIO + DynamoDB Local)', () => {
  const cfg = loadLocalConfig();
  let stack: LocalStack;
  beforeAll(async () => {
    stack = await startLocalStack(cfg, 'e2e-substest');
  });
  afterAll(() => {
    stack.stop();
  });
  it('passes the storage self-test: second If-None-Match put is 412, ProjectItemsIndex on both tables', async () => {
    expect(stack.tables.length).toBe(2);
    await storageSelfTest(stack, cfg);
  });
  it('has the artifact bucket created', async () => {
    const r = await s3Request(stack.minioEndpoint, cfg.region, 'GET', `/${cfg.buckets['artifact']}`, { query: 'versioning=' });
    expect(r.status).toBe(200);
    expect(r.body).toContain('Enabled');
  });
});
