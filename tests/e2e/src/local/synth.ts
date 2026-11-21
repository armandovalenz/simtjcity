// Reads the credential-free `cdk synth` output (infrastructure/cdk/cdk.out) and turns it into the
// facts the Local_Stack fakes need: Lambda environment variables and names, HTTP API routes, SSM
// limit parameters, state machine ASL and ECS task definitions. Nothing here is hand-copied from
// the infrastructure: a missing variable, route, parameter or state in the synthesized template
// shows up as a failing test, which is the point (the dev failures this suite guards against).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(here, '..', '..', '..', '..');
export const CDK_DIR = join(REPO_ROOT, 'infrastructure', 'cdk');
export const CDK_OUT = join(CDK_DIR, 'cdk.out');
const ACCOUNT = '000000000000';

interface Resource {
  Type: string;
  Properties: Record<string, unknown>;
}
interface Template {
  Resources: Record<string, Resource>;
  Outputs?: Record<string, { Value: unknown; Export?: { Name: string } }>;
}

export interface LocalNames {
  readonly region: string;
  readonly artifactBucket: string;
  /** Logical table base ('projects', 'simulations') to local table name. */
  readonly tableNames: Readonly<Record<string, string>>;
}

export interface LambdaFacts {
  readonly stack: string;
  readonly logicalId: string;
  /** `SimTJ-Dev-default-demand-trigger`. */
  readonly functionName: string;
  /** `default-demand-trigger`. */
  readonly componentId: string;
  readonly timeoutSeconds: number;
  readonly runtime: string;
  readonly handler: string;
  /** Environment as the deployed function would see it, resolved to local values. */
  readonly environment: Readonly<Record<string, string>>;
}

export interface MachineFacts {
  readonly name: string;
  readonly arn: string;
  readonly definition: AslDefinition;
}
export interface AslDefinition {
  readonly StartAt: string;
  readonly States: Record<string, Record<string, unknown>>;
  readonly TimeoutSeconds?: number;
}
export interface TaskDefFacts {
  readonly ref: string;
  readonly containerName: string;
  readonly command: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

export function ensureSynth(): void {
  if (existsSync(join(CDK_OUT, 'SimTJ-Dev-Api.template.json'))) return;
  const opts = { cwd: REPO_ROOT, stdio: 'pipe' as const };
  execFileSync(
    'pnpm',
    ['--filter', 'infrastructure', 'exec', 'tsc', '-p', 'tsconfig.build.json'],
    opts,
  );
  execFileSync(
    'pnpm',
    ['--filter', 'infrastructure', 'exec', 'cdk', 'synth', '-c', 'env=dev', '-q'],
    opts,
  );
}

export class Synth {
  private readonly templates = new Map<string, Template>();
  constructor(private readonly names: LocalNames) {
    ensureSynth();
    for (const f of readdirSync(CDK_OUT)) {
      const m = /^(SimTJ-Dev-[A-Za-z]+)\.template\.json$/.exec(f);
      if (m?.[1] !== undefined)
        this.templates.set(m[1], JSON.parse(readFileSync(join(CDK_OUT, f), 'utf8')) as Template);
    }
  }

  private template(stack: string): Template {
    const t = this.templates.get(stack);
    if (t === undefined) throw new Error(`E2E_SYNTH_MISSING_STACK: ${stack}`);
    return t;
  }

  private findExport(name: string): { stack: string; value: unknown } {
    for (const [stack, t] of this.templates) {
      for (const o of Object.values(t.Outputs ?? {}))
        if (o.Export?.Name === name) return { stack, value: o.Value };
    }
    throw new Error(`E2E_SYNTH_UNRESOLVED_IMPORT: ${name}`);
  }

  functionArn(name: string): string {
    return `arn:aws:lambda:${this.names.region}:${ACCOUNT}:function:${name}`;
  }
  machineArn(name: string): string {
    return `arn:aws:states:${this.names.region}:${ACCOUNT}:stateMachine:${name}`;
  }

  /** Resolves one CloudFormation value to its local meaning. Unknown intrinsics throw. */
  resolve(stack: string, value: unknown): string {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      throw new Error('E2E_SYNTH_BAD_VALUE');
    const v = value as Record<string, unknown>;
    if ('Ref' in v) return this.ref(stack, String(v['Ref']));
    if ('Fn::GetAtt' in v) {
      const [id, attr] = v['Fn::GetAtt'] as [string, string];
      return this.getAtt(stack, id, attr);
    }
    if ('Fn::ImportValue' in v) {
      const imported = this.findExport(this.resolve(stack, v['Fn::ImportValue']));
      return this.resolve(imported.stack, imported.value);
    }
    if ('Fn::Join' in v) {
      const [sep, parts] = v['Fn::Join'] as [string, unknown[]];
      return parts.map((p) => this.resolve(stack, p)).join(sep);
    }
    throw new Error(`E2E_SYNTH_UNSUPPORTED_INTRINSIC: ${Object.keys(v).join(',')}`);
  }

  private ref(stack: string, id: string): string {
    if (id === 'AWS::Partition') return 'aws';
    if (id === 'AWS::Region') return this.names.region;
    if (id === 'AWS::AccountId') return ACCOUNT;
    if (id === 'AWS::URLSuffix') return 'amazonaws.com';
    const r = this.template(stack).Resources[id];
    if (r === undefined) throw new Error(`E2E_SYNTH_UNRESOLVED_REF: ${stack}/${id}`);
    switch (r.Type) {
      case 'AWS::DynamoDB::GlobalTable':
      case 'AWS::DynamoDB::Table':
        return this.tableName(id);
      case 'AWS::S3::Bucket':
        return this.names.artifactBucket;
      case 'AWS::StepFunctions::StateMachine':
        return this.machineArn(String(r.Properties['StateMachineName']));
      case 'AWS::Lambda::Function':
        return String(r.Properties['FunctionName']);
      default:
        return `local-unresolved:${r.Type}:${id}`;
    }
  }

  private getAtt(stack: string, id: string, attr: string): string {
    const r = this.template(stack).Resources[id];
    if (r === undefined) throw new Error(`E2E_SYNTH_UNRESOLVED_GETATT: ${stack}/${id}`);
    if (r.Type === 'AWS::Lambda::Function' && attr === 'Arn')
      return this.functionArn(String(r.Properties['FunctionName']));
    if (r.Type === 'AWS::DynamoDB::GlobalTable' && attr === 'Arn')
      return `arn:aws:dynamodb:${this.names.region}:${ACCOUNT}:table/${this.tableName(id)}`;
    return `local-unresolved:${r.Type}:${id}.${attr}`;
  }

  private tableName(id: string): string {
    const base = id
      .replace(/[A-F0-9]{8}$/, '')
      .replace(/Table$/, '')
      .toLowerCase();
    const name = this.names.tableNames[base];
    if (name === undefined) throw new Error(`E2E_SYNTH_UNKNOWN_TABLE: ${id}`);
    return name;
  }

  lambdas(): LambdaFacts[] {
    const out: LambdaFacts[] = [];
    for (const [stack, t] of this.templates) {
      for (const [logicalId, r] of Object.entries(t.Resources)) {
        if (r.Type !== 'AWS::Lambda::Function') continue;
        const p = r.Properties;
        const functionName = str(p['FunctionName']);
        if (!functionName.startsWith('SimTJ-Dev-')) continue;
        const vars =
          (p['Environment'] as { Variables?: Record<string, unknown> } | undefined)?.Variables ??
          {};
        const environment: Record<string, string> = {};
        for (const [k, val] of Object.entries(vars)) environment[k] = this.resolve(stack, val);
        out.push({
          stack,
          logicalId,
          functionName,
          componentId: functionName.slice('SimTJ-Dev-'.length),
          timeoutSeconds: Number(p['Timeout'] ?? 3),
          runtime: str(p['Runtime']),
          handler: str(p['Handler']),
          environment,
        });
      }
    }
    return out;
  }

  /** `GET /projects/{projectId}` to the Lambda function name serving it, from the real HTTP API. */
  routes(): Map<string, string> {
    const t = this.template('SimTJ-Dev-Api');
    const functionOfIntegration = new Map<string, string>();
    for (const [id, r] of Object.entries(t.Resources)) {
      if (r.Type !== 'AWS::ApiGatewayV2::Integration') continue;
      const arn = this.resolve('SimTJ-Dev-Api', r.Properties['IntegrationUri']);
      functionOfIntegration.set(id, arn.slice(arn.lastIndexOf(':') + 1));
    }
    const out = new Map<string, string>();
    for (const r of Object.values(t.Resources)) {
      if (r.Type !== 'AWS::ApiGatewayV2::Route') continue;
      const target = this.resolve('SimTJ-Dev-Api', r.Properties['Target']);
      const integrationId = target.slice(target.lastIndexOf(':') + 1);
      const fn = functionOfIntegration.get(integrationId);
      if (fn !== undefined) out.set(String(r.Properties['RouteKey']), fn);
    }
    return out;
  }

  /** SSM parameters defined by the stacks, `/simtj/dev/limits/maxDemandTrips` to its value. */
  ssmParameters(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [stack, t] of this.templates) {
      for (const r of Object.values(t.Resources)) {
        if (r.Type !== 'AWS::SSM::Parameter') continue;
        try {
          out.set(String(r.Properties['Name']), this.resolve(stack, r.Properties['Value']));
        } catch {
          /* parameters that point at deployed endpoints are not served */
        }
      }
    }
    return out;
  }

  machine(name: string): MachineFacts {
    for (const [stack, t] of this.templates) {
      for (const r of Object.values(t.Resources)) {
        if (
          r.Type !== 'AWS::StepFunctions::StateMachine' ||
          r.Properties['StateMachineName'] !== name
        )
          continue;
        const text = this.resolve(stack, r.Properties['DefinitionString']);
        return { name, arn: this.machineArn(name), definition: JSON.parse(text) as AslDefinition };
      }
    }
    throw new Error(`E2E_SYNTH_MISSING_MACHINE: ${name}`);
  }

  /** ECS task definition by the `Ref` string the ASL carries (`TaskDefinition`). */
  taskDef(ref: string): TaskDefFacts {
    for (const [stack, t] of this.templates) {
      for (const [id, r] of Object.entries(t.Resources)) {
        if (r.Type !== 'AWS::ECS::TaskDefinition' || this.ref(stack, id) !== ref) continue;
        const c = (r.Properties['ContainerDefinitions'] as Record<string, unknown>[])[0] as Record<
          string,
          unknown
        >;
        const environment: Record<string, string> = {};
        for (const e of (c['Environment'] ?? []) as { Name: string; Value: unknown }[])
          environment[e.Name] = this.resolve(stack, e.Value);
        return {
          ref,
          containerName: String(c['Name']),
          command: ((c['Command'] ?? []) as unknown[]).map(String),
          environment,
        };
      }
    }
    throw new Error(`E2E_SYNTH_MISSING_TASKDEF: ${ref}`);
  }
}
