// `lib/stacks/storage-stack.ts` — the Storage_Stack (`SimTJ-<Env>-Storage`).
//
// The single Artifact_Bucket that holds every bulk payload the rest of the app
// produces and reads: GeoJSON, OSM extracts, SUMO networks, run configs,
// trajectories, metrics and reports (tech.md "Storage"). DynamoDB holds only
// metadata and a pointer; the bytes live here, under the immutable key layout of
// `lib/s3-prefixes.ts` / `docs/DATA_MODEL.md`.
//
// This stack creates the bucket and its two bucket-policy controls and nothing
// else. It grants no role: each consuming stack (Simulation, Api, …) adds its
// own least-privilege statements from `PERMISSIONS` against `artifactBucket`,
// passed to it as a typed construct prop in `bin/app.ts` (design "Storage_Stack",
// mechanism 2). So the only policy on the bucket itself is the pair of org-wide
// deny guards below — no principal is ever allowed here.
//
// The bucket enforces the Requirement 2 controls (2.1–2.10):
//   - 2.1  all four Block Public Access flags on (`BLOCK_ALL`).
//   - 2.2  Object Ownership `BucketOwnerEnforced` (ACLs disabled).
//   - 2.3  default SSE-S3 (`S3_MANAGED`); AWS-managed key, no KMS cost (A-04).
//   - 2.4  `enforceSSL` → the `aws:SecureTransport=false` deny statement.
//   - 2.5  the `DenyStalePresignedUrls` statement: deny Get/Put when the
//          presigned-request `s3:signatureAge` exceeds 900,000 ms (15 min).
//   - 2.6  versioning on for *recovery only* (scenario branching uses immutable
//          keys, not versions), with noncurrent-version expiry at the
//          Environment retention (30 d dev / 90 d demo).
//   - 2.7  abort incomplete multipart uploads after 7 days.
//   - 2.8  CORS limited to `config.web.origins`, methods GET/PUT/HEAD, max age
//          3,600 s — the surface presigned browser uploads/downloads need.
//   - 2.9  missing/`*` `webOrigins` already fails in `loadConfig`
//          (`SIMTJ_CONFIG_INVALID: webOrigins`), so CORS here is always a
//          concrete allow-list.
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-Storage` via `stackName`, typed props only,
// no `fromLookup`, no `tryGetContext`. The stateful bucket follows `cfg.removal`:
// `RETAIN` with no auto-delete in `demo`, `DESTROY` with `autoDeleteObjects` in
// `dev`.

import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import { Effect, PolicyStatement, StarPrincipal } from 'aws-cdk-lib/aws-iam';
import {
  BlockPublicAccess,
  Bucket,
  BucketEncryption,
  HttpMethods,
  ObjectOwnership,
  type IBucket,
} from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';

import { checkPhysicalName } from '../naming.js';
import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';

/** Presigned-URL validity cap, in milliseconds: 15 minutes (2.5). */
const MAX_SIGNATURE_AGE_MS = 900_000;

/** CORS preflight cache lifetime, in seconds (2.8). */
const CORS_MAX_AGE_SECONDS = 3_600;

/** Noncurrent-version lifecycle id, kept stable for template diffing. */
const NONCURRENT_EXPIRY_RULE_ID = 'ExpireNoncurrentVersions';

/** Abort-multipart lifecycle id. */
const ABORT_MULTIPART_RULE_ID = 'AbortIncompleteMultipartUploads';

/** Props for the Storage_Stack: only the shared frozen config (design). */
export type StorageStackProps = SimtjStackProps;

/**
 * The bulk-data storage of one Environment: a single private, encrypted,
 * TLS-only, versioned Artifact_Bucket (Requirement 2).
 *
 * Exposes `artifactBucket` as a typed construct reference for the
 * Simulation_Stack and Api_Stack; every cross-stack link in this app is a prop,
 * never a name-based import (1.5). The consumers add their own scoped IAM
 * statements from `PERMISSIONS`; this stack grants nothing.
 */
export class StorageStack extends SimtjStack {
  /** The Artifact_Bucket for this Environment (2.1–2.10). */
  readonly artifactBucket: IBucket;

  constructor(scope: Construct, name: string, props: StorageStackProps) {
    // `bin/app.ts` passes `p('Storage')` = `SimTJ-<Env>-Storage`; `SimtjStack`
    // sets it as the stack name and asserts the `SimTJ-` prefix type.
    super(scope, name as StackName, props);
    const { config } = props;

    const retain = config.removal.stateful === 'RETAIN';

    // Physical name `simtj-<env>-artifacts-<account>`. The lowercase prefix is
    // mandatory for S3 and enforced by `checkPhysicalName('lowercase', …)`,
    // which fails synth on a wrong prefix. The account is appended for global
    // uniqueness; at credential-free synth `this.account` is an unresolved
    // token, which is fine for the template and resolves at deploy.
    const bucketName = checkPhysicalName(
      'lowercase',
      `${config.lowerPrefix}artifacts-${this.account}`,
      config.env,
    );

    const bucket = new Bucket(this, 'ArtifactBucket', {
      bucketName,
      // 2.1 — all four Block Public Access flags on.
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      // 2.2 — ACLs disabled; the bucket owner owns every object.
      objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
      // 2.3 — default SSE-S3 with the AWS-managed key (A-04): encryption at rest
      // with no KMS key to manage or pay for.
      encryption: BucketEncryption.S3_MANAGED,
      // 2.4 — adds the `aws:SecureTransport=false` deny statement to the bucket
      // policy, so every non-TLS request is refused.
      enforceSSL: true,
      // 2.6 — versioning as a recovery net only. Scenario branching relies on
      // immutable keys, never on object versions; noncurrent versions are
      // expired by the lifecycle rule below.
      versioned: true,
      // CORS for presigned browser uploads/downloads (2.8): exactly the resolved
      // web origins (already validated non-`*` in loadConfig, 2.9), the three
      // methods the browser needs, and a 1-hour preflight cache.
      cors: [
        {
          allowedOrigins: [...config.web.origins],
          allowedMethods: [HttpMethods.GET, HttpMethods.PUT, HttpMethods.HEAD],
          allowedHeaders: ['*'],
          maxAge: CORS_MAX_AGE_SECONDS,
        },
      ],
      lifecycleRules: [
        {
          // 2.6 — expire noncurrent versions at the Environment retention: 30
          // days in `dev`, 90 days in `demo` (same horizon as log retention).
          id: NONCURRENT_EXPIRY_RULE_ID,
          noncurrentVersionExpiration: Duration.days(config.observability.retentionDays),
        },
        {
          // 2.7 — reclaim storage from uploads that never completed.
          id: ABORT_MULTIPART_RULE_ID,
          abortIncompleteMultipartUploadAfter: Duration.days(7),
        },
      ],
      // Stateful-resource removal (cfg.removal): RETAIN + no auto-delete in
      // `demo` so a stack teardown never destroys bulk data; DESTROY +
      // `autoDeleteObjects` in `dev` so an ephemeral environment cleans up fully.
      removalPolicy: retain ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      autoDeleteObjects: !retain,
    });

    // 2.5 — DenyStalePresignedUrls. A presigned GET/PUT whose signature is older
    // than 15 minutes is refused, so a leaked URL is useless beyond that window.
    // `s3:signatureAge` is in milliseconds; the condition only binds presigned
    // (query-string-signed) requests, so SigV4-header traffic from the app's
    // Lambdas is unaffected. Applied to `*` principal/object by design (2.5).
    bucket.addToResourcePolicy(
      new PolicyStatement({
        sid: 'DenyStalePresignedUrls',
        effect: Effect.DENY,
        principals: [new StarPrincipal()],
        actions: ['s3:GetObject', 's3:PutObject'],
        resources: [bucket.arnForObjects('*')],
        conditions: {
          NumericGreaterThan: { 's3:signatureAge': MAX_SIGNATURE_AGE_MS },
        },
      }),
    );

    // CDK's concrete `Bucket` leaves `isWebsite` optional while `IBucket`
    // declares it required; under `exactOptionalPropertyTypes` that blocks a
    // direct assignment even though `Bucket` implements the interface at
    // runtime. Narrow once to the interface the consuming stacks depend on
    // (same pattern as the Network_Stack's `Vpc as IVpc`).
    this.artifactBucket = bucket as IBucket;
  }
}
