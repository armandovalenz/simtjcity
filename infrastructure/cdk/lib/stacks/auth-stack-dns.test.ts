// Feature: infrastructure-security — Auth_Stack Route 53 record names.
//
// Regression guard for the first dev deploy: the DKIM `CNAME` name is a GetAtt
// token that already resolves to the FQDN, and CDK appended the zone a second
// time (`<token>._domainkey.forkork.com.forkork.com.`), so DKIM never verified.
import { App } from 'aws-cdk-lib';
import { Certificate } from 'aws-cdk-lib/aws-certificatemanager';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, loadConfig } from '../config.js';
import { AuthStack } from './auth-stack.js';

const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;
const ZONE = 'Z0866965NX6RGEXNCQ00';

function reader(top: Record<string, unknown>): ContextReader {
  return {
    tryGetContext: (key: string): unknown => (key === 'environments' ? COMMITTED : top[key]),
  };
}

const config = loadConfig(
  reader({
    env: 'dev',
    region: 'us-west-2',
    sesHostedZoneId: ZONE,
    webHostedZoneId: ZONE,
    authDomainName: 'auth.dev.simtjcity.forkork.com',
  }),
  {},
);
const app = new App();
const authCertificate = Certificate.fromCertificateArn(
  app,
  'AuthCert',
  'arn:aws:acm:us-east-1:111111111111:certificate/00000000-0000-0000-0000-000000000000',
);
const template = Template.fromStack(
  new AuthStack(app, 'SimTJ-Dev-Auth', { config, authCertificate }),
);
const records = Object.values(template.findResources('AWS::Route53::RecordSet')).map(
  (r) => r.Properties as { Type: string; Name: unknown },
);

describe('Auth_Stack record names', () => {
  it.each([1, 2, 3])('DKIM CNAME %i is the GetAtt FQDN plus one trailing dot only', (n) => {
    const names = records.filter((r) => r.Type === 'CNAME').map((r) => JSON.stringify(r.Name));
    const expected = JSON.stringify({
      'Fn::Join': [
        '',
        [{ 'Fn::GetAtt': [expect.any(String), `DkimDNSTokenName${String(n)}`] }, '.'],
      ],
    });
    const matches = names.filter((name) =>
      new RegExp(
        `^\\{"Fn::Join":\\["",\\[\\{"Fn::GetAtt":\\["[A-Za-z0-9]+","DkimDNSTokenName${String(n)}"\\]\\},"\\."\\]\\]\\}$`,
      ).test(name),
    );
    expect(matches, `${expected} in ${names.join(' | ')}`).toHaveLength(1);
  });

  it('creates exactly three DKIM CNAMEs and none carries the zone name', () => {
    const cnames = records.filter((r) => r.Type === 'CNAME');
    expect(cnames).toHaveLength(3);
    for (const r of cnames) expect(JSON.stringify(r.Name)).not.toContain('forkork.com');
  });

  it('the auth alias A record is the literal FQDN with one trailing dot', () => {
    const a = records.filter((r) => r.Type === 'A');
    expect(a).toHaveLength(1);
    expect(a[0]?.Name).toBe('auth.dev.simtjcity.forkork.com.');
  });
});
