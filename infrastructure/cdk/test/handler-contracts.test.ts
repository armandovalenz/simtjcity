// Handler contracts: what the deployed code reads must be what the stacks provide.
//
//  1. Every `os.environ` read in the two product agents' Python sources is set on
//     the Lambda function or AgentCore runtime that runs that code.
//  2. `lib/routes.ts` and the handlers' dispatchers serve exactly the same route
//     keys, and each route is mapped to the function whose dispatcher serves it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import cdkJson from '../cdk.json' with { type: 'json' };
import { type InfraConfig, loadConfig } from '../lib/config.js';
import { ROUTES } from '../lib/routes.js';
import { AgentsStack } from '../lib/stacks/agents-stack.js';
import { ApiStack } from '../lib/stacks/api-stack.js';
import { AuthStack } from '../lib/stacks/auth-stack.js';
import { CostStack } from '../lib/stacks/cost-stack.js';
import { ImagesStack } from '../lib/stacks/images-stack.js';
import { MetadataStack } from '../lib/stacks/metadata-stack.js';
import { NetworkStack } from '../lib/stacks/network-stack.js';
import { SimulationStack } from '../lib/stacks/simulation-stack.js';
import { StorageStack } from '../lib/stacks/storage-stack.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;
const ENVS = ['dev', 'demo'] as const;
type Env = (typeof ENVS)[number];
type Agent = 'planning' | 'evaluation';
const AGENTS: readonly Agent[] = ['planning', 'evaluation'];

function configFor(env: Env): InfraConfig {
  return loadConfig(
    {
      tryGetContext: (key: string): unknown =>
        key === 'environments' ? COMMITTED : ({ env, region: 'us-west-2' } as never)[key],
    },
    {},
  );
}

function build(env: Env): { api: Template; agents: Template; config: InfraConfig } {
  const config = configFor(env);
  const prefix = config.envPrefix;
  const app = new App();
  const auth = new AuthStack(app, `${prefix}Auth`, { config });
  const images = new ImagesStack(app, `${prefix}Images`, { config });
  const agents = new AgentsStack(app, `${prefix}Agents`, {
    config,
    repositories: { planning: images.planningRepository, evaluation: images.evaluationRepository },
  });
  const network = new NetworkStack(app, `${prefix}Network`, { config });
  const storage = new StorageStack(app, `${prefix}Storage`, { config });
  const metadata = new MetadataStack(app, `${prefix}Metadata`, { config });
  const cost = new CostStack(app, `${prefix}Cost`, { config });
  const simulation = new SimulationStack(app, `${prefix}Simulation`, {
    config,
    sumoRepository: images.sumoRepository,
    ownerSpec: 'simulation-lifecycle',
    vpc: network.vpc,
    taskSecurityGroup: network.taskSecurityGroup,
    artifactBucket: storage.artifactBucket,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
    limits: cost.limits,
    iotDataEndpoint: 'a1b2c3d4e5f6g7-ats.iot.us-west-2.amazonaws.com',
  });
  const api = new ApiStack(app, `${prefix}Api`, {
    config,
    userPool: auth.userPool,
    acceptedClientIds: auth.acceptedClientIds,
    artifactBucket: storage.artifactBucket,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
    runFunctions: {
      runCreate: simulation.functionsById['run-create'].fn,
      runRead: simulation.functionsById['run-read'].fn,
      runCancel: simulation.functionsById['run-cancel'].fn,
    },
    jobStateMachineArns: {
      networkPrep: simulation.networkPrepStateMachine.stateMachine.stateMachineArn,
      demandBuild: simulation.demandBuildStateMachine.stateMachine.stateMachineArn,
    },
    agents: agents.runtimes,
  });
  return { api: Template.fromStack(api), agents: Template.fromStack(agents), config };
}

function lambdaEnv(template: Template, name: string): Record<string, unknown> {
  for (const fn of Object.values(template.findResources('AWS::Lambda::Function'))) {
    const props = (fn as { Properties: Record<string, unknown> }).Properties;
    if (props['FunctionName'] === name) {
      return (
        (props['Environment'] as { Variables?: Record<string, unknown> } | undefined)?.Variables ??
        {}
      );
    }
  }
  throw new Error(`function ${name} not found`);
}

function runtimeEnv(template: Template, agent: Agent): Record<string, unknown> {
  for (const rt of Object.values(template.findResources('AWS::BedrockAgentCore::Runtime'))) {
    const props = (rt as { Properties: Record<string, unknown> }).Properties;
    if (String(props['AgentRuntimeName']).endsWith(`_${agent}`)) {
      return props['EnvironmentVariables'] as Record<string, unknown>;
    }
  }
  throw new Error(`runtime ${agent} not found`);
}

// ---------------------------------------------------------------------------
// Python environment reads
// ---------------------------------------------------------------------------

/** Env var names a Python source reads, resolving `NAME: Final = "X"` constants. */
function envReads(source: string): Set<string> {
  const constants = new Map<string, string>();
  for (const m of source.matchAll(/^([A-Z_][A-Z0-9_]*)(?:\s*:\s*[\w.[\]]+)?\s*=\s*"([^"]*)"/gm)) {
    constants.set(m[1] as string, m[2] as string);
  }
  const names = new Set<string>();
  for (const m of source.matchAll(/os\.environ\[\s*"([^"]+)"\s*\]/g)) names.add(m[1] as string);
  for (const m of source.matchAll(/os\.(?:environ\.get|getenv)\(\s*"([^"]+)"/g)) {
    names.add(m[1] as string);
  }
  for (const m of source.matchAll(/os\.(?:environ\.get|getenv)\(\s*([A-Z_][A-Z0-9_]*)\s*[,)]/g)) {
    const value = constants.get(m[1] as string);
    if (value === undefined) throw new Error(`unresolved env constant ${String(m[1])}`);
    names.add(value);
  }
  return names;
}

function pyFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return pyFiles(full);
    return entry.name.endsWith('.py') && !/^test_|_test\.py$/.test(entry.name) ? [full] : [];
  });
}

function readsOf(files: readonly string[]): Set<string> {
  return new Set(files.flatMap((f) => [...envReads(readFileSync(f, 'utf8'))]));
}

const pkg = (agent: Agent): string =>
  join(REPO, 'services/agents', agent, 'src', `simtj_${agent}_agent`);

/** Variables the Lambda service itself provides; the stack does not set them. */
const LAMBDA_PROVIDED = new Set(['AWS_REGION']);

describe('product agent environment contract', () => {
  it('finds the reads this test is meant to guard (self-check of the parser)', () => {
    expect(readsOf([join(pkg('planning'), 'api/handler.py')])).toEqual(
      new Set([
        'PROJECTS_TABLE',
        'ARTIFACT_BUCKET',
        'LIMITS_PARAMETER_PREFIX',
        'PLANNING_WORKER_FUNCTION',
      ]),
    );
    expect(readsOf([join(pkg('planning'), 'agent/app.py')])).toEqual(
      new Set(['BEDROCK_MODEL_ID', 'AWS_REGION', 'SIMTJ_ENV_NAME']),
    );
  });

  it.each(ENVS)('sets every variable the AI Lambda handlers read in %s', (env) => {
    const { api, config } = build(env);
    for (const agent of AGENTS) {
      for (const kind of ['api', 'worker'] as const) {
        const reads = readsOf([join(pkg(agent), kind, 'handler.py')]);
        const provided = lambdaEnv(api, `${config.envPrefix}${agent}-${kind}`);
        const missing = [...reads].filter((n) => !LAMBDA_PROVIDED.has(n) && !(n in provided));
        expect(missing, `${agent}-${kind} is missing env vars`).toEqual([]);
      }
    }
  });

  it.each(ENVS)('sets every variable the AgentCore runtime code reads in %s', (env) => {
    const { agents } = build(env);
    const sources = {
      planning: [...pyFiles(join(pkg('planning'), 'tools')), join(pkg('planning'), 'agent/app.py')],
      evaluation: [join(pkg('evaluation'), 'agent/app.py'), join(pkg('evaluation'), 'evidence.py')],
    } as const;
    for (const agent of AGENTS) {
      const provided = runtimeEnv(agents, agent);
      const missing = [...readsOf(sources[agent])].filter((n) => !(n in provided));
      expect(missing, `${agent} runtime is missing env vars`).toEqual([]);
    }
  });

  it.each(ENVS)('gives the AI functions the values the code expects in %s', (env) => {
    const { api, agents, config } = build(env);
    const p = config.envPrefix;
    expect(lambdaEnv(api, `${p}planning-api`)['PLANNING_WORKER_FUNCTION']).toBe(
      `${p}planning-worker`,
    );
    expect(lambdaEnv(api, `${p}evaluation-api`)['EVALUATION_WORKER_FUNCTION']).toBe(
      `${p}evaluation-worker`,
    );
    expect(lambdaEnv(api, `${p}planning-api`)['LIMITS_PARAMETER_PREFIX']).toBe(
      `/simtj/${env}/limits`,
    );
    expect(lambdaEnv(api, `${p}evaluation-worker`)['BEDROCK_MODEL_ID']).toBe(
      config.bedrock.inferenceProfileId,
    );
    for (const agent of AGENTS) {
      expect(
        lambdaEnv(api, `${p}${agent}-worker`)[`${agent.toUpperCase()}_RUNTIME_ARN`],
      ).toBeDefined();
      expect(runtimeEnv(agents, agent)['AWS_REGION']).toBe(config.region);
    }
    expect(runtimeEnv(agents, 'planning')['SIMTJ_ENV_NAME']).toBe(env);
    expect(lambdaEnv(api, `${p}evaluation-api`)['API_BASE_URL_PARAMETER']).toBe(
      `/simtj/${env}/evaluation/apiBaseUrl`,
    );
  });
  // The env var only names the parameter; the handler then calls
  // `ssm:GetParameter` on it at cold start. A function that carries the name but
  // not the grant fails every cold start with AccessDeniedException (the
  // evaluation-api regression this guards).
  it.each(ENVS)(
    'grants ssm:GetParameter on the exact API_BASE_URL_PARAMETER of every function that carries it in %s',
    (env) => {
      const { api } = build(env);
      const carriers = apiBaseUrlCarriers(api);
      // Self-check: the guard must see the functions that read the parameter.
      const p = configFor(env).envPrefix;
      expect(carriers.map((c) => c.name)).toEqual(
        expect.arrayContaining([`${p}evaluation-api`, `${p}evaluation-worker`]),
      );
      for (const { name, roleId, parameter } of carriers) {
        const granted = roleStatements(api, roleId).some(
          (s) =>
            s.Effect === 'Allow' &&
            asList(s.Action).includes('ssm:GetParameter') &&
            asList(s.Resource).some((r) => flattenArn(r).endsWith(`:parameter${parameter}`)),
        );
        expect(granted, `${name} reads ${parameter} but its role lacks ssm:GetParameter`).toBe(
          true,
        );
      }
    },
  );
});
interface PolicyStatementJson {
  Effect: string;
  Action: string | string[];
  Resource: unknown;
}
const asList = <T>(v: T | T[]): T[] => (Array.isArray(v) ? v : [v]);
/** Render a template ARN (`Fn::Join` with `Ref` tokens) as a string; tokens become `*`. */
function flattenArn(value: unknown): string {
  if (typeof value === 'string') return value;
  const join = (value as { 'Fn::Join'?: [string, unknown[]] })['Fn::Join'];
  if (join !== undefined) return join[1].map(flattenArn).join(join[0]);
  return '*';
}
/** The Lambda functions whose env carries `API_BASE_URL_PARAMETER`, with their role logical id. */
function apiBaseUrlCarriers(
  template: Template,
): { name: string; roleId: string; parameter: string }[] {
  const out: { name: string; roleId: string; parameter: string }[] = [];
  for (const fn of Object.values(template.findResources('AWS::Lambda::Function'))) {
    const props = (fn as { Properties: Record<string, unknown> }).Properties;
    const vars =
      (props['Environment'] as { Variables?: Record<string, unknown> } | undefined)?.Variables ??
      {};
    const parameter = vars['API_BASE_URL_PARAMETER'];
    if (typeof parameter !== 'string') continue;
    const role = props['Role'] as { 'Fn::GetAtt'?: [string, string] };
    const roleId = role['Fn::GetAtt']?.[0];
    if (roleId === undefined) throw new Error(`${String(props['FunctionName'])} has no stack role`);
    out.push({ name: String(props['FunctionName']), roleId, parameter });
  }
  return out;
}
/** Every policy statement attached to a role: inline `Policies` and `AWS::IAM::Policy` resources. */
function roleStatements(template: Template, roleId: string): PolicyStatementJson[] {
  const statements: PolicyStatementJson[] = [];
  const role = template.findResources('AWS::IAM::Role')[roleId] as
    | { Properties?: { Policies?: { PolicyDocument: { Statement: PolicyStatementJson[] } }[] } }
    | undefined;
  for (const p of role?.Properties?.Policies ?? []) statements.push(...p.PolicyDocument.Statement);
  for (const policy of Object.values(template.findResources('AWS::IAM::Policy'))) {
    const props = (
      policy as {
        Properties: {
          Roles?: { Ref?: string }[];
          PolicyDocument: { Statement: PolicyStatementJson[] };
        };
      }
    ).Properties;
    if ((props.Roles ?? []).some((r) => r.Ref === roleId)) {
      statements.push(...props.PolicyDocument.Statement);
    }
  }
  return statements;
}

// ---------------------------------------------------------------------------
// Route table versus dispatchers
// ---------------------------------------------------------------------------

const API_HANDLERS = [
  'allowlist-admin',
  'approval',
  'area',
  'artifact-access',
  'default-demand',
  'demand-input',
  'helper',
  'membership',
  'project-delete-api',
  'project',
  'version',
  'zone-set',
] as const;

/**
 * Loads a service module by repo-relative path. The path is a runtime value so
 * the infrastructure `tsc` project does not pull the services into its rootDir.
 */
async function load<T>(relativePath: string): Promise<T> {
  return (await import(/* @vite-ignore */ join(REPO, relativePath))) as T;
}

/** The route keys each routed component's code serves, read from the real dispatchers. */
async function servedRoutes(): Promise<Map<string, Set<string>>> {
  const served = new Map<string, Set<string>>();
  const { routesOf } = await load<{ routesOf: (d: object) => Record<string, unknown> | undefined }>(
    'services/api/src/http/dispatch.ts',
  );
  for (const id of API_HANDLERS) {
    const mod = await load<{ handler: object }>(`services/api/src/handlers/${id}.ts`);
    const routes = routesOf(mod.handler);
    if (routes === undefined) throw new Error(`${id} handler is not a dispatcher`);
    served.set(id, new Set(Object.keys(routes)));
  }
  const literal = /'((?:GET|POST|PUT|DELETE) \/[^']*)'/g;
  const fromSource = (file: string): Set<string> =>
    new Set(
      [...readFileSync(join(REPO, file), 'utf8').matchAll(literal)].map((m) => m[1] as string),
    );
  // Simulation handlers name their route keys as string literals.
  served.set('run-create', new Set(['POST /runs']));
  served.set('run-cancel', new Set(['POST /runs/{runId}/cancel']));
  served.set('run-read', fromSource('services/simulation/src/handlers/run-read.ts'));
  const { ROUTE_TABLE } = await load<{ ROUTE_TABLE: readonly string[] }>(
    'services/comparison/src/handler.ts',
  );
  served.set('comparison', new Set(ROUTE_TABLE));
  for (const agent of AGENTS) {
    const source = readFileSync(join(pkg(agent), 'api/handler.py'), 'utf8');
    served.set(
      `${agent}-api`,
      new Set(
        [...source.matchAll(/_ROUTE: Final = "([A-Z]+ \/[^"]*)"/g)].map((m) => m[1] as string),
      ),
    );
  }
  return served;
}

const tableRoutes = (): Map<string, string> =>
  new Map(ROUTES.flatMap((r) => r.methods.map((m) => [`${m} ${r.path}`, r.component] as const)));

describe('route table versus handler dispatchers', () => {
  it('serves every routed key, from the function whose dispatcher handles it', async () => {
    const served = await servedRoutes();
    const owner = new Map<string, string>();
    for (const [component, keys] of served) {
      for (const key of keys) {
        expect(owner.has(key), `${key} is served by two functions`).toBe(false);
        owner.set(key, component);
      }
    }
    const table = tableRoutes();
    const unrouted = [...owner.keys()].filter((k) => !table.has(k)).sort();
    const unserved = [...table.keys()].filter((k) => !owner.has(k)).sort();
    expect(unrouted, 'handler routes missing from routes.ts').toEqual([]);
    expect(unserved, 'routes.ts routes no handler serves').toEqual([]);
    const misrouted = [...table].filter(([key, component]) => owner.get(key) !== component);
    expect(
      misrouted.map(
        ([key, component]) => `${key} -> ${component} (served by ${String(owner.get(key))})`,
      ),
    ).toEqual([]);
  });
});
