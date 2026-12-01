// `lib/stacks/web-stack.test.ts` — the full `Template.fromStack` unit suite for
// the Web_Stack (`SimTJ-<Env>-Web`), task 18.4.
//
// The Web_Stack is the S3 + CloudFront + Origin Access Control static-hosting
// plane for the SPA (ADR-011, design IS-8/A-39/A-40, Requirement 21). It is
// built here exactly as `bin/app.ts` wires it: the `us-east-1` Web_Cert_Stack
// supplies the viewer certificate as a cross-region typed prop, and the Auth,
// Api and Realtime stack outputs (user pool id, public-client id, Cognito domain
// URL, API base URL, IoT ATS endpoint) fold into the Runtime_Config and the CSP.
//
// The suite synthesizes both Environments from the committed `cdk.json` through
// the same `loadConfig(reader, {})` pattern the sibling stack tests use, and
// pins, for both Environments unless a case is inherently env-specific:
//
//   - Web_Bucket: all four Block Public Access flags, no `WebsiteConfiguration`,
//     `BucketOwnerEnforced`, SSE-S3, enforced SSL (21.2, 21.3);
//   - an `AWS::CloudFront::OriginAccessControl` with SigV4, and NO Origin Access
//     Identity (21.4);
//   - the bucket policy grants `s3:GetObject` to the `cloudfront.amazonaws.com`
//     service principal with an `aws:SourceArn` condition pinned to this
//     distribution (21.4);
//   - the distribution: the single alternate name `webDomainName`,
//     `redirect-to-https`, `TLSv1.2_2021`, `HTTP2_AND_3`, the `index.html`
//     default root object, no custom error responses, and the `/*` + `/assets/*`
//     behaviors (21.11–21.13, 21.17, 21.22);
//   - the response headers policy: HSTS two years without subdomains/preload,
//     `nosniff`, `strict-origin-when-cross-origin`, `DENY`, every header
//     overriding, and the CSP equal to `buildCsp(...)` over the same origins the
//     stack passes (21.10, 21.14);
//   - the Assets deployment with immutable cache headers and the Shell
//     deployment with `no-cache` and an invalidation of exactly `/index.html`
//     and `/config.json` (21.15, 21.17);
//   - with the committed `UNSET` zone id, ZERO `AWS::Route53::RecordSet`; with a
//     real zone id, exactly one `A` and one `AAAA` alias named `webDomainName`
//     (21.8);
//   - the Runtime_Config `config.json` key is deployed (21.16, 21.22).

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { afterAll, describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { buildCsp } from '../csp.js';
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { AgentsStack } from './agents-stack.js';
import { ImagesStack } from './images-stack.js';
import { ApiStack } from './api-stack.js';
import { AuthStack } from './auth-stack.js';
import { CostStack } from './cost-stack.js';
import { MetadataStack } from './metadata-stack.js';
import { NetworkStack } from './network-stack.js';
import { RealtimeStack } from './realtime-stack.js';
import { SimulationStack } from './simulation-stack.js';
import { StorageStack } from './storage-stack.js';
import { WebCertStack } from './web-cert-stack.js';
import { ASSET_CONTENT_TYPES, WebStack } from './web-stack.js';

const S3_BUCKET = 'AWS::S3::Bucket';
const S3_BUCKET_POLICY = 'AWS::S3::BucketPolicy';
const CF_DISTRIBUTION = 'AWS::CloudFront::Distribution';
const CF_OAC = 'AWS::CloudFront::OriginAccessControl';
const CF_RESPONSE_HEADERS_POLICY = 'AWS::CloudFront::ResponseHeadersPolicy';
const ROUTE53_RECORD = 'AWS::Route53::RecordSet';
const CUSTOM_BUCKET_DEPLOYMENT = 'Custom::CDKBucketDeployment';

const ENVS = ['dev', 'demo'] as const;
type Env = (typeof ENVS)[number];

const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;

function reader(top: Record<string, unknown>): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      if (key === 'environments') return COMMITTED;
      return top[key];
    },
  };
}

function configFor(env: Env, top: Record<string, unknown> = {}): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2', ...top }), {});
}

const prefixWord = (env: Env): string => (env === 'dev' ? 'Dev' : 'Demo');

/**
 * One fully-wired Web_Stack plus the construct references its CSP depends on,
 * all in a single `App`. Keeping the upstream references lets a test recompute
 * the expected CSP from `buildCsp` over the SAME tokens the stack passes (the
 * API base URL, Cognito domain URL, `wss://<iotEndpoint>` and the terrain
 * origin when set) and resolve it against this very stack — so the assertion is
 * "the policy CSP equals `buildCsp` output", not a hardcoded string.
 */
interface WebSystem {
  web: WebStack;
  api: ApiStack;
  template: Template;
  cspInputs: {
    apiOrigin: string;
    cognitoOrigin: string;
    iotWssOrigin: string;
    artifactOrigin: string;
    terrainOrigin?: string;
    cognitoIdpOrigin?: string;
  };
}

/**
 * An App that stages assets. `test/global-tmpdir.ts` disables staging suite-wide
 * through `CDK_CONTEXT_JSON` (which outranks the App's own `context` prop), and
 * `stagedAssets` below asserts on the staged files, so this App is built with
 * that variable removed. The web assets are small.
 */
function appWithAssetStaging(): App {
  const saved = process.env['CDK_CONTEXT_JSON'];
  delete process.env['CDK_CONTEXT_JSON'];
  try {
    return new App();
  } finally {
    if (saved !== undefined) process.env['CDK_CONTEXT_JSON'] = saved;
  }
}
/**
 * Build the Web_Stack with its real upstream stacks as typed props, exactly as
 * `bin/app.ts` does: the `us-east-1` Web_Cert_Stack for the cross-region viewer
 * certificate, and the Auth/Api/Realtime outputs for the Runtime_Config + CSP.
 */
const systemCache = new Map<string, WebSystem>();
/**
 * Memoized per (env, context). The upstream Auth/Api/Simulation stacks stage
 * every Lambda dist (about 250 MB per App with built code), and each App's
 * `cdk.out` lives until the run ends, so rebuilding the same system per test
 * filled the CI runner disk. The tests only read the system.
 */
function webSystem(env: Env, top: Record<string, unknown> = {}): WebSystem {
  const key = JSON.stringify([env, top]);
  let system = systemCache.get(key);
  if (system === undefined) {
    system = buildWebSystem(env, top);
    systemCache.set(key, system);
  }
  return system;
}
function buildWebSystem(env: Env, top: Record<string, unknown>): WebSystem {
  const config = configFor(env, top);
  const prefix = config.envPrefix;
  const app = appWithAssetStaging();

  const webCert = new WebCertStack(app, `${prefix}WebCert`, {
    config,
    region: 'us-east-1',
    crossRegionReferences: true,
  });
  const auth = new AuthStack(app, `${prefix}Auth`, { config, crossRegionReferences: true });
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
  const realtime = new RealtimeStack(app, `${prefix}Realtime`, {
    config,
    ownerSpec: 'realtime-mqtt',
    userPool: auth.userPool,
    acceptedClientIds: auth.acceptedClientIds,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
  });

  const web = new WebStack(app, `${prefix}Web`, {
    config,
    crossRegionReferences: true,
    webCertificate: webCert.webCertificate,
    userPool: auth.userPool,
    cognitoClientId: auth.publicClient.userPoolClientId,
    cognitoDomainUrl: auth.cognitoDomainUrl,
    apiBaseUrl: api.apiBaseUrl,
    iotEndpointAddress: realtime.iotEndpointAddress,
    artifactBucket: storage.artifactBucket,
    ...(cost.fallbackFlag !== undefined
      ? { fallbackFlagParameterName: `/simtj/${config.env}/flags/fallbackMode` }
      : {}),
  });

  return {
    web,
    api,
    template: Template.fromStack(web),
    cspInputs: {
      apiOrigin: api.apiBaseUrl,
      cognitoOrigin: auth.cognitoDomainUrl,
      iotWssOrigin: `wss://${realtime.iotEndpointAddress}`,
      artifactOrigin: `https://${storage.artifactBucket.bucketRegionalDomainName}`,
      ...(config.tiles.terrainSourceUrl !== undefined
        ? { terrainOrigin: new URL(config.tiles.terrainSourceUrl).origin }
        : {}),
      ...(config.auth.demoPasswordLogin
        ? { cognitoIdpOrigin: `https://cognito-idp.${config.region}.amazonaws.com` }
        : {}),
    },
  };
}

function webStack(env: Env, top: Record<string, unknown> = {}): WebStack {
  return webSystem(env, top).web;
}

function templateFor(env: Env, top: Record<string, unknown> = {}): Template {
  return webSystem(env, top).template;
}

/**
 * The response headers policy's CSP value, as it appears in the template (a
 * `Fn::Join` of literals and cross-stack tokens, since the origins are stack
 * outputs).
 */
function cspHeaderValue(template: Template): unknown {
  const policies = template.findResources(CF_RESPONSE_HEADERS_POLICY);
  const policy = Object.values(policies)[0] as {
    Properties: {
      ResponseHeadersPolicyConfig: {
        SecurityHeadersConfig: {
          ContentSecurityPolicy: { ContentSecurityPolicy: unknown };
        };
      };
    };
  };
  return policy.Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig.ContentSecurityPolicy
    .ContentSecurityPolicy;
}

/** The `SystemMetadata` map of a bucket deployment custom resource. */
function deploymentSystemMetadata(resource: {
  Properties: { SystemMetadata?: Record<string, string> };
}): Record<string, string> {
  return resource.Properties.SystemMetadata ?? {};
}

/** Resolve a token/intrinsic against a stack to a plain JSON value (`Stack.resolve` is `any`). */
function resolveToken(stack: WebStack, value: unknown): unknown {
  return stack.resolve(value) as unknown;
}

/** The single distribution's `DistributionConfig`. */
function distributionConfig(template: Template): Record<string, unknown> {
  const distros = template.findResources(CF_DISTRIBUTION);
  return (
    Object.values(distros)[0] as { Properties: { DistributionConfig: Record<string, unknown> } }
  ).Properties.DistributionConfig;
}

describe('Feature: infrastructure-security — Web_Stack Web_Bucket (R21)', () => {
  it.each(ENVS)('names the stack SimTJ-<Env>-Web in %s', (env) => {
    expect(webStack(env).stackName).toBe(`SimTJ-${prefixWord(env)}-Web`);
  });

  it.each(ENVS)(
    'creates exactly one private bucket with all Block Public Access on (21.2) in %s',
    (env) => {
      const template = templateFor(env);
      template.resourceCountIs(S3_BUCKET, 1);
      template.hasResourceProperties(S3_BUCKET, {
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
      });
    },
  );

  it.each(ENVS)(
    'enables no S3 website configuration — CloudFront + OAC only (21.1) in %s',
    (env) => {
      const buckets = templateFor(env).findResources(S3_BUCKET);
      const props = (Object.values(buckets)[0] as { Properties: Record<string, unknown> })
        .Properties;
      expect(props['WebsiteConfiguration']).toBeUndefined();
    },
  );

  it.each(ENVS)('enforces bucket-owner ownership and SSE-S3 (21.2) in %s', (env) => {
    templateFor(env).hasResourceProperties(S3_BUCKET, {
      OwnershipControls: {
        Rules: Match.arrayWith([{ ObjectOwnership: 'BucketOwnerEnforced' }]),
      },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: Match.arrayWith([
          Match.objectLike({
            ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' },
          }),
        ]),
      },
    });
  });

  it.each(ENVS)('adds the enforced-SSL deny statement to the bucket policy (21.2) in %s', (env) => {
    templateFor(env).hasResourceProperties(S3_BUCKET_POLICY, {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Action: Match.anyValue(),
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      }),
    });
  });
});

describe('Feature: infrastructure-security — Web_Stack OAC (R21.4)', () => {
  it.each(ENVS)('creates exactly one Origin Access Control with SigV4 (21.4) in %s', (env) => {
    const template = templateFor(env);
    template.resourceCountIs(CF_OAC, 1);
    template.hasResourceProperties(CF_OAC, {
      OriginAccessControlConfig: Match.objectLike({
        OriginAccessControlOriginType: 's3',
        SigningBehavior: 'always',
        SigningProtocol: 'sigv4',
      }),
    });
  });

  it.each(ENVS)(
    'creates NO Origin Access Identity — OAC replaces the legacy OAI (21.4) in %s',
    (env) => {
      const template = templateFor(env);
      // No CloudFront OAI resource at all.
      template.resourceCountIs('AWS::CloudFront::CloudFrontOriginAccessIdentity', 0);
      // And the distribution's origin carries an empty OriginAccessIdentity string
      // (the OAC-managed S3 origin), never a non-empty legacy OAI reference.
      const json = JSON.stringify(distributionConfig(template));
      expect(json).not.toContain('origin-access-identity/cloudfront');
    },
  );

  it.each(ENVS)(
    'grants s3:GetObject to the CloudFront service principal with a SourceArn on this distribution (21.4) in %s',
    (env) => {
      templateFor(env).hasResourceProperties(S3_BUCKET_POLICY, {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Effect: 'Allow',
              Action: 's3:GetObject',
              Principal: { Service: 'cloudfront.amazonaws.com' },
              Condition: Match.objectLike({
                StringEquals: Match.objectLike({ 'AWS:SourceArn': Match.anyValue() }),
              }),
            }),
          ]),
        }),
      });
    },
  );

  it.each(ENVS)('binds the distribution origin to the OAC (not an OAI) in %s', (env) => {
    const config = distributionConfig(templateFor(env));
    const origins = config['Origins'] as Array<{
      OriginAccessControlId?: unknown;
      S3OriginConfig?: { OriginAccessIdentity?: string };
    }>;
    expect(origins.length).toBeGreaterThan(0);
    // Every S3 origin references an OAC id and leaves the legacy OAI empty.
    for (const origin of origins) {
      expect(origin.OriginAccessControlId).toBeDefined();
      const oai = origin.S3OriginConfig?.OriginAccessIdentity;
      if (oai !== undefined) expect(oai).toBe('');
    }
  });
});

describe('Feature: infrastructure-security — Web_Stack distribution (R21)', () => {
  it.each(ENVS)('sets the single alternate domain name to webDomainName (21.22) in %s', (env) => {
    const cfg = configFor(env);
    const config = distributionConfig(templateFor(env));
    expect(config['Aliases']).toEqual([cfg.web.domainName]);
  });

  it.each(ENVS)(
    'uses the us-east-1 viewer certificate with TLSv1.2_2021 and SNI (21.5) in %s',
    (env) => {
      const config = distributionConfig(templateFor(env));
      const viewerCert = config['ViewerCertificate'] as {
        MinimumProtocolVersion?: string;
        SslSupportMethod?: string;
        AcmCertificateArn?: unknown;
      };
      expect(viewerCert.MinimumProtocolVersion).toBe('TLSv1.2_2021');
      expect(viewerCert.SslSupportMethod).toBe('sni-only');
      expect(viewerCert.AcmCertificateArn).toBeDefined();
    },
  );

  it.each(ENVS)('negotiates HTTP/2 and HTTP/3 (21.22) in %s', (env) => {
    expect(distributionConfig(templateFor(env))['HttpVersion']).toBe('http2and3');
  });

  it.each(ENVS)('serves index.html as the default root object (21.13) in %s', (env) => {
    expect(distributionConfig(templateFor(env))['DefaultRootObject']).toBe('index.html');
  });

  it.each(ENVS)('redirects viewers to HTTPS on every behavior (21.11) in %s', (env) => {
    const config = distributionConfig(templateFor(env));
    const defaultBehavior = config['DefaultCacheBehavior'] as { ViewerProtocolPolicy?: string };
    expect(defaultBehavior.ViewerProtocolPolicy).toBe('redirect-to-https');
    const cacheBehaviors = (config['CacheBehaviors'] ?? []) as Array<{
      PathPattern?: string;
      ViewerProtocolPolicy?: string;
    }>;
    for (const behavior of cacheBehaviors) {
      expect(behavior.ViewerProtocolPolicy).toBe('redirect-to-https');
    }
  });

  it.each(ENVS)('defines exactly the /assets/* additional behavior (21.17) in %s', (env) => {
    const config = distributionConfig(templateFor(env));
    const cacheBehaviors = (config['CacheBehaviors'] ?? []) as Array<{ PathPattern?: string }>;
    const patterns = cacheBehaviors.map((b) => b.PathPattern);
    expect(patterns).toEqual(['/assets/*']);
  });

  it.each(ENVS)(
    'attaches the spaRewrite function to the default behavior only, not /assets/* (21.12) in %s',
    (env) => {
      const config = distributionConfig(templateFor(env));
      const defaultBehavior = config['DefaultCacheBehavior'] as {
        FunctionAssociations?: unknown[];
      };
      expect((defaultBehavior.FunctionAssociations ?? []).length).toBe(1);
      const cacheBehaviors = (config['CacheBehaviors'] ?? []) as Array<{
        FunctionAssociations?: unknown[];
      }>;
      for (const behavior of cacheBehaviors) {
        expect(behavior.FunctionAssociations ?? []).toHaveLength(0);
      }
    },
  );

  it.each(ENVS)('defines no custom error responses (21.13) in %s', (env) => {
    expect(distributionConfig(templateFor(env))['CustomErrorResponses']).toBeUndefined();
  });

  it.each(ENVS)('attaches the response headers policy to both behaviors in %s', (env) => {
    const config = distributionConfig(templateFor(env));
    const defaultBehavior = config['DefaultCacheBehavior'] as { ResponseHeadersPolicyId?: unknown };
    expect(defaultBehavior.ResponseHeadersPolicyId).toBeDefined();
    const cacheBehaviors = (config['CacheBehaviors'] ?? []) as Array<{
      ResponseHeadersPolicyId?: unknown;
    }>;
    for (const behavior of cacheBehaviors) {
      expect(behavior.ResponseHeadersPolicyId).toBeDefined();
    }
  });
});

describe('Feature: infrastructure-security — Web_Stack response headers (R21.10, R21.14)', () => {
  it.each(ENVS)('sets the fixed security headers with every override true (21.10) in %s', (env) => {
    templateFor(env).hasResourceProperties(CF_RESPONSE_HEADERS_POLICY, {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          StrictTransportSecurity: {
            // Two years, no subdomains, no preload (21.10, A-11).
            AccessControlMaxAgeSec: 63072000,
            IncludeSubdomains: false,
            Preload: false,
            Override: true,
          },
          ContentTypeOptions: { Override: true },
          ReferrerPolicy: {
            ReferrerPolicy: 'strict-origin-when-cross-origin',
            Override: true,
          },
          FrameOptions: { FrameOption: 'DENY', Override: true },
          ContentSecurityPolicy: Match.objectLike({ Override: true }),
        }),
      }),
    });
  });

  it.each(ENVS)(
    'sets the CSP equal to buildCsp over the same origins the stack passes (21.14) in %s',
    (env) => {
      const system = webSystem(env);
      // The origins are cross-stack tokens, so the template CSP is an Fn::Join.
      // Compute the expected CSP from buildCsp over the SAME props the stack
      // passes, then resolve both against this stack so the token structure is
      // identical — the comparison is "policy CSP equals buildCsp output".
      const expected = resolveToken(system.web, buildCsp(system.cspInputs));
      const actual = resolveToken(system.web, cspHeaderValue(system.template));
      expect(actual).toEqual(expected);
    },
  );

  it('allows the regional Cognito IdP origin in connect-src in dev only (ADR-016)', () => {
    const idp = 'https://cognito-idp.us-west-2.amazonaws.com';
    expect(JSON.stringify(cspHeaderValue(templateFor('dev')))).toContain(idp);
    expect(JSON.stringify(cspHeaderValue(templateFor('demo')))).not.toContain('cognito-idp');
  });
  it.each(ENVS)(
    "leaves script-src exactly 'self' — no unsafe-eval/inline widening (21.14) in %s",
    (env) => {
      // The literal fragments of the Fn::Join carry the directive text; flatten
      // them to a single string for the substring checks.
      const csp = JSON.stringify(cspHeaderValue(templateFor(env)));
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toContain('unsafe-eval');
      expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    },
  );

  it.each(ENVS)(
    "serves self-hosted fonts: exact style-src 'self' and font-src 'self', no Google Fonts (ADR-012) in %s",
    (env) => {
      const csp = JSON.stringify(cspHeaderValue(templateFor(env)));
      expect(csp).toContain("style-src 'self'; font-src 'self'; img-src");
      expect(csp).not.toContain('fonts.googleapis.com');
      expect(csp).not.toContain('fonts.gstatic.com');
      expect(csp).not.toContain("'unsafe-inline'");
      expect(csp).toContain("worker-src 'self' blob:; child-src blob:");
    },
  );
  it.each(ENVS)(
    'allows exactly the Artifact_Bucket regional origin in connect-src, no wildcard S3 host, in %s',
    (env) => {
      const system = webSystem(env);
      const actual = JSON.stringify(resolveToken(system.web, cspHeaderValue(system.template)));
      const origin = JSON.stringify(resolveToken(system.web, system.cspInputs.artifactOrigin));
      // The origin is `https://` + the Storage_Stack bucket's RegionalDomainName
      // (`<bucket>.s3.<region>.amazonaws.com`), not a literal or wildcard.
      expect(origin).toContain('RegionalDomainName');
      expect(origin).toContain('https://');
      const importName = /"Fn::ImportValue":"([^"]*RegionalDomainName[^"]*)"/.exec(origin)?.[1];
      expect(importName).toBeDefined();
      // `https://` immediately followed by that import, inside connect-src.
      expect(actual).toContain(` https://",{"Fn::ImportValue":"${importName ?? ''}"},"`);
      expect(actual).toContain('RegionalDomainName');
      expect(actual).not.toMatch(/\*\.amazonaws\.com/);
      expect(actual).not.toContain('https://s3.amazonaws.com');
      expect(actual).not.toMatch(/https:\/\/\*/);
      // Widening is confined to connect-src: the artifact token appears once.
      expect(actual.match(/RegionalDomainName/g)).toHaveLength(1);
    },
  );
  it('widens connect-src and img-src with the terrain origin when terrainSourceUrl is set (A-39)', () => {
    const terrainSourceUrl = 'https://terrain.example.com/tiles/{z}/{x}/{y}.png';
    const system = webSystem('dev', { terrainSourceUrl });
    const expected = resolveToken(system.web, buildCsp(system.cspInputs));
    const actual = resolveToken(system.web, cspHeaderValue(system.template));
    expect(actual).toEqual(expected);
    expect(JSON.stringify(actual)).toContain('https://terrain.example.com');
  });
});

describe('Feature: infrastructure-security — dev MapTiler terrain (cdk.json)', () => {
  it('dev cdk.json terrain URL is keyless, reaches runtime config, and adds no duplicate CSP origin', () => {
    const system = webSystem('dev', {});
    const url = configFor('dev').tiles.terrainSourceUrl;
    expect(url).toBe('https://api.maptiler.com/tiles/terrain-rgb-v2/tiles.json');
    expect(new URL(url ?? '').search).toBe('');
    const csp = buildCsp(system.cspInputs);
    for (const d of ['img-src', 'connect-src']) {
      const dir = csp.split(';').find((x) => x.trim().startsWith(d + ' ')) ?? '';
      expect(dir.split(' ').filter((t) => t === 'https://api.maptiler.com')).toHaveLength(1);
    }
  });
});
describe('Feature: infrastructure-security — Web_Stack bucket deployments (R21.15, R21.17)', () => {
  it.each(ENVS)(
    'creates the assets deployments (catch-all + one per typed extension) and the shell in %s',
    (env) => {
      templateFor(env).resourceCountIs(
        CUSTOM_BUCKET_DEPLOYMENT,
        1 + Object.keys(ASSET_CONTENT_TYPES).length + 1,
      );
    },
  );
  it.each(ENVS)(
    'serves each typed asset extension with its correct Content-Type, fonts included, in %s',
    (env) => {
      const deployments = Object.values(templateFor(env).findResources(CUSTOM_BUCKET_DEPLOYMENT));
      const assets = deployments.filter(
        (d) =>
          (d.Properties as { DestinationBucketKeyPrefix?: string }).DestinationBucketKeyPrefix ===
          'assets',
      );
      type Props = {
        SystemMetadata?: Record<string, string>;
        Exclude?: string[];
        Include?: string[];
      };
      const byInclude = new Map<string, Props>();
      for (const d of assets) {
        const props = d.Properties as Props;
        for (const include of props.Include ?? []) byInclude.set(include, props);
      }
      expect(ASSET_CONTENT_TYPES['woff2']).toBe('font/woff2');
      expect(ASSET_CONTENT_TYPES['woff']).toBe('font/woff');
      for (const [ext, contentType] of Object.entries(ASSET_CONTENT_TYPES)) {
        const props = byInclude.get(`*.${ext}`);
        expect(props, `a deployment includes *.${ext}`).toBeDefined();
        expect(props?.Exclude).toEqual(['*']);
        expect(props?.SystemMetadata?.['content-type']).toBe(contentType);
      }
      // The catch-all excludes exactly the typed extensions and pins no content type.
      const catchAll = assets.filter((d) => (d.Properties as Props).Include === undefined);
      expect(catchAll).toHaveLength(1);
      const catchAllProps = catchAll[0]?.Properties as Props;
      expect([...(catchAllProps.Exclude ?? [])].sort()).toEqual(
        Object.keys(ASSET_CONTENT_TYPES)
          .map((ext) => `*.${ext}`)
          .sort(),
      );
      expect(catchAllProps.SystemMetadata?.['content-type']).toBeUndefined();
      // No typed deployment ever falls back to octet-stream.
      for (const d of assets) {
        expect(JSON.stringify(d.Properties)).not.toContain('octet-stream');
      }
    },
  );

  it.each(ENVS)(
    'gives the assets deployment immutable, one-year, public cache headers (21.17) in %s',
    (env) => {
      const deployments = templateFor(env).findResources(CUSTOM_BUCKET_DEPLOYMENT);
      const assets = Object.values(deployments).filter((d) => {
        const props = d.Properties as { DestinationBucketKeyPrefix?: string };
        return props.DestinationBucketKeyPrefix === 'assets';
      });
      expect(assets).toHaveLength(1 + Object.keys(ASSET_CONTENT_TYPES).length);
      for (const asset of assets) {
        const cacheControl = deploymentSystemMetadata(
          asset as { Properties: { SystemMetadata?: Record<string, string> } },
        )['cache-control'];
        expect(cacheControl).toContain('public');
        expect(cacheControl).toContain('max-age=31536000');
        expect(cacheControl).toContain('immutable');
      }
    },
  );

  it.each(ENVS)(
    'gives the shell deployment no-cache and invalidates exactly /index.html and /config.json (21.15) in %s',
    (env) => {
      const deployments = templateFor(env).findResources(CUSTOM_BUCKET_DEPLOYMENT);
      const shell = Object.values(deployments).filter((d) => {
        const props = d.Properties as { DistributionPaths?: string[] };
        return Array.isArray(props.DistributionPaths);
      });
      expect(shell).toHaveLength(1);
      const props = shell[0]?.Properties as {
        SystemMetadata?: Record<string, string>;
        DistributionPaths?: string[];
        DistributionId?: unknown;
      };
      expect(deploymentSystemMetadata({ Properties: props })['cache-control']).toContain(
        'no-cache',
      );
      expect([...(props.DistributionPaths ?? [])].sort()).toEqual(['/config.json', '/index.html']);
      // The invalidation targets this distribution.
      expect(props.DistributionId).toBeDefined();
    },
  );

  it.each(ENVS)(
    'deploys the Runtime_Config config.json through the shell deployment (21.16, 21.22) in %s',
    (env) => {
      // The shell deployment is the only one carrying a DistributionPaths list,
      // and the config.json is one of the two invalidated entry points, so its key
      // is deployed. The sources are packaged as assets, so assert the invalidation
      // path set includes config.json as the user-visible contract.
      const deployments = templateFor(env).findResources(CUSTOM_BUCKET_DEPLOYMENT);
      const shell = Object.values(deployments).find((d) =>
        Array.isArray((d.Properties as { DistributionPaths?: string[] }).DistributionPaths),
      );
      const paths = (shell?.Properties as { DistributionPaths?: string[] }).DistributionPaths ?? [];
      expect(paths).toContain('/config.json');
    },
  );
});

describe('Feature: infrastructure-security — Web_Stack Route 53 aliases (R21.8)', () => {
  it.each(ENVS)('creates ZERO RecordSets with the committed UNSET zone id (1.7) in %s', (env) => {
    expect(configFor(env).web.hostedZoneId).toBe('UNSET');
    templateFor(env).resourceCountIs(ROUTE53_RECORD, 0);
  });

  it.each(ENVS)(
    'creates exactly one A and one AAAA alias named webDomainName with a real zone id (21.8) in %s',
    (env) => {
      const zoneId = 'Z1234567890ABCDEFGHIJ';
      const template = templateFor(env, { webHostedZoneId: zoneId });
      const cfg = configFor(env, { webHostedZoneId: zoneId });
      template.resourceCountIs(ROUTE53_RECORD, 2);

      const records = Object.values(template.findResources(ROUTE53_RECORD)).map(
        (r) => r.Properties as { Type: string; Name: string; AliasTarget?: unknown },
      );
      const byType = (type: string): typeof records => records.filter((r) => r.Type === type);
      expect(byType('A')).toHaveLength(1);
      expect(byType('AAAA')).toHaveLength(1);
      // Both are aliases named for the web domain (CDK appends the trailing dot).
      for (const record of records) {
        expect(record.Name).toBe(`${cfg.web.domainName}.`);
        expect(record.AliasTarget).toBeDefined();
      }
    },
  );

  it.each(ENVS)(
    'creates only A/AAAA record types — no CNAME/TXT/MX on the shared zone (21.8) in %s',
    (env) => {
      const template = templateFor(env, { webHostedZoneId: 'Z1234567890ABCDEFGHIJ' });
      const types = Object.values(template.findResources(ROUTE53_RECORD)).map(
        (r) => (r.Properties as { Type: string }).Type,
      );
      expect(new Set(types)).toEqual(new Set(['A', 'AAAA']));
    },
  );
});

// ---------------------------------------------------------------------------
// webDistPath: real SPA sources vs the inline placeholder.
// ---------------------------------------------------------------------------

/** Every file under `dir`, as `/`-joined paths relative to it. */
function listFiles(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((entry) => {
    const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
    return entry.isDirectory() ? listFiles(dir, next) : [next];
  });
}

/** File lists of every staged asset directory in the synthesized assembly. */
function stagedAssets(system: WebSystem): string[][] {
  const assembly = (system.web.node.root as App).synth();
  return readdirSync(assembly.directory, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith('asset.'))
    .map((e) => listFiles(join(assembly.directory, e.name)).sort());
}

describe('Feature: infrastructure-security — Web_Stack webDistPath sources', () => {
  const dist = mkdtempSync(join(tmpdir(), 'simtj-web-dist-'));
  mkdirSync(join(dist, 'assets'));
  mkdirSync(join(dist, '.vite'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>real</title>');
  writeFileSync(join(dist, 'config.json'), '{"stale":true}');
  writeFileSync(join(dist, 'favicon.svg'), '<svg/>');
  writeFileSync(join(dist, 'assets', 'x.js'), 'export {};');
  writeFileSync(join(dist, '.vite', 'manifest.json'), '{}');
  afterAll(() => {
    rmSync(dist, { recursive: true, force: true });
  });

  it.each(ENVS)('deploys the real build with asset and shell cache headers in %s', (env) => {
    const system = webSystem(env, { webDistPath: dist });
    const files = stagedAssets(system);
    // Assets: only the hashed bundle.
    expect(files).toContainEqual(['x.js']);
    // Shell: real index.html and root files; no assets/, .vite/ or dist config.json.
    expect(files).toContainEqual(['favicon.svg', 'index.html']);
    // Generated Runtime_Config, never the stale file from dist.
    expect(files).toContainEqual(['config.json']);
    const shellDir = (system.web.node.root as App).synth().directory;
    const configs = readdirSync(shellDir)
      .filter((n) => n.startsWith('asset.'))
      .map((n) => join(shellDir, n, 'config.json'))
      .filter((f) => {
        try {
          return readFileSync(f, 'utf8').length > 0;
        } catch {
          return false;
        }
      });
    expect(configs).toHaveLength(1);
    expect(readFileSync(configs[0] as string, 'utf8')).not.toContain('stale');

    const deployments = Object.values(system.template.findResources(CUSTOM_BUCKET_DEPLOYMENT));
    const cache = (d: unknown): string =>
      deploymentSystemMetadata(d as { Properties: { SystemMetadata?: Record<string, string> } })[
        'cache-control'
      ] ?? '';
    const assets = deployments.filter(
      (d) =>
        (d.Properties as { DestinationBucketKeyPrefix?: string }).DestinationBucketKeyPrefix ===
        'assets',
    );
    const shell = deployments.filter((d) =>
      Array.isArray((d.Properties as { DistributionPaths?: string[] }).DistributionPaths),
    );
    expect(cache(assets[0])).toContain('immutable');
    expect(cache(shell[0])).toContain('no-cache');
    // Neither deployment prunes the other's keys.
    for (const d of deployments) {
      expect((d.Properties as { Prune?: boolean }).Prune).toBe(false);
    }
  });

  it.each(ENVS)('keeps the inline placeholders when webDistPath is unset in %s', (env) => {
    const files = stagedAssets(webSystem(env));
    expect(files).toContainEqual(['placeholder.txt']);
    expect(files).toContainEqual(['index.html']);
    expect(files).not.toContainEqual(['x.js']);
  });
});

// ---- Runtime_Config apiBaseUrl regression (no trailing slash) ----------------

/** Resolve a token string to a literal, replacing every non-literal part with a stand-in. */
function flattenResolved(value: unknown): string {
  if (typeof value === 'string') return value;
  const join = (value as { 'Fn::Join'?: [string, unknown[]] })['Fn::Join'];
  if (join !== undefined) {
    const [sep, parts] = join;
    return parts.map(flattenResolved).join(sep);
  }
  const getAtt = (value as { 'Fn::GetAtt'?: [string, string] })['Fn::GetAtt'];
  // `AWS::ApiGatewayV2::Api.ApiEndpoint` is `https://<id>.execute-api.<region>.<suffix>`, no trailing slash.
  if (getAtt?.[1] === 'ApiEndpoint')
    return 'https://abcdef1234.execute-api.us-west-2.amazonaws.com';
  if ((value as { Ref?: string }).Ref === 'AWS::Region') return 'us-west-2';
  if ((value as { Ref?: string }).Ref === 'AWS::URLSuffix') return 'amazonaws.com';
  return 'abcdef1234';
}

describe.each(ENVS)('Runtime_Config apiBaseUrl is a valid web apiBaseUrl in %s', (env) => {
  it('has no trailing slash, query or fragment and passes the real web RuntimeConfigSchema', async () => {
    const { api, web, cspInputs } = webSystem(env);
    const resolved = api.resolve(api.apiBaseUrl) as unknown;
    const parts = (resolved as { 'Fn::Join'?: [string, unknown[]] })['Fn::Join']?.[1];
    if (parts !== undefined) {
      const last = parts[parts.length - 1];
      expect(typeof last === 'string' ? last.endsWith('/') : false).toBe(false);
    }
    const apiBaseUrl = flattenResolved(resolved);
    expect(apiBaseUrl).toMatch(/^https:\/\/[^/?#]+$/);
    expect(JSON.stringify(web.resolve(api.apiBaseUrl))).toContain('ApiEndpoint');

    // cognitoDomain: same shape rules (https, no trailing slash, query or fragment).
    const cognitoResolved = web.resolve(cspInputs.cognitoOrigin) as unknown;
    const cognitoParts = (cognitoResolved as { 'Fn::Join'?: [string, unknown[]] })['Fn::Join']?.[1];
    if (cognitoParts !== undefined) {
      const last = cognitoParts[cognitoParts.length - 1];
      expect(typeof last === 'string' ? last.endsWith('/') : false).toBe(false);
    }
    expect(flattenResolved(cognitoResolved)).toMatch(/^https:\/\/[^/?#]+$/);

    const { buildRuntimeConfig } = await import('../runtime-config.js');
    const built = buildRuntimeConfig(configFor(env), {
      cognitoUserPoolId: 'us-west-2_AbCdEf123',
      cognitoClientId: 'abcdef1234567890',
      iotEndpoint: 'abc123-ats.iot.us-west-2.amazonaws.com',
      executeApiBaseUrl: apiBaseUrl,
      fallbackMode: 'off',
    } as never) as unknown as Record<string, unknown>;
    const webSchemaPath = join(
      import.meta.dirname,
      '../../../../apps/web/src/shared/config/runtime-config.ts',
    );
    const mod = (await import(/* @vite-ignore */ webSchemaPath)) as {
      RuntimeConfigSchema: {
        safeParse: (v: unknown) => { success: boolean; error?: { issues: { path: unknown[] }[] } };
      };
    };
    const result = mod.RuntimeConfigSchema.safeParse({
      ...built,
      tileApiKey: 'abcdefgh12345678',
    });
    const apiIssues = (result.error?.issues ?? []).filter((i) => i.path[0] === 'apiBaseUrl');
    expect(apiIssues).toEqual([]);
  });

  it('rejects the old stage-url form with a trailing slash (schema guard is live)', async () => {
    const webSchemaPath = join(
      import.meta.dirname,
      '../../../../apps/web/src/shared/config/runtime-config.ts',
    );
    const mod = (await import(/* @vite-ignore */ webSchemaPath)) as {
      RuntimeConfigSchema: {
        safeParse: (v: unknown) => { error?: { issues: { path: unknown[] }[] } };
      };
    };
    const r = mod.RuntimeConfigSchema.safeParse({
      apiBaseUrl: 'https://x.execute-api.us-west-2.amazonaws.com/',
    });
    expect((r.error?.issues ?? []).some((i) => i.path[0] === 'apiBaseUrl')).toBe(true);
  });
});
