// `lib/external-references.ts` — every resource the Infra_App references but
// does not create.
//
// Requirement 1 criterion 6: a resource referenced by ARN or name must be one
// created by another stack of the Infra_App or an AWS-managed / externally-owned
// resource. The cross-stack references are passed as typed construct props in
// `bin/app.ts` (criterion 5); this file is the single, reviewable allowlist for
// the *other* kind — resources created outside this app that stacks still must
// point at. Each entry carries a written reason, and the no-literals source scan
// (test task 8.4) treats this list as the only place such references may appear.
//
// All helpers here are credential-free (design mechanism 4): hosted zones use
// `HostedZone.fromHostedZoneAttributes` rather than `fromLookup`, and bootstrap
// and asset ARNs are built by string composition from the account and region,
// never discovered by an API call.

import { Stack } from 'aws-cdk-lib';
import { HostedZone, type IHostedZone } from 'aws-cdk-lib/aws-route53';
import type { Construct } from 'constructs';

/** The categories of externally-owned resource this app may reference (1.6). */
export type ExternalReferenceKind =
  | 'route53-hosted-zone'
  | 'ses-identity'
  | 'cdk-bootstrap-role'
  | 'cdk-asset-bucket'
  | 'aws-managed';

/** One allowlisted reference to a resource this app does not create (1.6). */
export interface ExternalReference {
  /** Stable identifier used in reviews and in the no-literals allowlist. */
  readonly id: string;
  readonly kind: ExternalReferenceKind;
  /** Human-readable description of the referenced resource. */
  readonly description: string;
  /** Why the app references it instead of creating it. */
  readonly reason: string;
}

/**
 * The complete allowlist. Adding a reference to the app means adding a row here
 * with a reason; the source scan (8.4) fails on any external reference absent
 * from this list.
 */
export const EXTERNAL_REFERENCES: readonly ExternalReference[] = [
  {
    id: 'web-hosted-zone',
    kind: 'route53-hosted-zone',
    description:
      'The Route 53 public hosted zone named by `webHostedZoneName` (forkork.com), by ID `webHostedZoneId`.',
    reason:
      'The forkork.com zone is shared with the Kork_App and predates this app; it is referenced by ID, never created or modified (IS-5, IS-10, requirement 21).',
  },
  {
    id: 'ses-hosted-zone',
    kind: 'route53-hosted-zone',
    description: 'The Route 53 hosted zone for Easy DKIM records, by ID `sesHostedZoneId`.',
    reason:
      'Same shared forkork.com zone as the web zone; DKIM CNAMEs are added into it but the zone itself is owned elsewhere (IS-3, requirement 14).',
  },
  {
    id: 'ses-existing-identity',
    kind: 'ses-identity',
    description:
      'An existing SES domain identity for the Ses_Sender_Domain, referenced WHERE `sesExistingIdentity` is true.',
    reason:
      'The Kork_App or the sibling Environment may already own the forkork.com SES identity; recreating it would conflict (IS-3, requirement 14.20).',
  },
  {
    id: 'cdk-bootstrap-roles',
    kind: 'cdk-bootstrap-role',
    description:
      'The CDK bootstrap roles cdk-hnb659fds-{deploy,lookup,file-publishing}-role-<account>-<region>.',
    reason:
      'Created once per account/region by `cdk bootstrap`; the CI_Access_Stack grants `sts:AssumeRole` on them and never creates them (CI_Access_Stack, requirement 16.2).',
  },
  {
    id: 'cdk-asset-buckets',
    kind: 'cdk-asset-bucket',
    description: 'The CDK bootstrap asset bucket cdk-hnb659fds-assets-<account>-<region>.',
    reason:
      'Created by `cdk bootstrap`; the Diff CI role reads templates and assets from it (CI_Access_Stack, requirement 16.3).',
  },
  {
    id: 'cdk-bootstrap-version-parameter',
    kind: 'aws-managed',
    description: 'The SSM parameter /cdk-bootstrap/hnb659fds/version.',
    reason:
      'Written by `cdk bootstrap`; the Diff CI role reads it to check the bootstrap version (CI_Access_Stack, requirement 16.3).',
  },
] as const;

/** The CDK bootstrap qualifier this app relies on (the CDK default). */
export const CDK_BOOTSTRAP_QUALIFIER = 'hnb659fds' as const;

/**
 * The CDK bootstrap role functions the CI deploy role may assume (16.2): the
 * ones `cdk diff` and `cdk deploy` use. `image-publishing` is deliberately
 * omitted: no stack synthesizes a Docker image asset (the SUMO image is pushed
 * to ECR outside CDK). Add it here if a stack ever gains one.
 */
export const CDK_BOOTSTRAP_ROLE_FUNCTIONS = ['deploy', 'lookup', 'file-publishing'] as const;

/** One of the CDK bootstrap role functions. */
export type CdkBootstrapRoleFunction = (typeof CDK_BOOTSTRAP_ROLE_FUNCTIONS)[number];

/** Look up an entry in the allowlist by id, or throw if it is not registered. */
export function externalReference(id: string): ExternalReference {
  const entry = EXTERNAL_REFERENCES.find((ref) => ref.id === id);
  if (entry === undefined) {
    throw new Error(`external reference "${id}" is not in EXTERNAL_REFERENCES (1.6)`);
  }
  return entry;
}

/**
 * Import the shared Route 53 hosted zone by ID and name, without a lookup
 * (mechanism 4). `zoneName` is `webHostedZoneName`; `hostedZoneId` is the
 * resolved `webHostedZoneId` or `sesHostedZoneId`.
 */
export function importHostedZone(
  scope: Construct,
  id: string,
  attrs: { readonly hostedZoneId: string; readonly zoneName: string },
): IHostedZone {
  return HostedZone.fromHostedZoneAttributes(scope, id, {
    hostedZoneId: attrs.hostedZoneId,
    zoneName: attrs.zoneName,
  });
}

/**
 * The ARN of one CDK bootstrap role for the given account and region, composed
 * from the stable bootstrap naming — never discovered by an API call. The CDK
 * partition is read from the scope so a non-`aws` partition still works.
 */
export function cdkBootstrapRoleArn(
  scope: Construct,
  role: CdkBootstrapRoleFunction,
  account: string,
  region: string,
): string {
  const partition = Stack.of(scope).partition;
  return `arn:${partition}:iam::${account}:role/cdk-${CDK_BOOTSTRAP_QUALIFIER}-${role}-role-${account}-${region}`;
}

/** The ARNs of the CDK bootstrap roles for one account/region (16.2). */
export function cdkBootstrapRoleArns(scope: Construct, account: string, region: string): string[] {
  return CDK_BOOTSTRAP_ROLE_FUNCTIONS.map((role) =>
    cdkBootstrapRoleArn(scope, role, account, region),
  );
}

/**
 * The ARN of the CDK bootstrap asset bucket for one account/region, composed
 * from the stable bootstrap naming. Used by the Diff CI role (16.3).
 */
export function cdkAssetBucketArn(scope: Construct, account: string, region: string): string {
  const partition = Stack.of(scope).partition;
  return `arn:${partition}:s3:::cdk-${CDK_BOOTSTRAP_QUALIFIER}-assets-${account}-${region}`;
}
