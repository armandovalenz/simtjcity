// `lib/stacks/web-cert-stack.ts` — the Web_Cert_Stack (`SimTJ-<Env>-WebCert`).
//
// CloudFront accepts an ACM certificate only from `us-east-1`, while every other
// SimTJ stack lives in the resolved deploy region (the CDK-context region in practice). The
// Web_Cert_Stack is the single sanctioned exception to "never hardcode the
// region" (tech.md, design R-04): it is constructed in `bin/app.ts` with the
// literal `region: 'us-east-1'` and `crossRegionReferences: true`, so the
// Web_Stack and the P1 Auth_Stack custom domain — both in the deploy region —
// can consume the `us-east-1` certificates through CDK's cross-region export
// mechanism. The literal `us-east-1` appears only in `bin/app.ts`; this file
// reads it from the `region` prop `SimtjStack` forwards to the `Stack` env.
//
// It creates:
//   - `webCertificate`: an ACM certificate for `webDomainName`, DNS-validated in
//     the shared Web_Hosted_Zone imported by `fromHostedZoneAttributes`
//     (`webHostedZoneId`, `webHostedZoneName`), with no `fromLookup` (mechanism
//     4). The Web_Stack distribution (task 18.2) attaches it as the viewer
//     certificate for its single alternate domain name.
//   - `authCertificate`: the same, for the P1 `authDomainName`, created only
//     when that key is set (the committed default leaves it unset, so nothing is
//     created and dev/demo synth is byte-stable). The Auth_Stack (task 18.3)
//     attaches it to the Cognito custom `UserPoolDomain`.
//
// DNS validation references the zone by ID without modifying or creating it
// (`external-references.ts` `web-hosted-zone`, 1.6). When `webHostedZoneId` is
// `UNSET` the certificate is still synthesized (so the Web_Stack wires cleanly
// and synth stays credential-free), exactly as the Api_Stack's P1 certificate
// does; a real deploy supplies the zone id out of band.
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-WebCert` via `stackName`, typed props only,
// no `fromLookup`, no `tryGetContext`. The stack creates no Lambda function and
// needs no statement from `PERMISSIONS`: ACM manages the certificate directly.

import {
  Certificate,
  CertificateValidation,
  type ICertificate,
} from 'aws-cdk-lib/aws-certificatemanager';
import type { Construct } from 'constructs';

import { importHostedZone } from '../external-references.js';
import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';

/**
 * Props for the Web_Cert_Stack: the shared frozen config, plus the `region`
 * override `bin/app.ts` sets to `us-east-1` (carried by `SimtjStackProps`) and
 * the `crossRegionReferences: true` flag it sets through `StackProps`.
 */
export type WebCertStackProps = SimtjStackProps;

/**
 * The `us-east-1` ACM certificates CloudFront and the P1 Cognito custom domain
 * need (design R-04, requirement 21.5).
 *
 * Exposes `webCertificate` (always) and `authCertificate` (only when
 * `authDomainName` is set) as typed construct references. `bin/app.ts` passes
 * them to the Web_Stack and the Auth_Stack as props; this app never imports a
 * certificate by name (1.5).
 */
export class WebCertStack extends SimtjStack {
  /** The `us-east-1` certificate for `webDomainName`, for the CloudFront distribution. */
  readonly webCertificate: ICertificate;
  /**
   * The `us-east-1` certificate for the P1 `authDomainName`, for the Cognito
   * custom `UserPoolDomain`. `undefined` when `authDomainName` is unset (the
   * committed default), so nothing is created and dev/demo synth is byte-stable.
   */
  readonly authCertificate: ICertificate | undefined;

  constructor(scope: Construct, name: string, props: WebCertStackProps) {
    // `bin/app.ts` passes `p('WebCert')` = `SimTJ-<Env>-WebCert`; `SimtjStack`
    // sets it as the stack name and asserts the `SimTJ-` prefix type. The
    // `region: 'us-east-1'` override and `crossRegionReferences: true` arrive on
    // `props` from `bin/app.ts`.
    super(scope, name as StackName, props);
    const { config } = props;

    // The shared `forkork.com` zone, imported by ID without a lookup (mechanism
    // 4, external reference `web-hosted-zone`). It is referenced only for the
    // certificates' DNS validation; this app never creates or modifies the zone
    // (1.6, IS-10). `webHostedZoneId` may be `UNSET`, in which case the
    // certificate still synthesizes (as the Api_Stack P1 cert does) and a real
    // deploy supplies the id.
    const zone = importHostedZone(this, 'WebHostedZone', {
      hostedZoneId: config.web.hostedZoneId,
      zoneName: config.web.hostedZoneName,
    });

    // The CloudFront viewer certificate for `webDomainName`, issued in
    // `us-east-1` (this stack's region) and DNS-validated in the Web_Hosted_Zone
    // (requirement 21.5). The Web_Stack distribution consumes it as a typed prop.
    this.webCertificate = new Certificate(this, 'WebCertificate', {
      domainName: config.web.domainName,
      validation: CertificateValidation.fromDns(zone),
    });

    // The P1 Cognito custom-domain certificate for `authDomainName`, created
    // only when the key is set (requirement 21.24/21.25). Cognito custom domains
    // also require the certificate in `us-east-1`, which this stack already
    // provides, so the Auth_Stack takes it as a cross-region prop (task 18.3).
    const authDomainName = config.web.authDomainName;
    this.authCertificate =
      authDomainName !== undefined
        ? new Certificate(this, 'AuthCertificate', {
            domainName: authDomainName,
            validation: CertificateValidation.fromDns(zone),
          })
        : undefined;
  }
}
