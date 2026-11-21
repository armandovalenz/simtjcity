// Derives DynamoDB Local table definitions from the credential-free `cdk synth` output.
import { readFileSync } from 'node:fs';
interface Attr { AttributeName: string; AttributeType: string }
interface Key { AttributeName: string; KeyType: string }
interface Gsi { IndexName: string; KeySchema: Key[] }
export interface TableDef {
  TableName: string;
  AttributeDefinitions: Attr[];
  KeySchema: Key[];
  GlobalSecondaryIndexes: { IndexName: string; KeySchema: Key[]; Projection: { ProjectionType: string } }[];
  BillingMode: 'PAY_PER_REQUEST';
}
export function tablesFromTemplate(templatePath: string): TableDef[] {
  const t = JSON.parse(readFileSync(templatePath, 'utf8')) as { Resources: Record<string, { Type: string; Properties: Record<string, unknown> }> };
  const out: TableDef[] = [];
  for (const [id, r] of Object.entries(t.Resources)) {
    if (r.Type !== 'AWS::DynamoDB::GlobalTable' && r.Type !== 'AWS::DynamoDB::Table') continue;
    const p = r.Properties as { AttributeDefinitions: Attr[]; KeySchema: Key[]; GlobalSecondaryIndexes?: Gsi[] };
    const base = id.replace(/[A-F0-9]{8}$/, '').replace(/Table$/, '').toLowerCase();
    out.push({
      TableName: `simtj-e2e-${base}`,
      AttributeDefinitions: p.AttributeDefinitions,
      KeySchema: p.KeySchema,
      GlobalSecondaryIndexes: (p.GlobalSecondaryIndexes ?? []).map((g) => ({ IndexName: g.IndexName, KeySchema: g.KeySchema, Projection: { ProjectionType: 'ALL' } })),
      BillingMode: 'PAY_PER_REQUEST',
    });
  }
  return out;
}
