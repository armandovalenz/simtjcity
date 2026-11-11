// `lib/stacks/web-cert-stack.test.ts` — the full `Template.fromStack` unit suite
// for the Web_Cert_Stack (`SimTJ-<Env>-WebCert`), task 18.4.
//
// The Web_Cert_Stack is the single sanctioned place the literal `us-east-1`
// appears (design R-04, tech.md): CloudFront accepts an ACM certificate only
// from that region, so `bin/app.ts` constructs this stack with
// `region: 'us-east-1'` and `crossRegionReferences: true`. Every other SimTJ
// stack lives in the resolved deploy region. This suite pins, for both
// Environments synthesized from the committed `cdk.json` through the same
// `loadConfig(reader, {})` pattern the sibling stack tests use:
//
//   - the stack env region is `us-east-1` (21.5, R-04);
//   - the ACM certificate for `webDomainName` uses DNS validation
//     (`ValidationMethod: DNS`, 21.5), issued against the imported shared zone
//     without a `fromLookup`;
//   - on the committed default (`authDomainName` unset) there is exactly one
//     certificate and `authCertificate` is `undefined` (21.24);
//   - when `authDomainName` is set a second DNS-validated certificate appears
//     for it and `authCertificate` is defined (21.24).
//
// The committed `cdk.json` leaves `webHostedZoneId` at its `UNSET` default, so
// the certificate still synthesizes (a real deploy supplies the zone id) — the
// Web_Cert_Stack never gates certificate creation on the zone id, unlike the
// Web_Stack's Route 53 records.

import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { WebCertStack } from './web-cert-stack.js';

const ACM_CERTIFICATE = 'AWS::CertificateManager::Certificate';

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

/** Build the Web_Cert_Stack exactly as `bin/app.ts` does: us-east-1, cross-region. */
function webCertStack(env: Env, top: Record<string, unknown> = {}): WebCertStack {
  const config = configFor(env, top);
  return new WebCertStack(new App(), `${config.envPrefix}WebCert`, {
    config,
    region: 'us-east-1',
    crossRegionReferences: true,
  });
}

function templateFor(env: Env, top: Record<string, unknown> = {}): Template {
  return Template.fromStack(webCertStack(env, top));
}

/** A valid P1 `authDomainName` override: a strict subdomain of the shared zone. */
const AUTH_DOMAIN = (env: Env): string =>
  env === 'dev' ? 'auth.dev.simtjcity.forkork.com' : 'auth.simtjcity.forkork.com';

describe('Feature: infrastructure-security — Web_Cert_Stack (R21)', () => {
  // ---- Stack identity and region ------------------------------------------

  it.each(ENVS)('names the stack SimTJ-<Env>-WebCert in %s', (env) => {
    expect(webCertStack(env).stackName).toBe(`SimTJ-${prefixWord(env)}-WebCert`);
  });

  it.each(ENVS)(
    'places the stack in us-east-1, not the deploy region (21.5, R-04) in %s',
    (env) => {
      // The config region is us-west-2; the stack must override to us-east-1 so
      // CloudFront can consume the certificate.
      expect(webCertStack(env).region).toBe('us-east-1');
    },
  );

  // ---- The web certificate: DNS-validated, one by default -----------------

  it.each(ENVS)('creates the webDomainName certificate with DNS validation (21.5) in %s', (env) => {
    const cfg = configFor(env);
    templateFor(env).hasResourceProperties(ACM_CERTIFICATE, {
      DomainName: cfg.web.domainName,
      ValidationMethod: 'DNS',
    });
  });

  it.each(ENVS)(
    'creates exactly one certificate on the committed default (authDomainName unset) in %s',
    (env) => {
      templateFor(env).resourceCountIs(ACM_CERTIFICATE, 1);
    },
  );

  it.each(ENVS)(
    'leaves authCertificate undefined on the committed default (21.24) in %s',
    (env) => {
      expect(webCertStack(env).authCertificate).toBeUndefined();
    },
  );

  it.each(ENVS)('exposes webCertificate as a typed reference in %s', (env) => {
    expect(webCertStack(env).webCertificate).toBeDefined();
  });

  it.each(ENVS)('synthesizes the certificate even with the UNSET zone id in %s', (env) => {
    // The committed cdk.json leaves webHostedZoneId at UNSET; the certificate is
    // still created (a real deploy supplies the id), unlike the Web_Stack records.
    expect(configFor(env).web.hostedZoneId).toBe('UNSET');
    templateFor(env).resourceCountIs(ACM_CERTIFICATE, 1);
  });

  // ---- The P1 auth certificate: present only when authDomainName is set ----

  it.each(ENVS)(
    'creates a second DNS-validated certificate for authDomainName when set (21.24) in %s',
    (env) => {
      const authDomainName = AUTH_DOMAIN(env);
      const template = templateFor(env, { authDomainName });
      template.resourceCountIs(ACM_CERTIFICATE, 2);
      template.hasResourceProperties(ACM_CERTIFICATE, {
        DomainName: authDomainName,
        ValidationMethod: 'DNS',
      });
      // The web certificate still exists alongside it.
      template.hasResourceProperties(ACM_CERTIFICATE, {
        DomainName: configFor(env, { authDomainName }).web.domainName,
        ValidationMethod: 'DNS',
      });
    },
  );

  it.each(ENVS)(
    'exposes authCertificate as a typed reference when authDomainName is set in %s',
    (env) => {
      expect(webCertStack(env, { authDomainName: AUTH_DOMAIN(env) }).authCertificate).toBeDefined();
    },
  );

  it.each(ENVS)('still places the stack in us-east-1 when authDomainName is set in %s', (env) => {
    expect(webCertStack(env, { authDomainName: AUTH_DOMAIN(env) }).region).toBe('us-east-1');
  });

  it.each(ENVS)(
    'creates no Route53 record set — DNS validation references the zone, never writes it (1.6) in %s',
    (env) => {
      // With a real zone id the certificate DNS validation still creates no
      // RecordSet at synth (CDK only emits the validation CNAME at deploy via the
      // certificate), and the committed UNSET path creates none either.
      templateFor(env, { webHostedZoneId: 'Z1234567890ABCDEFGHIJ' }).resourceCountIs(
        'AWS::Route53::RecordSet',
        0,
      );
    },
  );

  it.each(ENVS)('never performs a fromLookup — no context-dependent synth (1.7) in %s', (env) => {
    // A credential-free synth is byte-stable: the template carries no hosted-zone
    // lookup marker and the certificate uses the imported zone by id only.
    const template = templateFor(env);
    const json = JSON.stringify(template.toJSON());
    expect(json).not.toContain('AWS::Route53::HostedZone');
    // The certificate is present and DNS-validated — the only resource the stack owns.
    template.hasResourceProperties(ACM_CERTIFICATE, {
      ValidationMethod: 'DNS',
      DomainValidationOptions: Match.anyValue(),
    });
  });
});
