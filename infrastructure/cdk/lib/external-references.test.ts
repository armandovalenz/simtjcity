// Minimal smoke test for the external-references allowlist and its helpers.
// Confirms the allowlist is well-formed and the credential-free ARN composers
// build the stable CDK bootstrap names.

import { App, Stack } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';

import {
  CDK_BOOTSTRAP_ROLE_FUNCTIONS,
  EXTERNAL_REFERENCES,
  cdkAssetBucketArn,
  cdkBootstrapRoleArn,
  cdkBootstrapRoleArns,
  externalReference,
  importHostedZone,
} from './external-references.js';

function stack(): Stack {
  return new Stack(new App(), 'Scope');
}

describe('EXTERNAL_REFERENCES', () => {
  it('has a unique, non-empty id and reason for every entry', () => {
    const ids = new Set<string>();
    for (const ref of EXTERNAL_REFERENCES) {
      expect(ref.id.length).toBeGreaterThan(0);
      expect(ref.reason.length).toBeGreaterThan(0);
      expect(ref.description.length).toBeGreaterThan(0);
      expect(ids.has(ref.id)).toBe(false);
      ids.add(ref.id);
    }
  });

  it('looks up a registered reference and throws on an unknown id', () => {
    expect(externalReference('web-hosted-zone').kind).toBe('route53-hosted-zone');
    expect(() => externalReference('nope')).toThrow(/not in EXTERNAL_REFERENCES/);
  });
});

describe('credential-free ARN composers', () => {
  // These ARNs embed the `AWS::Partition` pseudo-parameter, so the partition
  // segment stays a token; the account/region-scoped resource name is composed
  // credential-free and asserted here as a suffix.

  it('builds each CDK bootstrap role ARN from account and region', () => {
    const arn = cdkBootstrapRoleArn(stack(), 'deploy', '123456789012', 'us-west-2');
    expect(arn).toContain(
      ':iam::123456789012:role/cdk-hnb659fds-deploy-role-123456789012-us-west-2',
    );
  });

  it('builds all three bootstrap role ARNs', () => {
    const arns = cdkBootstrapRoleArns(stack(), '123456789012', 'us-east-1');
    expect(arns).toHaveLength(CDK_BOOTSTRAP_ROLE_FUNCTIONS.length);
    expect(
      arns.some((a) =>
        a.includes(
          ':iam::123456789012:role/cdk-hnb659fds-image-publishing-role-123456789012-us-east-1',
        ),
      ),
    ).toBe(true);
  });

  it('builds the CDK asset bucket ARN', () => {
    expect(cdkAssetBucketArn(stack(), '123456789012', 'us-west-2')).toContain(
      ':s3:::cdk-hnb659fds-assets-123456789012-us-west-2',
    );
  });

  it('imports a hosted zone without a lookup', () => {
    const scope = stack();
    const zone = importHostedZone(scope, 'WebZone', {
      hostedZoneId: 'Z123456ABCDEFG',
      zoneName: 'forkork.com',
    });
    expect(zone.hostedZoneId).toBe('Z123456ABCDEFG');
    expect(zone.zoneName).toBe('forkork.com');
  });
});
