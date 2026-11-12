import { dynamo, type LocalStack } from './local-stack.js';
import type { LocalConfig } from './model.js';
import { s3Request } from './s3-lite.js';
/** Throws `E2E_LOCAL_STACK_UNHEALTHY: <substitute>` when the emulators do not behave like the real services. */
export async function storageSelfTest(stack: LocalStack, cfg: LocalConfig): Promise<void> {
  const bucket = cfg.buckets['artifact'];
  const key = `/${bucket}/self-test/${String(Date.now())}.txt`;
  const put = (): Promise<{ status: number }> => s3Request(stack.minioEndpoint, cfg.region, 'PUT', key, { body: 'x', headers: { 'if-none-match': '*' } });
  const first = await put();
  const second = await put();
  if (first.status !== 200 || second.status !== 412) throw new Error(`E2E_LOCAL_STACK_UNHEALTHY: minio (conditional put ${String(first.status)}/${String(second.status)})`);
  for (const t of stack.tables) {
    const d = await dynamo(stack.dynamoEndpoint, cfg.region, 'DescribeTable', { TableName: t });
    const gsis = ((d.json['Table'] as { GlobalSecondaryIndexes?: { IndexName: string }[] } | undefined)?.GlobalSecondaryIndexes ?? []).map((g) => g.IndexName);
    if (!gsis.includes('ProjectItemsIndex')) throw new Error(`E2E_LOCAL_STACK_UNHEALTHY: dynamodb-local (${t} lacks ProjectItemsIndex)`);
  }
}
