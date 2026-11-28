// `lib/stacks/web-stack.ts` — the Web_Stack (`SimTJ-<Env>-Web`).
//
// The S3 + CloudFront + Origin Access Control static-hosting plane for the SPA
// (ADR-011, design IS-8/A-39/A-40, Requirement 21). The React single-page app
// is served from a private Web_Bucket that only CloudFront can read (OAC, SigV4),
// behind a Web_Distribution that terminates TLS on the Web_Domain_Name with the
// `us-east-1` certificate the Web_Cert_Stack owns (CloudFront accepts an ACM
// certificate only from `us-east-1`, so it arrives here as a cross-region typed
// prop — see `bin/app.ts`).
//
// What the stack creates, per the task and design:
//
//  - Web_Bucket: a private, encrypted, TLS-only bucket with all four Block Public
//    Access flags, `BucketOwnerEnforced` ownership, SSE-S3 and NO website
//    configuration (the SPA is served through CloudFront + OAC, never the S3
//    website endpoint). It follows `cfg.removal` like every stateful resource —
//    but the web artifacts are redeployed from source on every deploy and hold
//    no authoritative state, so the task fixes `DESTROY` + `autoDeleteObjects`
//    here (unlike the Artifact_Bucket, whose demo data must survive teardown).
//
//  - Origin Access Control (`Signing.SIGV4_ALWAYS`) is the only way the
//    distribution reaches the bucket; the bucket policy grants `s3:GetObject` to
//    the `cloudfront.amazonaws.com` service principal with an `aws:SourceArn`
//    condition pinned to THIS distribution's ARN, so no other distribution — and
//    no public caller — can read an object. There is NO Origin Access Identity
//    (OAI is the legacy mechanism OAC replaces).
//
//  - `spaRewrite` CloudFront Function (from `lib/web/spa-rewrite.js`, task 5.5)
//    on the DEFAULT behavior only, as a viewer-request function: it rewrites a
//    Navigation_Path to `/index.html` so client-side routing works, while the
//    `/assets/*` behavior and real objects (including `/config.json`) pass
//    through. The function source is shared with its property test (p10), so the
//    deployed bytes and the tested bytes are the same file.
//
//  - A response headers policy `SimTJ-<Env>-Web` with the fixed security header
//    set (HSTS without subdomains or preload, `X-Content-Type-Options: nosniff`,
//    `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`,
//    every header with `override: true`) and the `Content-Security-Policy` from
//    `buildCsp` with the API, Cognito and IoT WSS origins (and the
//    `terrainSourceUrl` origin in `connect-src`/`img-src` when set).
//
//  - `BucketDeployment`s writing the SPA into the Web_Bucket:
//      · Assets — the hashed, content-addressed `/assets/*` bundle, with
//        immutable `Cache-Control` and `prune: false` (never delete objects a
//        prior deployment wrote; the shell deployment and the invalidation keep
//        the entry points fresh). One catch-all deployment plus one per typed
//        extension (`ASSET_CONTENT_TYPES`) so fonts get `font/woff2`, not
//        `binary/octet-stream`.
//      · Shell — `index.html`, the root files and the Runtime_Config
//        `config.json` (from `buildRuntimeConfig`), with `no-cache` so a browser
//        always revalidates the entry points, plus a CloudFront invalidation of
//        EXACTLY `/index.html` and `/config.json` so a deploy flips the app
//        atomically without invalidating the whole distribution.
//
// The built SPA is owned by `web-shell-auth`, not `infrastructure/cdk`. When the
// `webDistPath` context key is set (validated in `lib/config.ts`: an existing
// directory holding `index.html`), Assets deploys `<dist>/assets` and Shell deploys
// the rest of `<dist>` (real `index.html` and root files). When it is unset, both
// source a small inline placeholder so a credential-free synth stays clean (the
// same A-12 posture `ComponentFunction` uses for missing handler output). The
// shell's `config.json` is always generated here from the resolved stack outputs,
// never copied from `<dist>` (a `config.json` there is excluded).
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-Web` via the `p()` helper in `bin/app.ts`,
// typed construct props only, no `fromLookup`, no `tryGetContext`. The CloudFront
// A-11 suppressions (CFR1/CFR2/CFR3) and the BucketDeployment framework-role
// findings are registered in `lib/nag-suppressions.ts` under the `Web` key.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';

import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import type { ICertificate } from 'aws-cdk-lib/aws-certificatemanager';
import {
  AllowedMethods,
  CachePolicy,
  Distribution,
  Function as CloudFrontFunction,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  HeadersFrameOption,
  HeadersReferrerPolicy,
  type IResponseHeadersPolicy,
  ResponseHeadersPolicy,
  S3OriginAccessControl,
  Signing,
  ViewerProtocolPolicy,
  SecurityPolicyProtocol,
  HttpVersion,
} from 'aws-cdk-lib/aws-cloudfront';
import { S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { ARecord, AaaaRecord, RecordTarget } from 'aws-cdk-lib/aws-route53';
import { CloudFrontTarget } from 'aws-cdk-lib/aws-route53-targets';
import {
  BlockPublicAccess,
  Bucket,
  BucketEncryption,
  ObjectOwnership,
  type IBucket,
} from 'aws-cdk-lib/aws-s3';
import {
  BucketDeployment,
  CacheControl,
  type ISource,
  Source,
} from 'aws-cdk-lib/aws-s3-deployment';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import type { IUserPool } from 'aws-cdk-lib/aws-cognito';
import type { Construct } from 'constructs';

import { buildCsp } from '../csp.js';
import { checkPhysicalName } from '../naming.js';
import { buildRuntimeConfig, type FallbackMode } from '../runtime-config.js';
import { planDnsRecords } from '../dns-plan.js';
import { importHostedZone } from '../external-references.js';
import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';

/**
 * The `lib/web/spa-rewrite.js` CloudFront Function source (task 5.5). The same
 * file backs the p10 property test, so the deployed bytes and the tested bytes
 * are identical (see the file header).
 *
 * `spa-rewrite.js` is a plain-JS asset, not TypeScript, so `tsc` does not emit
 * it into `dist/`. This module, however, runs from `lib/` under Vitest/ts-run
 * and from `dist/lib/` at `cdk synth`, so a fixed relative hop would point at
 * the wrong place in one of the two. We resolve the package root (the nearest
 * ancestor holding `package.json`) and join `lib/web/spa-rewrite.js`, which is
 * stable from either entry point and independent of the synth working directory.
 */
const SPA_REWRITE_SOURCE = path.join(packageRoot(), 'lib', 'web', 'spa-rewrite.js');

/** The `infrastructure/cdk` package root: the nearest ancestor with a `package.json`. */
function packageRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error('web-stack.ts: could not locate the infrastructure/cdk package root');
    }
    dir = parent;
  }
}

/** The CloudFront default root object served for a request to `/` (21.13). */
const DEFAULT_ROOT_OBJECT = 'index.html' as const;

/** The `max-age` of the HSTS `Strict-Transport-Security` header: two years (21.10). */
const HSTS_MAX_AGE = Duration.days(730);

/** The `max-age` for the immutable, content-hashed `/assets/*` objects: one year. */
const IMMUTABLE_ASSET_MAX_AGE = Duration.days(365);

/** The one path prefix the hashed-asset cache behavior serves (21.17). */
const ASSETS_PATH_PATTERN = '/assets/*' as const;

/** The two entry-point objects the shell deployment invalidates on every deploy (21.15). */
const SHELL_INVALIDATION_PATHS = ['/index.html', '/config.json'] as const;

/** Built-output paths the Shell deployment must not upload (see 7b). */
const SHELL_DIST_EXCLUDES: string[] = ['assets', '.vite', 'config.json'];

/**
 * The `Content-Type` of each hashed-asset extension the SPA ships. `.woff2` and
 * `.woff` are the ones `aws s3 sync` does not know (it uploads them as
 * `binary/octet-stream`); the rest are pinned so no type depends on the
 * deployment Lambda's MIME database. JavaScript is `text/javascript` (RFC 9239).
 */
export const ASSET_CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  woff2: 'font/woff2',
  woff: 'font/woff',
  css: 'text/css',
  js: 'text/javascript',
  json: 'application/json',
  svg: 'image/svg+xml',
});
const TYPED_ASSET_EXTENSIONS: readonly string[] = Object.keys(ASSET_CONTENT_TYPES);

/** Props for the Web_Stack. */
export interface WebStackProps extends SimtjStackProps {
  /**
   * The `us-east-1` ACM certificate for `webDomainName`, from the Web_Cert_Stack
   * (`webCert.webCertificate`). CloudFront accepts a viewer certificate only from
   * `us-east-1`, so it is created in that region's stack and consumed here as a
   * cross-region typed prop (design R-04, 21.5). Never imported by name.
   */
  readonly webCertificate: ICertificate;
  /**
   * The Cognito user pool (Auth_Stack). Only its `userPoolId` reaches the
   * Runtime_Config `cognitoUserPoolId` field (IS-8); the pool is never granted
   * anything here.
   */
  readonly userPool: IUserPool;
  /**
   * The Public_Client id (Auth_Stack `auth.publicClient.userPoolClientId`), for
   * the Runtime_Config `cognitoClientId` field (IS-8).
   */
  readonly cognitoClientId: string;
  /**
   * The Cognito hosted-UI / custom-domain base URL (Auth_Stack
   * `auth.cognitoDomainUrl`). It feeds the Runtime_Config `cognitoDomain` field
   * (IS-8) and the CSP `connect-src`/`form-action` Cognito origin (21.14).
   */
  readonly cognitoDomainUrl: string;
  /**
   * The HTTP API base URL (Api_Stack `api.apiBaseUrl`): the execute-api stage URL
   * by default, or `https://<apiDomainName>` with the P1 custom domain. It feeds
   * the Runtime_Config `apiBaseUrl` field and the CSP `connect-src` API origin.
   */
  readonly apiBaseUrl: string;
  /**
   * The account's `iot:Data-ATS` endpoint address (Realtime_Stack
   * `realtime.iotEndpointAddress`, a deploy-time token). It feeds the
   * Runtime_Config `iotEndpoint` field and the CSP `connect-src` IoT WSS origin
   * (`wss://<endpoint>`) (IS-8, 21.14, A-39).
   */
  readonly iotEndpointAddress: string;
  /**
   * The Artifact_Bucket (Storage_Stack `artifactBucket`). Its regional domain
   * name is the CSP `connect-src` origin for browser fetches of presigned
   * artifact URLs.
   */
  readonly artifactBucket: IBucket;
  /**
   * The name of the `demo` Fallback_Flag SSM parameter
   * (`/simtj/<env>/flags/fallbackMode`), or `undefined` in `dev` where no such
   * parameter exists (A-40). When set, the stack resolves its value at deploy
   * with `StringParameter.valueForStringParameter` — a parameter NAME, not CDK
   * context — and writes it into the Runtime_Config `fallbackMode` field; when
   * `undefined`, `fallbackMode` is the literal `off`. `bin/app.ts` passes
   * `cost.fallbackFlag?.parameterName` so the stack never reads the Cost_Stack
   * construct's value directly (no cross-stack export) and keeps dev/demo synth
   * byte-stable.
   */
  readonly fallbackFlagParameterName?: string;
}

/**
 * The S3 + CloudFront + OAC static-hosting plane of one Environment
 * (Requirement 21, ADR-011). Exposes the Web_Bucket and the Web_Distribution as
 * typed construct references; no other stack depends on them today, but they are
 * surfaced for the colocated test (task 18.4) and any future consumer.
 */
export class WebStack extends SimtjStack {
  /** The private Web_Bucket the SPA is deployed into (OAC-only, no public access). */
  readonly webBucket: IBucket;

  /** The Web_Distribution serving `webDomainName` over TLS. */
  readonly distribution: Distribution;

  /** The response headers policy `SimTJ-<Env>-Web` carrying the security + CSP headers. */
  readonly responseHeadersPolicy: IResponseHeadersPolicy;

  constructor(scope: Construct, name: string, props: WebStackProps) {
    // `bin/app.ts` passes `p('Web')` = `SimTJ-<Env>-Web`; `SimtjStack` sets it as
    // the stack name and asserts the `SimTJ-` prefix type.
    super(scope, name as StackName, props);
    const { config } = props;
    const { env } = config;

    // 1. Web_Bucket ----------------------------------------------------------
    //
    // Private, encrypted, TLS-only, ownership-enforced, with no website
    // configuration: the SPA is served exclusively through CloudFront + OAC, so
    // the S3 website endpoint (which would be public and unencrypted) is never
    // enabled. Physical name `simtj-<env>-web-<account>`; the lowercase prefix is
    // mandatory for S3 and enforced by `checkPhysicalName`. The account is
    // appended for global uniqueness and is an unresolved token at credential-free
    // synth, which is fine for the template.
    const bucketName = checkPhysicalName(
      'lowercase',
      `${config.lowerPrefix}web-${this.account}`,
      env,
    );

    const bucket = new Bucket(this, 'WebBucket', {
      bucketName,
      // All four Block Public Access flags on (21.2).
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      // ACLs disabled; the bucket owner owns every object (21.2).
      objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
      // Default SSE-S3 with the AWS-managed key: encryption at rest, no KMS cost.
      encryption: BucketEncryption.S3_MANAGED,
      // Adds the `aws:SecureTransport=false` deny statement to the bucket policy.
      enforceSSL: true,
      // The SPA artifacts are redeployed from source on every deploy and hold no
      // authoritative state (that lives in DynamoDB/the Artifact_Bucket), so the
      // web bucket is always DESTROY + autoDeleteObjects — a stack teardown loses
      // nothing that cannot be rebuilt from the next deploy (21.3). This is the
      // one stateful resource whose removal does NOT follow `cfg.removal`.
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    this.webBucket = bucket as IBucket;

    // 2. The spaRewrite CloudFront Function ----------------------------------
    //
    // Viewer-request function on the DEFAULT behavior only (section 5). Loaded
    // from `lib/web/spa-rewrite.js` (task 5.5) so the deployed bytes are the ones
    // the p10 property test exercises. The `cloudfront-js-2.0` runtime matches the
    // function source's documented runtime.
    const spaRewrite = new CloudFrontFunction(this, 'SpaRewrite', {
      functionName: checkPhysicalName('mixedCase', `${config.envPrefix}spa-rewrite`, env),
      code: FunctionCode.fromFile({ filePath: SPA_REWRITE_SOURCE }),
      runtime: FunctionRuntime.JS_2_0,
    });

    // 3. Response headers policy `SimTJ-<Env>-Web` ---------------------------
    //
    // The fixed security header set plus the `Content-Security-Policy` from
    // `buildCsp`. Every header is `override: true` so an origin response can never
    // weaken the security headers. HSTS is two years, WITHOUT `includeSubdomains`
    // and WITHOUT `preload` (the shared `forkork.com` apex is the Kork_App's, so
    // SimTJ must not assert HSTS over sibling subdomains or submit the apex to the
    // preload list) (21.10, A-11).
    this.responseHeadersPolicy = new ResponseHeadersPolicy(this, 'WebHeadersPolicy', {
      responseHeadersPolicyName: checkPhysicalName('mixedCase', `${config.envPrefix}Web`, env),
      securityHeadersBehavior: {
        strictTransportSecurity: {
          accessControlMaxAge: HSTS_MAX_AGE,
          includeSubdomains: false,
          preload: false,
          override: true,
        },
        contentTypeOptions: { override: true },
        referrerPolicy: {
          referrerPolicy: HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
        frameOptions: { frameOption: HeadersFrameOption.DENY, override: true },
        contentSecurityPolicy: {
          contentSecurityPolicy: this.buildCspHeader(props),
          override: true,
        },
      },
    });

    // 4. Origin Access Control origin ----------------------------------------
    //
    // The distribution reaches the private Web_Bucket through OAC with SigV4
    // signing ALWAYS (21.4); CDK synthesizes the `AWS::CloudFront::OriginAccess
    // Control` and the bucket-policy `s3:GetObject` grant to `cloudfront.amazonaws
    // .com` with an `aws:SourceArn` condition pinned to this distribution. There
    // is NO Origin Access Identity (OAC replaces the legacy OAI). We let CDK
    // manage the bucket policy automatically so the `SourceArn` is this exact
    // distribution's ARN (section 8 asserts the resulting statement).
    const oac = new S3OriginAccessControl(this, 'WebOac', {
      signing: Signing.SIGV4_ALWAYS,
    });
    const origin = S3BucketOrigin.withOriginAccessControl(this.webBucket, {
      originAccessControl: oac,
    });

    // 5. The Web_Distribution ------------------------------------------------
    //
    // Only the one alternate domain name `webDomainName`, the Web_Cert_Stack
    // `us-east-1` certificate, `redirect-to-https`, TLS 1.2_2021 minimum, HTTP/2
    // and HTTP/3, the `index.html` default root object, and NO custom error
    // responses (the spaRewrite function already maps Navigation_Paths to the SPA
    // shell, so a 403/404 from S3 is a genuine missing object, not a client route
    // — 21.13). The default behavior carries the spaRewrite function and the
    // response headers policy; the `/assets/*` behavior carries the SAME response
    // headers policy but NO function (hashed assets are real objects, never
    // rewritten — 21.11, 21.12, 21.17).
    this.distribution = new Distribution(this, 'WebDistribution', {
      domainNames: [config.web.domainName],
      certificate: props.webCertificate,
      defaultRootObject: DEFAULT_ROOT_OBJECT,
      minimumProtocolVersion: SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin,
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: this.responseHeadersPolicy,
        functionAssociations: [
          { function: spaRewrite, eventType: FunctionEventType.VIEWER_REQUEST },
        ],
      },
      additionalBehaviors: {
        [ASSETS_PATH_PATTERN]: {
          origin,
          viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
          cachePolicy: CachePolicy.CACHING_OPTIMIZED,
          responseHeadersPolicy: this.responseHeadersPolicy,
        },
      },
    });

    // 6. Route 53 alias records ----------------------------------------------
    //
    // Exactly the web `A`/`AAAA` aliases `planDnsRecords` plans (purpose `WEB`),
    // both targeting the Web_Distribution, with NO `deleteExisting` (the shared
    // `forkork.com` zone holds the Kork_App's records too; deleting an existing
    // record set is never safe here). Gated on a real zone id — the same gate the
    // Api_Stack and the SES DKIM records use — so a credential-free synth with the
    // committed `UNSET` zone creates no `AWS::Route53::RecordSet` and dev/demo
    // synth is byte-stable. When the id is real, the only RecordSets this stack
    // creates are the one `A` and one `AAAA` alias (task 18.4 asserts this).
    if (config.web.hostedZoneId !== 'UNSET') {
      const zone = importHostedZone(this, 'WebHostedZone', {
        hostedZoneId: config.web.hostedZoneId,
        zoneName: config.web.hostedZoneName,
      });
      const aliasTarget = RecordTarget.fromAlias(new CloudFrontTarget(this.distribution));
      // `planDnsRecords` is the single authority for which records this app
      // creates; the Web_Stack realizes exactly its `WEB`-purpose A/AAAA aliases
      // (one of each, 21.8) and never invents a record the plan did not list.
      const webRecords = planDnsRecords(config).filter((record) => record.purpose === 'WEB');
      for (const record of webRecords) {
        if (record.type === 'A') {
          new ARecord(this, 'WebAliasA', {
            zone,
            recordName: config.web.domainName,
            target: aliasTarget,
          });
        }
        if (record.type === 'AAAA') {
          new AaaaRecord(this, 'WebAliasAaaa', {
            zone,
            recordName: config.web.domainName,
            target: aliasTarget,
          });
        }
      }
    }

    // 7. BucketDeployments ---------------------------------------------------
    //
    // Two deployments write the SPA into the Web_Bucket. With `webDistPath` set
    // they ship the real build; otherwise an inline placeholder keeps credential-
    // free synth clean. Neither prunes: `prune: false` on both guarantees one
    // deployment never deletes the other's objects (Assets owns `assets/`, Shell
    // owns the root keys including `config.json`). The two key spaces are disjoint
    // by construction (Shell excludes `assets/`; Assets writes only under `assets/`).
    const distPath = config.web.distPath;

    // 7a. Assets — the hashed, content-addressed `/assets/*` bundle. Immutable
    // cache headers (one year, `immutable`) because each asset's name carries its
    // content hash (21.17).
    //
    // Content types. `aws s3 sync` guesses a type from the file extension and
    // falls back to `binary/octet-stream` for fonts, which browsers refuse to
    // use under `X-Content-Type-Options: nosniff`. A BucketDeployment sets ONE
    // content type for everything it uploads, so each typed extension gets its
    // own deployment (`exclude *`, `include *.<ext>`) and the catch-all
    // `Assets` deployment excludes exactly those extensions. All of them write
    // under `assets/` with the same immutable cache headers and never prune.
    const assetSource = (): ISource =>
      distPath !== undefined
        ? Source.asset(path.join(distPath, 'assets'))
        : Source.data('placeholder.txt', '');
    const immutableCache = (): CacheControl[] => [
      CacheControl.setPublic(),
      CacheControl.maxAge(IMMUTABLE_ASSET_MAX_AGE),
      CacheControl.immutable(),
    ];
    new BucketDeployment(this, 'Assets', {
      destinationBucket: this.webBucket,
      destinationKeyPrefix: 'assets',
      sources: [assetSource()],
      prune: false,
      exclude: TYPED_ASSET_EXTENSIONS.map((ext) => `*.${ext}`),
      cacheControl: immutableCache(),
    });
    for (const [ext, contentType] of Object.entries(ASSET_CONTENT_TYPES)) {
      new BucketDeployment(this, `Assets-${ext}`, {
        destinationBucket: this.webBucket,
        destinationKeyPrefix: 'assets',
        sources: [assetSource()],
        prune: false,
        exclude: ['*'],
        include: [`*.${ext}`],
        contentType,
        cacheControl: immutableCache(),
      });
    }
    // 7b. Shell — `index.html`, the root files and the Runtime_Config
    // `config.json` (from `buildRuntimeConfig`), with `no-cache` so the browser
    // always revalidates the entry points, plus a CloudFront invalidation of
    // EXACTLY `/index.html` and `/config.json` (21.15, 21.16). Built output other
    // than the hashed bundle is excluded: `assets/` (Assets owns it), `.vite/` (a
    // build manifest that must not be public) and any `config.json` (generated).
    new BucketDeployment(this, 'Shell', {
      destinationBucket: this.webBucket,
      sources: [
        distPath !== undefined
          ? Source.asset(distPath, { exclude: SHELL_DIST_EXCLUDES })
          : Source.data('index.html', '<!doctype html><title>SimTJ City</title>'),
        Source.jsonData('config.json', this.buildRuntimeConfigJson(props)),
      ],
      prune: false,
      cacheControl: [CacheControl.noCache()],
      distribution: this.distribution,
      distributionPaths: [...SHELL_INVALIDATION_PATHS],
    });
  }

  /**
   * Build the `Content-Security-Policy` header value for the response headers
   * policy from `buildCsp` (task 5.3). The API, Cognito and IoT WSS origins come
   * from the typed props; the IoT origin is the `wss://` form of the ATS endpoint
   * address. The `terrainSourceUrl` origin (when the context key is set) reaches
   * only `connect-src` and `img-src` (A-39). `buildCsp` is pure, so this is a
   * deterministic string the policy carries verbatim.
   */
  private buildCspHeader(props: WebStackProps): string {
    return buildCsp({
      apiOrigin: props.apiBaseUrl,
      cognitoOrigin: props.cognitoDomainUrl,
      iotWssOrigin: `wss://${props.iotEndpointAddress}`,
      artifactOrigin: `https://${props.artifactBucket.bucketRegionalDomainName}`,
      ...(this.config.tiles.terrainSourceUrl !== undefined
        ? { terrainOrigin: originOf(this.config.tiles.terrainSourceUrl) }
        : {}),
      ...(this.config.auth.demoPasswordLogin
        ? { cognitoIdpOrigin: `https://cognito-idp.${this.config.region}.amazonaws.com` }
        : {}),
    });
  }

  /**
   * Build the Runtime_Config `config.json` object from `buildRuntimeConfig`
   * (task 5.11), resolved from the typed stack-output props. `fallbackMode` is
   * the literal `off` in `dev` and the `demo` Fallback_Flag token in `demo`
   * (A-40), both arriving on `props.fallbackMode`; `apiBaseUrl` and
   * `cognitoDomain` are derived inside `buildRuntimeConfig` per 21.23/21.24. The
   * result is serialized by `Source.jsonData`, which substitutes any deploy-time
   * token (the IoT endpoint, the pool/client ids, the demo fallback flag) at
   * deploy.
   */
  private buildRuntimeConfigJson(props: WebStackProps): Record<string, unknown> {
    // `off` in `dev` (no Fallback_Flag parameter exists there); in `demo` the
    // flag's value resolved at deploy by a CloudFormation SSM parameter in THIS
    // stack (`valueForStringParameter` reads by name, so there is no cross-stack
    // export and no stack cycle). The token is a string; cast to `FallbackMode`
    // for `buildRuntimeConfig`, and `Source.jsonData` substitutes it at deploy.
    const fallbackMode: FallbackMode =
      props.fallbackFlagParameterName !== undefined
        ? (StringParameter.valueForStringParameter(
            this,
            props.fallbackFlagParameterName,
          ) as FallbackMode)
        : 'off';

    return buildRuntimeConfig(this.config, {
      executeApiBaseUrl: props.apiBaseUrl,
      cognitoUserPoolId: props.userPool.userPoolId,
      cognitoClientId: props.cognitoClientId,
      iotEndpoint: props.iotEndpointAddress,
      fallbackMode,
    }) as unknown as Record<string, unknown>;
  }
}

/**
 * The scheme+host origin of a URL, for the CSP `connect-src`/`img-src` entry of
 * a configured `terrainSourceUrl` (A-39). `terrainSourceUrl` is validated as an
 * absolute https URL in `loadConfig`, so `new URL(...)` always succeeds; CSP
 * matches by origin, so the path/template suffix is dropped.
 */
function originOf(url: string): string {
  return new URL(url).origin;
}
