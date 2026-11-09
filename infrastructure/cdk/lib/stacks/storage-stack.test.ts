// Full Template.fromStack unit tests for the Storage_Stack (task 9.2).
//
// The Storage_Stack is the single private Artifact_Bucket that holds every bulk
// payload the rest of the app produces and reads. These assertions pin the
// Requirement 2 controls (2.1–2.10) and the design's guarantees against the
// synthesized CloudFormation template:
//   - exactly one S3 bucket, physical name `simtj-<env>-artifacts-<account>`
//     (lowercase prefix) (2.1);
//   - all four Block Public Access flags on (2.1);
//   - Object Ownership BucketOwnerEnforced / ACLs disabled (2.2);
//   - default SSE-S3 (AES256) encryption (2.3);
//   - enforceSSL → the aws:SecureTransport=false deny bucket-policy statement (2.4);
//   - the DenyStalePresignedUrls statement: Deny s3:GetObject/s3:PutObject when
//     NumericGreaterThan s3:signatureAge 900000 (2.5);
//   - versioning Enabled (2.6);
//   - lifecycle: noncurrent-version expiry = Environment retention (30 dev /
//     90 demo) and abort-incomplete-multipart after 7 days (2.6, 2.7);
//   - CORS limited to config.web.origins, methods GET/PUT/HEAD, max age 3600 (2.8);
//   - dev → DeletionPolicy Delete plus the auto-delete-objects custom resource;
//     demo → DeletionPolicy Retain and no auto-delete custom resource (cfg.removal);
//   - the physical stack name SimTJ-Dev-Storage / SimTJ-Demo-Storage.
//
// Both dev and demo InfraConfig objects are built via loadConfig(reader, {})
// from the committed cdk.json, reusing the reader/helper pattern from
// network-stack.test.ts and the construct tests.

import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { StorageStack } from './storage-stack.js';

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

function configFor(env: 'dev' | 'demo'): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2' }), {});
}

/** The physical stack name `bin/app.ts` passes as `p('Storage')`. */
function stackNameFor(env: 'dev' | 'demo'): `SimTJ-${string}` {
  return `SimTJ-${env === 'dev' ? 'Dev' : 'Demo'}-Storage`;
}

function storageStack(env: 'dev' | 'demo'): StorageStack {
  const config = configFor(env);
  return new StorageStack(new App(), stackNameFor(env), { config });
}

/** The one AWS::S3::Bucket resource's Properties in the synthesized template. */
function bucketProps(env: 'dev' | 'demo'): Record<string, unknown> {
  const buckets = Template.fromStack(storageStack(env)).findResources('AWS::S3::Bucket');
  const first = Object.values(buckets)[0];
  expect(first).toBeDefined();
  return first?.Properties as Record<string, unknown>;
}

describe('StorageStack', () => {
  it('names the stack SimTJ-Dev-Storage / SimTJ-Demo-Storage', () => {
    expect(storageStack('dev').stackName).toBe('SimTJ-Dev-Storage');
    expect(storageStack('demo').stackName).toBe('SimTJ-Demo-Storage');
  });

  it('creates exactly one S3 bucket named simtj-<env>-artifacts-<account> (lowercase prefix)', () => {
    for (const env of ['dev', 'demo'] as const) {
      const template = Template.fromStack(storageStack(env));
      template.resourceCountIs('AWS::S3::Bucket', 1);

      // The account is an unresolved token at synth, so the physical name is a
      // Fn::Join whose literal segment carries the lowercase `simtj-<env>-
      // artifacts-` prefix and the AWS::AccountId ref supplies global uniqueness.
      const name = (bucketProps(env) as { BucketName: { 'Fn::Join': [string, unknown[]] } })
        .BucketName;
      expect(name['Fn::Join']).toBeDefined();
      const parts = name['Fn::Join'][1];
      expect(parts[0]).toBe(`simtj-${env}-artifacts-`);
      expect(parts[1]).toEqual({ Ref: 'AWS::AccountId' });
    }
  });

  it('blocks all public access (all four PublicAccessBlockConfiguration flags true)', () => {
    for (const env of ['dev', 'demo'] as const) {
      Template.fromStack(storageStack(env)).hasResourceProperties('AWS::S3::Bucket', {
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
      });
    }
  });

  it('enforces Object Ownership BucketOwnerEnforced (ACLs disabled)', () => {
    for (const env of ['dev', 'demo'] as const) {
      Template.fromStack(storageStack(env)).hasResourceProperties('AWS::S3::Bucket', {
        OwnershipControls: {
          Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }],
        },
      });
    }
  });

  it('applies default SSE-S3 (AES256) encryption', () => {
    for (const env of ['dev', 'demo'] as const) {
      Template.fromStack(storageStack(env)).hasResourceProperties('AWS::S3::Bucket', {
        BucketEncryption: {
          ServerSideEncryptionConfiguration: [
            { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
          ],
        },
      });
    }
  });

  it('enables versioning', () => {
    for (const env of ['dev', 'demo'] as const) {
      Template.fromStack(storageStack(env)).hasResourceProperties('AWS::S3::Bucket', {
        VersioningConfiguration: { Status: 'Enabled' },
      });
    }
  });

  it('adds CORS: config.web.origins, methods GET/PUT/HEAD, max age 3600', () => {
    for (const env of ['dev', 'demo'] as const) {
      const expectedOrigins = [...configFor(env).web.origins];
      Template.fromStack(storageStack(env)).hasResourceProperties('AWS::S3::Bucket', {
        CorsConfiguration: {
          CorsRules: [
            Match.objectLike({
              AllowedMethods: ['GET', 'PUT', 'HEAD'],
              AllowedOrigins: expectedOrigins,
              MaxAge: 3600,
            }),
          ],
        },
      });
    }
  });

  it('allows http://localhost:5173 in dev CORS but not in demo', () => {
    const devCors = (
      bucketProps('dev') as {
        CorsConfiguration: { CorsRules: { AllowedOrigins: string[] }[] };
      }
    ).CorsConfiguration.CorsRules[0]?.AllowedOrigins;
    const demoCors = (
      bucketProps('demo') as {
        CorsConfiguration: { CorsRules: { AllowedOrigins: string[] }[] };
      }
    ).CorsConfiguration.CorsRules[0]?.AllowedOrigins;

    expect(devCors).toContain('https://dev.simtjcity.forkork.com');
    expect(devCors).toContain('http://localhost:5173');
    expect(demoCors).toContain('https://simtjcity.forkork.com');
    expect(demoCors).not.toContain('http://localhost:5173');
    expect(demoCors?.some((o) => o.startsWith('http://') || o.includes('localhost'))).toBe(false);
  });

  it('expires noncurrent versions at the Environment retention (30 dev / 90 demo) and aborts incomplete multipart uploads after 7 days', () => {
    const devRules = (
      bucketProps('dev') as {
        LifecycleConfiguration: { Rules: Record<string, unknown>[] };
      }
    ).LifecycleConfiguration.Rules;
    const demoRules = (
      bucketProps('demo') as {
        LifecycleConfiguration: { Rules: Record<string, unknown>[] };
      }
    ).LifecycleConfiguration.Rules;

    // Noncurrent-version expiry tracks the Environment retention.
    const devNoncurrent = devRules.find(
      (r) => (r as { NoncurrentVersionExpiration?: unknown }).NoncurrentVersionExpiration,
    ) as { NoncurrentVersionExpiration: { NoncurrentDays: number } };
    const demoNoncurrent = demoRules.find(
      (r) => (r as { NoncurrentVersionExpiration?: unknown }).NoncurrentVersionExpiration,
    ) as { NoncurrentVersionExpiration: { NoncurrentDays: number } };
    expect(devNoncurrent.NoncurrentVersionExpiration.NoncurrentDays).toBe(30);
    expect(demoNoncurrent.NoncurrentVersionExpiration.NoncurrentDays).toBe(90);

    // Abort incomplete multipart uploads after 7 days, in both environments.
    for (const rules of [devRules, demoRules]) {
      const abort = rules.find(
        (r) =>
          (r as { AbortIncompleteMultipartUpload?: unknown }).AbortIncompleteMultipartUpload,
      ) as { AbortIncompleteMultipartUpload: { DaysAfterInitiation: number } };
      expect(abort.AbortIncompleteMultipartUpload.DaysAfterInitiation).toBe(7);
    }
  });

  it('enforces TLS with an aws:SecureTransport=false deny bucket-policy statement', () => {
    for (const env of ['dev', 'demo'] as const) {
      Template.fromStack(storageStack(env)).hasResourceProperties('AWS::S3::BucketPolicy', {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Effect: 'Deny',
              Action: 's3:*',
              Condition: { Bool: { 'aws:SecureTransport': 'false' } },
            }),
          ]),
        },
      });
    }
  });

  it('adds the DenyStalePresignedUrls statement (Deny Get/Put when signatureAge > 900000)', () => {
    for (const env of ['dev', 'demo'] as const) {
      Template.fromStack(storageStack(env)).hasResourceProperties('AWS::S3::BucketPolicy', {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({
              Sid: 'DenyStalePresignedUrls',
              Effect: 'Deny',
              // StarPrincipal renders as the bare string "*", not { AWS: "*" }.
              Principal: '*',
              Action: ['s3:GetObject', 's3:PutObject'],
              Condition: {
                NumericGreaterThan: { 's3:signatureAge': 900000 },
              },
            }),
          ]),
        },
      });
    }
  });

  it('removes the dev bucket (DeletionPolicy Delete) and provisions the auto-delete-objects custom resource', () => {
    const template = Template.fromStack(storageStack('dev'));

    // The bucket is destroyed with its stack in the ephemeral dev environment.
    template.hasResource('AWS::S3::Bucket', {
      DeletionPolicy: 'Delete',
      UpdateReplacePolicy: 'Delete',
    });

    // autoDeleteObjects emits a Custom::S3AutoDeleteObjects custom resource so
    // the bucket can be emptied before deletion.
    template.resourceCountIs('Custom::S3AutoDeleteObjects', 1);
  });

  it('retains the demo bucket (DeletionPolicy Retain) with no auto-delete custom resource', () => {
    const template = Template.fromStack(storageStack('demo'));

    // A demo stack teardown never destroys bulk data.
    template.hasResource('AWS::S3::Bucket', {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
    });

    // No auto-delete lambda or custom resource when the bucket is retained.
    template.resourceCountIs('Custom::S3AutoDeleteObjects', 0);
  });

  it('differs between environments in retention, removal policy and CORS origins', () => {
    const devBucket = Object.values(
      Template.fromStack(storageStack('dev')).findResources('AWS::S3::Bucket'),
    )[0];
    const demoBucket = Object.values(
      Template.fromStack(storageStack('demo')).findResources('AWS::S3::Bucket'),
    )[0];

    const devNoncurrent = (
      devBucket?.Properties as {
        LifecycleConfiguration: {
          Rules: { NoncurrentVersionExpiration?: { NoncurrentDays: number } }[];
        };
      }
    ).LifecycleConfiguration.Rules.find((r) => r.NoncurrentVersionExpiration);
    const demoNoncurrent = (
      demoBucket?.Properties as {
        LifecycleConfiguration: {
          Rules: { NoncurrentVersionExpiration?: { NoncurrentDays: number } }[];
        };
      }
    ).LifecycleConfiguration.Rules.find((r) => r.NoncurrentVersionExpiration);

    expect(devNoncurrent?.NoncurrentVersionExpiration?.NoncurrentDays).toBe(30);
    expect(demoNoncurrent?.NoncurrentVersionExpiration?.NoncurrentDays).toBe(90);
    expect(devBucket?.DeletionPolicy).toBe('Delete');
    expect(demoBucket?.DeletionPolicy).toBe('Retain');
  });
});
