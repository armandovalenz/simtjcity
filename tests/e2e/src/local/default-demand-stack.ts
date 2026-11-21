// Local_Stack for the default-demand path (new study area -> default demand READY -> editor panel).
//
// REAL (same code and artifacts as dev): the esbuild Lambda bundles of services/api (area, project,
// default-demand, default-demand-trigger, version, artifact-access, both failure handlers), the
// Network_Preparer and Demand_Builder (python, via the container's own entrypoint.sh), netconvert,
// od2trips and duarouter from the eclipse-sumo wheel, the production conversion settings, the
// committed fixtures/zona-rio OSM, the NetworkPrep and DemandBuild ASL, Lambda environment variable
// names, HTTP API routes, SSM limits and CORS from `cdk synth`, the production CSP from `buildCsp`,
// and the apps/web test build.
// SUBSTITUTED (labeled): MinIO and DynamoDB Local for S3 and DynamoDB, SSM and Step Functions fakes
// (src/local/fakes.ts), Lambda host (child process, no Lambda runtime), API Gateway substitute with an
// unsigned-JWT authorizer, Fargate replaced by a local process (no image, no ARM64, no IAM).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Synth, ensureSynth, type LambdaFacts } from './synth.js';
import {
  loadLocalConfig,
  startLocalStack,
  type LocalStack,
  SYNTH_TEMPLATE,
} from './local-stack.js';
import { tablesFromTemplate } from './dynamo-tables.js';
import { startSfnFake, startSsmFake, type SfnFake, type SsmFake } from './fakes.js';
import { LOCAL_ACCESS_KEY, LOCAL_SECRET_KEY } from './s3-lite.js';
import {
  makeTls,
  startApiGateway,
  startWebServer,
  WEB_DIST_TEST,
  type ApiGateway,
  type WebServer,
} from './http-hosts.js';
import type { EmulatorEnv } from './lambda-host.js';
import { REPO_ROOT } from './synth.js';
import { execFileSync } from 'node:child_process';

/** Fixed so a global teardown can always `docker compose down` the project, whatever crashed. */
export const DD_RUN_ID = 'e2e-ddemand0';
export const E2E_CLIENT_ID = 'e2elocalclient';
export const USER_POOL_ID = 'us-west-2_E2ELocal';
export const ISSUER = `https://cognito-idp.us-west-2.amazonaws.com/${USER_POOL_ID}`;

export interface DefaultDemandStack {
  readonly stack: LocalStack;
  readonly synth: Synth;
  readonly lambdas: readonly LambdaFacts[];
  readonly ssm: SsmFake;
  readonly sfn: SfnFake;
  readonly api: ApiGateway;
  readonly web: WebServer;
  readonly artifactBucket: string;
  readonly region: string;
  stop(): Promise<void>;
}

/** A non-empty placeholder: the web reads three non-empty parts; nothing here verifies a signature. */
const SIGNATURE = 'bm90LXNpZ25lZC1lMmUtbG9jYWw';
/** Unsigned JWT pair the substitute authorizer and the web Session_Hook accept (`alg: none`). */
export function makeTokens(claims: { sub: string; role: string; name: string; email: string }): {
  idToken: string;
  accessToken: string;
  refreshToken: string;
} {
  const enc = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const header = enc({ alg: 'none', typ: 'JWT' });
  const idToken = `${header}.${enc({ iss: ISSUER, aud: E2E_CLIENT_ID, token_use: 'id', sub: claims.sub, exp, name: claims.name, email: claims.email, 'cognito:groups': [claims.role] })}.${SIGNATURE}`;
  const accessToken = `${header}.${enc({ iss: ISSUER, client_id: E2E_CLIENT_ID, token_use: 'access', sub: claims.sub, exp, 'cognito:groups': [claims.role] })}.${SIGNATURE}`;
  return { idToken, accessToken, refreshToken: 'e2e-local-refresh' };
}

export function sumoHome(): string {
  return execFileSync(
    join(REPO_ROOT, '.venv', 'bin', 'python'),
    ['-c', 'import sumo; print(sumo.SUMO_HOME)'],
    { encoding: 'utf8' },
  ).trim();
}

export async function startDefaultDemandStack(): Promise<DefaultDemandStack> {
  ensureSynth();
  const cfg = loadLocalConfig();
  const e2eRunId = DD_RUN_ID;
  const artifactBucket = cfg.buckets['artifact'];
  const tables = Object.fromEntries(
    tablesFromTemplate(SYNTH_TEMPLATE).map((t) => [
      t.TableName.replace('simtj-e2e-', ''),
      t.TableName,
    ]),
  );
  const synth = new Synth({ region: cfg.region, artifactBucket, tableNames: tables });
  const lambdas = synth.lambdas();
  const stack = await startLocalStack(cfg, e2eRunId);
  const started: { stop(): Promise<void> }[] = [];
  try {
    const ssm = await startSsmFake(synth.ssmParameters(), cfg.ports['ssm'] as number);
    started.push(ssm);
    const endpoints = {
      dynamodb: stack.dynamoEndpoint,
      s3: stack.minioEndpoint,
      ssm: ssm.endpoint,
      sfn: '',
    };
    const emulators = (): EmulatorEnv => ({
      region: cfg.region,
      endpoints,
      accessKey: LOCAL_ACCESS_KEY,
      secretKey: LOCAL_SECRET_KEY,
    });
    const sfn = await startSfnFake({
      port: cfg.ports['sfn'] as number,
      synth,
      lambdas,
      emulators,
      machines: ['SimTJ-Dev-NetworkPrep', 'SimTJ-Dev-DemandBuild'],
      containerEnv: {
        SIMTJ_FIXTURE_DIR: join(REPO_ROOT, 'fixtures', 'zona-rio'),
        SUMO_HOME: sumoHome(),
      },
    });
    started.push(sfn);
    endpoints.sfn = sfn.endpoint;

    const tls = makeTls(join(REPO_ROOT, 'tests', 'e2e', '.output', 'tls'));
    const webOrigin = `https://127.0.0.1:${String(cfg.ports['web'])}`;
    const apiDef = JSON.parse(
      readFileSync(
        join(REPO_ROOT, 'infrastructure', 'cdk', 'cdk.out', 'SimTJ-Dev-Api.template.json'),
        'utf8',
      ),
    ) as {
      Resources: Record<
        string,
        {
          Type: string;
          Properties: {
            CorsConfiguration?: { AllowHeaders: string[]; AllowMethods: string[]; MaxAge: number };
          };
        }
      >;
    };
    const corsDef = Object.values(apiDef.Resources).find((r) => r.Type === 'AWS::ApiGatewayV2::Api')
      ?.Properties.CorsConfiguration;
    if (corsDef === undefined)
      throw new Error('E2E_SYNTH_NO_CORS: HTTP API has no CorsConfiguration');
    const api = await startApiGateway({
      port: cfg.ports['apigw'] as number,
      tls,
      routes: synth.routes(),
      lambdas,
      emulators,
      webOrigin,
      cors: {
        allowHeaders: corsDef.AllowHeaders,
        allowMethods: corsDef.AllowMethods,
        maxAge: corsDef.MaxAge,
      },
      issuer: ISSUER,
      audience: E2E_CLIENT_ID,
    });
    started.push(api);
    const web = await startWebServer({
      port: cfg.ports['web'] as number,
      tls,
      distDir: WEB_DIST_TEST,
      apiOrigin: api.endpoint,
      artifactOrigin: stack.minioEndpoint,
      config: {
        envName: 'dev',
        apiBaseUrl: api.endpoint,
        cognitoRegion: 'us-west-2',
        cognitoUserPoolId: USER_POOL_ID,
        cognitoClientId: E2E_CLIENT_ID,
        cognitoDomain: 'https://auth.e2e-local.invalid/',
        iotEndpoint: 'e2elocal.iot.us-west-2.amazonaws.com',
        tileStyleUrl: `${webOrigin}/tiles/style.json`,
        tileApiKey: 'E2ELOCALKEY1234',
        tileAttribution: 'E2E local stub style (no basemap tiles)',
        fallbackMode: 'off',
        emailSandbox: true,
      },
      styleJson: {
        version: 8,
        name: 'e2e-local-stub',
        sources: {},
        layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8e6df' } }],
      },
    });
    started.push(web);
    return {
      stack,
      synth,
      lambdas,
      ssm,
      sfn,
      api,
      web,
      artifactBucket,
      region: cfg.region,
      stop: async () => {
        for (const s of started.reverse()) await s.stop();
        stack.stop();
      },
    };
  } catch (e) {
    for (const s of started.reverse()) await s.stop();
    stack.stop();
    throw e;
  }
}
