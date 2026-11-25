// `lib/stacks/auth-stack.ts` — the Auth_Stack (`SimTJ-<Env>-Auth`).
//
// The Cognito identity plane of one Environment (Requirement 14, decision D-03:
// passwordless email one-time code, admin-created users only, no self sign-up).
// This file covers PARTS ONE, TWO and THREE of four (tasks 12.1–12.4).
//
// Part 12.1 builds the pieces that do not depend on SES:
//
//   - the user pool (Essentials, email-only sign-in, EMAIL_OTP first factor),
//   - the managed-login / hosted-UI Cognito domain and its branding,
//   - the Public_Client (SPA, no secret, OAuth code grant) and, in `dev` only,
//     the E2E_Client (password auth, no OAuth),
//   - the four Role_Groups from `@simtj/contracts` `ROLES`,
//   - in `dev` only, the empty E2E_Users_Secret resource.
//
// Part 12.2 (this section, after the Role_Groups) adds the SES plane
// (14.18–14.25, 14.44–14.51; design IS-3) and replaces the temporary
// `UserPoolEmail.withCognito()` seam with `UserPoolEmail.withSES(...)` so Cognito
// sends sign-in codes through SES with `DEVELOPER` sending:
//
//   - the Ses_Identity per `SesMode` — a domain identity with Easy DKIM
//     (`DOMAIN_CREATE`), a referenced existing identity (`DOMAIN_EXISTING`), or a
//     single verified email address identity (`EMAIL_FALLBACK`),
//   - the three Easy DKIM `CNAME`s in the Ses_Hosted_Zone, only on the
//     domain-create path with a known `sesHostedZoneId` (14.45, 14.47, 14.48),
//   - the `SesIdentityPolicy` sending-authorization policy that lets only Cognito
//     send on the identity, scoped to this account, user pool and from-address
//     (14.23, 14.50),
//   - the `SesVerificationWaiter`, only on the domain-create path with a zone ID,
//     that blocks the email configuration until verification/DKIM are `SUCCESS`
//     (IS-3, R-11),
//   - the Ses_Configuration_Set `simtj-<env>-auth-email` with its SNS and
//     CloudWatch event destinations (14.21),
//   - the Email_Events_Topic `SimTJ-<Env>-EmailEvents` (SSE, TLS-only, SES-scoped
//     publish policy, `alertEmails` subscriptions) (14.21).
//
// Part 12.3 (this section, after the E2E_Users_Secret) adds the identity
// plane's last pieces (Requirement 14 criteria 1, 7–9, 26, 44; 20.1, 20.7–20.9;
// design IS-7):
//
//   - the Pre_Token_Trigger `ComponentFunction` (`pre-token`, `nodejs24.x`,
//     `arm64`, 5 s timeout, empty environment, own-logs-only role), wired to the
//     user pool through `UserPoolOperation.PRE_TOKEN_GENERATION_CONFIG` at
//     `LambdaVersion.V2_0` so the V2 event carries `groupConfiguration` and
//     supports the `groupsToOverride` role claim. `addTrigger` also grants
//     Cognito permission to invoke it. The handler lives in `services/api`
//     (owned by `geo-agent`); only the build-output dir is referenced (19.4),
//     and `ComponentFunction` falls back to an inline placeholder when it is
//     absent so synth stays credential-free (A-12).
//   - every stack `CfnOutput` (14.26, 14.44): user pool ID, Cognito domain URL,
//     Public_Client ID, the `dev` E2E_Client ID, Ses_Identity ARN,
//     Sender_Address, configuration set name, and — on the domain-create path
//     only — the DKIM record names/values. No secret value is ever output.
//
// Part 18.3 (P1) adds the `authDomainName` custom `UserPoolDomain`: when
// `authDomainName` is set, the identity plane is served from that subdomain with
// managed login version 2 and the `us-east-1` Web_Cert_Stack certificate
// (cross-region prop), a single alias `A` record in the Web_Hosted_Zone from
// `planDnsRecords`, and `cognitoDomainUrl` = `https://<authDomainName>`. The
// committed default leaves `authDomainName` unset, so this stack keeps the
// Cognito prefix domain and creates no custom domain or alias record (21.24,
// 21.25).
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-Auth` via the `p()` helper in `bin/app.ts`,
// typed props only, no `fromLookup`, no `tryGetContext`. This stack creates no
// IAM for other roles; consuming roles (the Membership_Service read actions, the
// Allowlist_Admin write actions) come from `PERMISSIONS` in their own stacks.
// Per 14.42 / the NO_E2E_SECRET_READ lint rule, no role is granted read on the
// E2E_Users_Secret — this stack grants nothing on it.
//
// Requirement 14.9 forbids a literal callback URL, logout URL or Cognito domain
// URL in the source: callback/logout URLs come from `deriveAuthUrls`, and
// `cognitoDomainUrl` is `domain.baseUrl()`, whose `.auth.<region>.amazoncognito`
// host is assembled inside `aws-cdk-lib`, not written here.

import * as path from 'node:path';

import { Arn, ArnFormat, CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import {
  AccountRecovery,
  CfnManagedLoginBranding,
  CfnUserPoolGroup,
  FeaturePlan,
  LambdaVersion,
  ManagedLoginVersion,
  Mfa,
  OAuthScope,
  UserPool,
  type UserPoolClient,
  UserPoolClientIdentityProvider,
  type UserPoolDomain,
  UserPoolEmail,
  UserPoolOperation,
} from 'aws-cdk-lib/aws-cognito';
import type { ICertificate } from 'aws-cdk-lib/aws-certificatemanager';
import { Effect, PolicyStatement, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import {
  CloudWatchDimensionSource,
  ConfigurationSet,
  ConfigurationSetTlsPolicy,
  EmailSendingEvent,
  EventDestination,
  Identity,
  EmailIdentity,
  type DkimRecord,
} from 'aws-cdk-lib/aws-ses';
import { RetentionDays } from 'aws-cdk-lib/aws-logs';
import { ARecord, CnameRecord, RecordTarget } from 'aws-cdk-lib/aws-route53';
import { UserPoolDomainTarget } from 'aws-cdk-lib/aws-route53-targets';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Topic, type ITopic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { ROLES, ROLE_RANK, type Role } from '@simtj/contracts';
import type { Construct } from 'constructs';

import { deriveAuthUrls } from '../auth-urls.js';
import { repoRoot } from '../repo-root.js';
import { planDnsRecords } from '../dns-plan.js';
import { importHostedZone } from '../external-references.js';
import { checkPhysicalName } from '../naming.js';
import type { ArnContext, ArnResourceNames } from '../permissions.js';
import { ComponentFunction } from '../constructs/component-function.js';
import { SesIdentityPolicy } from '../constructs/ses-identity-policy.js';
import { SesVerificationWaiter } from '../constructs/ses-verification-waiter.js';
import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';

/** Access and ID token validity on every app client: exactly 60 minutes (14.11). */
const TOKEN_VALIDITY_MINUTES = 60 as const;

/** Password policy minimum length (14.15): at least 12, with all four classes. */
const PASSWORD_MIN_LENGTH = 12 as const;

/** The E2E_Users_Secret name, `dev` only (14.36). */
const E2E_USERS_SECRET_NAME = '/simtj/dev/auth/e2e-users' as const;

/**
 * The CloudWatch event-destination dimension (14.21, design Ses_Configuration_
 * Set row): `ses:configuration-set` sourced from the SES `MESSAGE_TAG` auto-tag,
 * with the configuration-set name as the default value.
 */
const SES_CONFIG_SET_DIMENSION = 'ses:configuration-set' as const;

/** The Pre_Token_Trigger timeout: exactly 5 seconds (14 criterion 7, 20.7). */
const PRE_TOKEN_TIMEOUT_SECONDS = 5 as const;

/** The Pre_Token_Trigger handler entrypoint in the `services/api` build output. */
const PRE_TOKEN_HANDLER = 'index.handler' as const;

/**
 * The `services/api` build output for the pre-token handler (19.4, design
 * "Function inventory": `services/api/dist/pre-token`). The handler is owned by
 * `geo-agent`; this stack only references the build-output directory and copies
 * no handler source into `infrastructure/cdk`. When the directory is absent,
 * `ComponentFunction` falls back to an inline placeholder so a credential-free
 * synth stays clean (A-12). The path is resolved from this module up to the
 * repo root so it is stable regardless of the synth working directory.
 */
const PRE_TOKEN_CODE_DIR = path.join(repoRoot(import.meta.url), 'services/api/dist/pre-token');

/** Props for the Auth_Stack: the shared frozen config, plus the P1 cert (18.3). */
export interface AuthStackProps extends SimtjStackProps {
  /**
   * The `us-east-1` ACM certificate for the P1 `authDomainName`, from the
   * Web_Cert_Stack (`webCert.authCertificate`). Cognito custom domains require
   * the certificate in `us-east-1`, so it is created in that region's stack and
   * consumed here as a cross-region typed prop (design R-04, 21.25); `bin/app.ts`
   * sets `crossRegionReferences: true` on this stack for the export. It is
   * `undefined` whenever `authDomainName` is unset (the committed default), in
   * which case this stack creates no custom `UserPoolDomain` and the Cognito
   * prefix domain's `baseUrl()` remains `cognitoDomainUrl` — keeping dev/demo
   * synth byte-stable. Never imported by name.
   */
  readonly authCertificate?: ICertificate;
}

/**
 * The Cognito identity plane of one Environment (Requirement 14, D-03).
 *
 * Exposes the typed references the later parts of task 12 and the other stacks
 * consume: `userPool`, `publicClient`, `e2eClient` (`dev` only), `domain`,
 * `cognitoDomainUrl`, `acceptedClientIds` (the Api_Stack JWT audience and the
 * Realtime_Stack authorizer client list, 14.42), `e2eUsersSecret` (`dev` only),
 * the SES references (`sesIdentityArn`, `senderAddress`, `configurationSetName`,
 * `emailEventsTopic`, `dkimRecords`), the Pre_Token_Trigger (`preTokenTrigger`,
 * `functions`) and the stack outputs.
 */
export class AuthStack extends SimtjStack {
  /** The Cognito user pool `simtj-<env>-users` (14.1). */
  readonly userPool: UserPool;

  /** The managed-login Cognito prefix domain (14.4). */
  readonly domain: UserPoolDomain;

  /**
   * The managed-login base URL. Without the P1 custom domain it is the hosted-UI
   * `https://<prefix>.auth.<region>.amazoncognito.com` assembled by
   * `aws-cdk-lib`'s `baseUrl()`; when `authDomainName` is set (18.3) it is
   * `https://<authDomainName>`. Either way no Cognito-host literal lives in this
   * source (14.9).
   */
  readonly cognitoDomainUrl: string;

  /** The public SPA app client `simtj-<env>-web`, no secret (14.7–14.11). */
  readonly publicClient: UserPoolClient;

  /** The `simtj-dev-e2e` password client; `undefined` outside `dev` (14.13, 14.14). */
  readonly e2eClient: UserPoolClient | undefined;

  /**
   * The app client IDs accepted downstream: the Public_Client in every
   * Environment, plus the E2E_Client in `dev` only (14.42). The Api_Stack JWT
   * authorizer audience and the Realtime_Stack custom-authorizer client list
   * both read this.
   */
  readonly acceptedClientIds: readonly string[];

  /**
   * The empty E2E_Users_Secret, created in `dev` only (14.36); `undefined` in
   * `demo`. Populated out-of-band by the Auth_Secrets_Script (task 25.7), never
   * from the repo, context or the synth environment. No role reads it (14.42).
   */
  readonly e2eUsersSecret: Secret | undefined;

  /**
   * The ARN of the Ses_Identity Cognito sends from (14.22, 14.26). For
   * `DOMAIN_CREATE` and `EMAIL_FALLBACK` it is the ARN of the identity this
   * stack creates; for `DOMAIN_EXISTING` it is composed from account, region and
   * domain (the identity is owned elsewhere, design Ses_Identity row). 12.3
   * emits it as the Ses_Identity ARN output.
   */
  readonly sesIdentityArn: string;

  /** The Sender_Address Cognito sends from, e.g. `noreply@forkork.com` (14.22, 14.26). */
  readonly senderAddress: string;

  /** The Ses_Configuration_Set name `simtj-<env>-auth-email` (14.21, 14.22). */
  readonly configurationSetName: string;

  /**
   * The Email_Events_Topic `SimTJ-<Env>-EmailEvents` that receives SES bounce and
   * complaint events (14.21). The Observability_Stack reads this typed reference
   * (design `bin/app.ts` wiring); nothing else creates an SES event topic.
   */
  readonly emailEventsTopic: ITopic;

  /**
   * The three Easy DKIM records of a created domain identity, in the order SES
   * surfaces them; empty on the existing-identity and email-fallback paths.
   * 12.3 emits their names/values as outputs on the domain-create path (14.44).
   */
  readonly dkimRecords: readonly DkimRecord[];

  /**
   * The Pre_Token_Trigger `ComponentFunction` (`pre-token`, `nodejs24.x`,
   * `arm64`, 5 s timeout, own logs only), attached to the user pool as its
   * pre-token-generation trigger with `LambdaVersion.V2_0` (Requirement 14
   * criteria 1, 7, 8, 9; 20.1, 20.7–20.9; IS-7). The handler is owned by
   * `geo-agent` in `services/api`; this stack owns only the function resource,
   * its Component_Role and the trigger wiring (IR-001). The Observability_Stack
   * reads this typed reference for the p95 and error alarms (20.11).
   */
  readonly preTokenTrigger: ComponentFunction;

  /**
   * Every `ComponentFunction` this stack owns, for the Observability_Stack's
   * `functions` prop (design `bin/app.ts` wiring: `...auth.functions`). Only the
   * Pre_Token_Trigger today.
   */
  readonly functions: readonly ComponentFunction[];

  constructor(scope: Construct, name: string, props: AuthStackProps) {
    // `bin/app.ts` passes `p('Auth')` = `SimTJ-<Env>-Auth`; `SimtjStack` sets it
    // as the stack name and asserts the `SimTJ-` prefix type.
    super(scope, name as StackName, props);
    const { config } = props;
    const { env, auth, ses } = config;
    const retain = config.removal.stateful === 'RETAIN';

    // The account token, used for the SES identity ARN and the SES-publish
    // condition on the Email_Events_Topic. `Stack.of(this).account` is the
    // resolved account or a token when synth runs without credentials; either
    // way it stays within this Environment's ARNs (8.6).
    const account = Stack.of(this).account;
    const region = Stack.of(this).region;

    // The SES-created resources (identity, DKIM records, configuration set,
    // event topic) are built FIRST so the user pool's SES email configuration
    // can name them. The sending-authorization policy needs the user pool ARN,
    // so it is created AFTER the pool; the email configuration's `sourceArn` is
    // composed from config, not from the identity construct, so there is no
    // construct cycle. The verification waiter (when present) is held here so a
    // dependency from the user pool can be added once the pool exists.
    let sesVerificationWaiter: SesVerificationWaiter | undefined;
    this.senderAddress = ses.senderAddress;
    this.configurationSetName = checkPhysicalName(
      'lowercase',
      `${config.lowerPrefix}auth-email`,
      env,
    );

    // 0a. Email_Events_Topic --------------------------------------------------
    //
    // `SimTJ-<Env>-EmailEvents` receives SES bounce and complaint events (14.21).
    // SSE with the AWS-managed SNS key (`masterKey` omitted → AWS-managed key),
    // a TLS-only topic policy, a SES-publish statement scoped to this account and
    // the configuration-set ARN, and one email subscription per `alertEmails`.
    const emailEventsTopic = new Topic(this, 'EmailEventsTopic', {
      topicName: checkPhysicalName('mixedCase', `${config.envPrefix}EmailEvents`, env),
      enforceSSL: true,
    });
    this.emailEventsTopic = emailEventsTopic;

    // SES publishes to the topic; restrict the publisher to this account and the
    // one configuration-set ARN (design Email_Events_Topic row). The
    // configuration-set ARN is composed from account/region/name rather than the
    // construct, so this statement needs no dependency on the configuration set.
    const configurationSetArn = Arn.format(
      {
        service: 'ses',
        resource: 'configuration-set',
        resourceName: this.configurationSetName,
        arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
      },
      Stack.of(this),
    );
    emailEventsTopic.addToResourcePolicy(
      new PolicyStatement({
        sid: 'AllowSesPublish',
        effect: Effect.ALLOW,
        principals: [new ServicePrincipal('ses.amazonaws.com')],
        actions: ['sns:Publish'],
        resources: [emailEventsTopic.topicArn],
        conditions: {
          StringEquals: { 'aws:SourceAccount': account },
          ArnEquals: { 'aws:SourceArn': configurationSetArn },
        },
      }),
    );
    for (const address of config.cost.alertEmails) {
      emailEventsTopic.addSubscription(new EmailSubscription(address, { json: false }));
    }

    // 0b. Ses_Configuration_Set ----------------------------------------------
    //
    // `simtj-<env>-auth-email` (14.21). TLS is required for every message. Two
    // event destinations: an SNS destination for `BOUNCE`/`COMPLAINT` to the
    // Email_Events_Topic, and a CloudWatch destination for
    // `SEND`/`DELIVERY`/`BOUNCE`/`COMPLAINT`/`REJECT` dimensioned on
    // `ses:configuration-set` from the SES `MESSAGE_TAG` auto-tag.
    const configurationSet = new ConfigurationSet(this, 'ConfigurationSet', {
      configurationSetName: this.configurationSetName,
      tlsPolicy: ConfigurationSetTlsPolicy.REQUIRE,
    });
    configurationSet.addEventDestination('SnsEvents', {
      destination: EventDestination.snsTopic(emailEventsTopic),
      events: [EmailSendingEvent.BOUNCE, EmailSendingEvent.COMPLAINT],
    });
    configurationSet.addEventDestination('CloudWatchEvents', {
      destination: EventDestination.cloudWatchDimensions([
        {
          name: SES_CONFIG_SET_DIMENSION,
          source: CloudWatchDimensionSource.MESSAGE_TAG,
          defaultValue: this.configurationSetName,
        },
      ]),
      events: [
        EmailSendingEvent.SEND,
        EmailSendingEvent.DELIVERY,
        EmailSendingEvent.BOUNCE,
        EmailSendingEvent.COMPLAINT,
        EmailSendingEvent.REJECT,
      ],
    });

    // 0c. Ses_Identity --------------------------------------------------------
    //
    // One of three shapes, chosen by `SesMode` (design Ses_Identity row):
    //   - DOMAIN_CREATE  : create `EmailIdentity` for the domain with Easy DKIM
    //                      (2048-bit, the L2 default), no MAIL FROM, RETAIN. The
    //                      DKIM `CNAME`s go into the Ses_Hosted_Zone only when a
    //                      `sesHostedZoneId` is known (14.25, 14.45, 14.47).
    //   - DOMAIN_EXISTING: create NO identity; the Kork_App or the sibling
    //                      Environment owns it. Compose the identity ARN from
    //                      account/region/domain (14.20, design).
    //   - EMAIL_FALLBACK : create `EmailIdentity` for the single verified email
    //                      address, no DKIM, no DNS record (14.18).
    //
    // `createdIdentity` is the construct when this stack creates one (both the
    // domain-create and fallback paths), used to attach the DKIM records, the
    // waiter and the sending-authorization policy to the right identity value.
    let sesIdentityValue: string;
    let createdIdentity: EmailIdentity | undefined;
    let dkimRecords: readonly DkimRecord[] = [];

    switch (ses.mode.kind) {
      case 'DOMAIN_CREATE': {
        sesIdentityValue = ses.mode.domain;
        const identity = new EmailIdentity(this, 'SesIdentity', {
          identity: Identity.domain(ses.mode.domain),
          // Easy DKIM is the L2 default (RSA 2048-bit). No custom MAIL FROM.
          configurationSet,
        });
        identity.applyRemovalPolicy(RemovalPolicy.RETAIN);
        createdIdentity = identity;
        dkimRecords = identity.dkimRecords;
        break;
      }
      case 'DOMAIN_EXISTING': {
        // No resource — reference the existing domain identity by name through
        // its composed ARN (external-references `ses-existing-identity`).
        sesIdentityValue = ses.mode.domain;
        break;
      }
      case 'EMAIL_FALLBACK': {
        sesIdentityValue = ses.mode.email;
        const identity = new EmailIdentity(this, 'SesIdentity', {
          identity: Identity.email(ses.mode.email),
          // No DKIM on an email-address identity (14.18); no DNS record.
          dkimSigning: false,
          configurationSet,
        });
        identity.applyRemovalPolicy(RemovalPolicy.RETAIN);
        createdIdentity = identity;
        break;
      }
    }
    this.dkimRecords = dkimRecords;

    // The Ses_Identity ARN: use the created identity's ARN where this stack
    // creates one, else compose it for the existing-domain path (design). Both
    // forms resolve to `arn:<partition>:ses:<region>:<account>:identity/<value>`.
    this.sesIdentityArn =
      createdIdentity?.emailIdentityArn ??
      Arn.format(
        {
          service: 'ses',
          resource: 'identity',
          resourceName: sesIdentityValue,
          arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
        },
        Stack.of(this),
      );

    // 0d. DKIM CNAMEs in the Ses_Hosted_Zone ----------------------------------
    //
    // Only the domain-create path with a known `sesHostedZoneId` writes the three
    // Easy DKIM `CNAME`s into the shared `forkork.com` zone (14.45, 14.47). The
    // exact set of records is decided by the pure `planDnsRecords` planner over
    // the config and the live DKIM records, so this stack creates precisely what
    // the planner returns and nothing else (never a TXT/MX/SPF/_dmarc record).
    if (
      ses.mode.kind === 'DOMAIN_CREATE' &&
      ses.mode.hostedZoneId !== 'UNSET' &&
      createdIdentity !== undefined
    ) {
      const zone = importHostedZone(this, 'SesHostedZone', {
        hostedZoneId: ses.mode.hostedZoneId,
        zoneName: ses.mode.domain,
      });
      const planned = planDnsRecords(config, dkimRecords);
      // The record name is a deploy-time token, so the construct id is positional.
      let dkimIndex = 0;
      for (const record of planned) {
        if (record.type !== 'CNAME' || record.purpose !== 'DKIM') continue;
        dkimIndex += 1;
        // `record.name` is a GetAtt token that already resolves to the FQDN
        // (`<token>._domainkey.<domain>`). CDK cannot suffix-check a token, so it
        // would append the zone again (`...forkork.com.forkork.com.`). The trailing
        // dot marks it fully qualified, so CDK leaves it unchanged.
        new CnameRecord(this, `DkimRecord${String(dkimIndex)}`, {
          zone,
          recordName: `${record.name}.`,
          domainName: record.value,
        });
      }

      // 0e. SesVerificationWaiter (domain-create + zone ID only) --------------
      //
      // Until SES sees the DKIM `CNAME`s, the identity stays PENDING. The waiter
      // polls `GetEmailIdentity` until verification and DKIM are `SUCCESS`
      // (IS-3, R-11); the user pool email configuration depends on it so Cognito
      // is never wired to an unverified identity. The dependency is added after
      // the user pool is built, below.
      sesVerificationWaiter = new SesVerificationWaiter(this, 'SesVerificationWaiter', {
        identity: ses.mode.domain,
        identityArn: this.sesIdentityArn,
        logRetention:
          config.observability.retentionDays === 90
            ? RetentionDays.THREE_MONTHS
            : RetentionDays.ONE_MONTH,
        logRemovalPolicy: retain ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      });
    }

    // 1. User pool ------------------------------------------------------------
    //
    // `simtj-<env>-users` on the Essentials plan. Self sign-up disabled (admin
    // creation only, D-03); email is the only sign-in alias and a required
    // standard attribute. The sign-in policy allows exactly EMAIL_OTP as a first
    // factor plus PASSWORD, which Cognito requires in every policy (A-30) and
    // which only the E2E_Client exercises. MFA is OFF because Cognito cannot
    // require MFA while email OTP is an allowed first factor (14.3, A-26).
    // Account recovery is email-only; the password policy is ≥ 12 with all four
    // character classes and applies only to the E2E_Test_Users (14.15, A-30).
    // `demo` retains the pool and enables deletion protection (14.43).
    //
    // TODO(12.2): replace `email: UserPoolEmail.withCognito()` below with
    // `UserPoolEmail.withSES({ fromEmail, configurationSet, sesVerifiedDomain })`
    // and `DEVELOPER` sending. The Cognito default email is a temporary seam so
    // this part synthesizes standalone; 12.2 owns the SES wiring (14.18–14.25).
    const userPoolName = checkPhysicalName('lowercase', `${config.lowerPrefix}users`, env);
    this.userPool = new UserPool(this, 'UserPool', {
      userPoolName,
      featurePlan: FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      standardAttributes: { email: { required: true, mutable: true } },
      signInPolicy: {
        allowedFirstAuthFactors: { password: true, emailOtp: true },
      },
      mfa: Mfa.OFF,
      passwordPolicy: {
        minLength: PASSWORD_MIN_LENGTH,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
      },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      // SES `DEVELOPER` sending (14.22): `withSES` sets `emailSendingAccount`
      // `DEVELOPER`, the `from` address to the Sender_Address, the configuration
      // set to `simtj-<env>-auth-email`, and composes the `sourceArn` as the
      // Ses_Identity ARN from the verified domain (domain modes) or the verified
      // email (fallback) and the stack region. `sesVerifiedDomain` is passed only
      // on the domain modes, where the from-address domain equals the identity
      // value; on the fallback path the `fromEmail` IS the identity, so
      // `sesVerifiedDomain` is omitted (the L2 rejects a mismatch otherwise).
      email: UserPoolEmail.withSES({
        fromEmail: ses.senderAddress,
        configurationSetName: this.configurationSetName,
        sesRegion: region,
        ...(ses.mode.kind === 'EMAIL_FALLBACK' ? {} : { sesVerifiedDomain: ses.mode.domain }),
      }),
      deletionProtection: config.removal.deletionProtection,
      removalPolicy: retain ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });

    // 1a. SES sending-authorization policy -----------------------------------
    //
    // Attach the `simtj-<env>-cognito-send` sending-authorization policy to the
    // Ses_Identity — whether this stack created it or references an existing one
    // (14.23) — so only the Cognito service may send, scoped to this account,
    // this user pool and the Sender_Address. The custom resource's provider role
    // gets only the three SESv2 policy actions on the identity ARN, never
    // `ses:Send*` (NO_SES_SEND, 14.33). When this stack created the identity, the
    // policy depends on it so the identity exists first.
    const identityPolicy = new SesIdentityPolicy(this, 'SesIdentityPolicy', {
      identity: sesIdentityValue,
      identityArn: this.sesIdentityArn,
      policyName: checkPhysicalName('lowercase', `${config.lowerPrefix}cognito-send`, env),
      userPoolArn: this.userPool.userPoolArn,
      senderAddress: ses.senderAddress,
    });
    if (createdIdentity !== undefined) {
      identityPolicy.node.addDependency(createdIdentity);
    }

    // Cognito must not be wired to an unverified identity: on the domain-create
    // path with a zone ID, the user pool depends on the verification waiter so
    // the email configuration is only live once verification and DKIM are
    // `SUCCESS` (IS-3, R-11).
    if (sesVerificationWaiter !== undefined) {
      this.userPool.node.addDependency(sesVerificationWaiter);
    }

    // 2. Managed-login Cognito domain ----------------------------------------
    //
    // When the P1 `authDomainName` is set, the identity plane is served from a
    // custom `UserPoolDomain` on that subdomain, fronted by the `us-east-1`
    // Web_Cert_Stack certificate (`props.authCertificate`, a cross-region typed
    // prop) and the SAME managed login version 2 the prefix domain uses (14.4,
    // 21.24). Otherwise it uses the hosted-UI prefix domain `authDomainPrefix`.
    // The prefix is validated by `loadConfig` and already carries the lowercase,
    // no-`cognito`/`aws`/`amazon` constraints.
    //
    // The custom-domain path is GATED on `authCertificate` being defined, which
    // the Web_Cert_Stack supplies only when `authDomainName` is set. The committed
    // default leaves `authDomainName` unset, so no custom `UserPoolDomain` and no
    // alias record are created and dev/demo synth stays byte-stable.
    if (config.web.authDomainName !== undefined && props.authCertificate !== undefined) {
      const authDomainName = config.web.authDomainName;
      this.domain = this.userPool.addDomain('Domain', {
        customDomain: {
          domainName: authDomainName,
          certificate: props.authCertificate,
        },
        managedLoginVersion: ManagedLoginVersion.NEWER_MANAGED_LOGIN,
      });
      // The custom domain's base URL is `https://<authDomainName>` (21.25). It is
      // assembled from the configured subdomain, not a Cognito-host literal, so
      // no managed-login URL literal lives in source (14.9).
      this.cognitoDomainUrl = `https://${authDomainName}`;

      // The single alias `A` record for the Auth_Domain_Name in the shared
      // Web_Hosted_Zone, targeting the Cognito custom domain. `planDnsRecords` is
      // the single authority for which records this app creates: the Web_Stack
      // pattern (18.2) filters its plan to the stack's own purpose, so here we
      // realize exactly its one `AUTH`-purpose `A` alias (no `AAAA` — Requirement
      // 24). The record is gated on a real zone id (not `UNSET`), matching the
      // Web_Stack and SES-DKIM gates, with NO `deleteExisting` (the shared
      // `forkork.com` zone holds the Kork_App's records too, so removing an
      // existing set is never safe). A credential-free synth with the committed
      // `UNSET` zone creates no `AWS::Route53::RecordSet`.
      if (config.web.hostedZoneId !== 'UNSET') {
        const zone = importHostedZone(this, 'WebHostedZone', {
          hostedZoneId: config.web.hostedZoneId,
          zoneName: config.web.hostedZoneName,
        });
        const aliasTarget = RecordTarget.fromAlias(new UserPoolDomainTarget(this.domain));
        const authRecords = planDnsRecords(config).filter(
          (record) => record.purpose === 'AUTH' && record.type === 'A',
        );
        for (const record of authRecords) {
          new ARecord(this, 'AuthAliasA', {
            zone,
            recordName: record.name,
            target: aliasTarget,
          });
        }
      }
    } else {
      this.domain = this.userPool.addDomain('Domain', {
        cognitoDomain: { domainPrefix: auth.domainPrefix },
        managedLoginVersion: ManagedLoginVersion.NEWER_MANAGED_LOGIN,
      });
      // `baseUrl()` returns `https://<prefix>.auth.<region>.amazoncognito.com`,
      // assembling the host inside aws-cdk-lib so no URL literal lives here (14.9).
      this.cognitoDomainUrl = this.domain.baseUrl();
    }

    // 3. Public_Client (SPA) --------------------------------------------------
    //
    // `simtj-<env>-web`: no secret, exactly the choice-based `ALLOW_USER_AUTH`
    // and `ALLOW_REFRESH_TOKEN_AUTH` flows (no password/SRP/admin/custom flow,
    // 14.7), OAuth authorization-code grant only with scopes openid/email/profile
    // and `COGNITO` as the only IdP (14.8). Callback and logout URLs come from
    // `deriveAuthUrls` over the configured origins and paths (14.9) — no URL
    // literal in source. Access/ID tokens live 60 minutes; the refresh token
    // lives `refreshTokenValidityHours`; token revocation and prevent-user-
    // existence errors are on (14.11).
    const { callbackUrls, logoutUrls } = deriveAuthUrls(
      config.web.origins,
      auth.callbackPath,
      auth.logoutPath,
    );
    this.publicClient = this.userPool.addClient('PublicClient', {
      userPoolClientName: checkPhysicalName('lowercase', `${config.lowerPrefix}web`, env),
      generateSecret: false,
      authFlows: { user: true },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [OAuthScope.OPENID, OAuthScope.EMAIL, OAuthScope.PROFILE],
        callbackUrls,
        logoutUrls,
      },
      supportedIdentityProviders: [UserPoolClientIdentityProvider.COGNITO],
      accessTokenValidity: Duration.minutes(TOKEN_VALIDITY_MINUTES),
      idTokenValidity: Duration.minutes(TOKEN_VALIDITY_MINUTES),
      refreshTokenValidity: Duration.hours(auth.refreshTokenValidityHours),
      enableTokenRevocation: true,
      preventUserExistenceErrors: true,
    });

    // 4. Managed-login branding ----------------------------------------------
    //
    // One branding resource for the Public_Client with Cognito-provided values
    // and no per-language settings — managed-login localization is driven by the
    // `lang` authorization-request parameter that `web-shell-auth` sends, not by
    // per-language branding (14.5, 14.6, A-27).
    new CfnManagedLoginBranding(this, 'PublicClientBranding', {
      userPoolId: this.userPool.userPoolId,
      clientId: this.publicClient.userPoolClientId,
      useCognitoProvidedValues: true,
    });

    // 5. E2E_Client (dev only) ------------------------------------------------
    //
    // `simtj-dev-e2e`: no secret, no OAuth, exactly `ALLOW_USER_PASSWORD_AUTH`
    // and `ALLOW_REFRESH_TOKEN_AUTH`, so the E2E_Test_Users can sign in with a
    // password in the dev environment only. It is the ONLY client that enables
    // password auth; `demo` creates no such client (14.13, 14.14). Same validity
    // settings as the Public_Client (14.11).
    this.e2eClient = auth.e2eClient
      ? this.userPool.addClient('E2eClient', {
          userPoolClientName: checkPhysicalName('lowercase', `${config.lowerPrefix}e2e`, env),
          generateSecret: false,
          authFlows: { userPassword: true },
          // No OAuth flow at all (14.14): omitting `oAuth` would otherwise let
          // CDK apply its default code+implicit grant, which the E2E_Client
          // must not have. `disableOAuth` removes every OAuth flow and scope.
          disableOAuth: true,
          accessTokenValidity: Duration.minutes(TOKEN_VALIDITY_MINUTES),
          idTokenValidity: Duration.minutes(TOKEN_VALIDITY_MINUTES),
          refreshTokenValidity: Duration.hours(auth.refreshTokenValidityHours),
          enableTokenRevocation: true,
          preventUserExistenceErrors: true,
        })
      : undefined;

    // `acceptedClientIds`: the Public_Client everywhere, the E2E_Client in `dev`
    // only (14.42). The Api_Stack JWT audience and the Realtime_Stack authorizer
    // client list both read this typed reference.
    this.acceptedClientIds =
      this.e2eClient !== undefined
        ? [this.publicClient.userPoolClientId, this.e2eClient.userPoolClientId]
        : [this.publicClient.userPoolClientId];

    // 6. Role_Groups ----------------------------------------------------------
    //
    // The four native Cognito groups, names and ranking from `@simtj/contracts`
    // `ROLES` / `ROLE_RANK` (the single source of truth; D-06). Precedence is
    // `4 − ROLE_RANK`, which yields `simtj-admin` 0 (rank 4), `simtj-scenario-
    // admin` 1 (rank 3), `simtj-scenario-runner` 2 (rank 2), `simtj-player` 3
    // (rank 1) — exactly the design table (14.16). No other group is created,
    // and no `AWS::Cognito::UserPoolUser` is created here (14.17).
    for (const role of ROLES as readonly Role[]) {
      new CfnUserPoolGroup(this, `Group-${role}`, {
        userPoolId: this.userPool.userPoolId,
        groupName: role,
        precedence: 4 - ROLE_RANK[role],
        description: `SimTJ City role group ${role} (${env}).`,
      });
    }

    // 7. E2E_Users_Secret (dev only) -----------------------------------------
    //
    // `/simtj/dev/auth/e2e-users` holds the E2E_Test_Users' credentials, created
    // only in `dev` (14.36). The resource is created here with a generated
    // placeholder and an empty template, so no value comes from the repo,
    // context or the synth environment (14.36, 14.37). The real value is written
    // out-of-band by the Auth_Secrets_Script (task 25.7) through
    // `put-secret-value`. This stack grants NO role read access to it — the
    // NO_E2E_SECRET_READ lint rule enforces that no permission entry targets it
    // (14.42).
    this.e2eUsersSecret = auth.e2eClient
      ? new Secret(this, 'E2eUsersSecret', {
          secretName: E2E_USERS_SECRET_NAME,
          description:
            'E2E test-user credentials for the dev user pool; populated out-of-band by set-auth-secrets.sh (14.36).',
          // SSE with the AWS-managed Secrets Manager key (default). A generated
          // placeholder with an empty template — no repo value ever enters here.
          generateSecretString: {
            secretStringTemplate: JSON.stringify({}),
            generateStringKey: 'placeholder',
          },
          // `dev` is ephemeral: let a stack teardown remove the placeholder
          // secret rather than stranding it for the 7–30 day recovery window.
          removalPolicy: RemovalPolicy.DESTROY,
        })
      : undefined;

    // 8. Pre_Token_Trigger ----------------------------------------------------
    //
    // The pre-token-generation Lambda that resolves one Role_Value from the
    // event's Role_Group membership and adds it to the token (Requirement 20;
    // the handler is owned by `geo-agent` in `services/api`). This stack owns
    // only the function resource, its Component_Role and the wiring (IR-001):
    //
    //   - a `ComponentFunction` with componentId `pre-token`, `nodejs24.x`,
    //     `arm64`, a 5 s timeout (14 criterion 7, 20.7) and no route (so the
    //     ≤ 29 s guard is irrelevant). Its code comes from the `services/api`
    //     build output (`PRE_TOKEN_CODE_DIR`, 19.4); no handler source lives in
    //     `infrastructure/cdk`, and an absent dir falls back to the inline
    //     placeholder so synth stays credential-free (A-12).
    //   - an EMPTY environment: the handler resolves the role from the event
    //     alone and calls no AWS API (20.6), so it needs no names or ARNs, and
    //     certainly no secret value (14 criterion 9, PRETOKEN_LOGS_ONLY).
    //   - the Component_Role: the `pre-token` entry in `PERMISSIONS` carries no
    //     data action (IR-001), and `ComponentFunction` adds only the own-log
    //     statement — exactly CloudWatch Logs on its own group, nothing else
    //     (14 criterion 8, 20.8, PRETOKEN_LOGS_ONLY). Nothing here widens it.
    //
    // The `ArnContext` is built from this stack's resolved identifiers; the
    // `pre-token` role has no resource references, so only `userPoolId` (and the
    // construct-overridden `ownLogGroupArn`) are ever consulted. The remaining
    // name builders follow the `naming.ts` conventions for completeness.
    const arnContext: ArnContext = {
      partition: Stack.of(this).partition,
      region,
      account,
      env,
      names: buildArnResourceNames(config, this.userPool.userPoolId),
    };
    this.preTokenTrigger = new ComponentFunction(this, 'PreTokenTrigger', {
      config,
      arnContext,
      componentId: 'pre-token',
      codeDir: PRE_TOKEN_CODE_DIR,
      handler: PRE_TOKEN_HANDLER,
      runtime: 'nodejs24.x',
      timeoutSeconds: PRE_TOKEN_TIMEOUT_SECONDS,
      // No route integration, and crucially no environment at all: the handler
      // needs no names, ARNs or secrets (14 criterion 9, 20.6).
      environment: {},
    });
    this.functions = [this.preTokenTrigger];

    // Attach it as the pre-token-generation trigger with the V2 event version,
    // which carries the `groupConfiguration` the handler reads and supports the
    // `groupsToOverride` claim override (14 criteria 3, 4; IS-7). `addTrigger`
    // also adds the `cognito-idp.amazonaws.com` invoke permission, so Cognito
    // may invoke the function (design `preTokenTrigger` row).
    this.userPool.addTrigger(
      UserPoolOperation.PRE_TOKEN_GENERATION_CONFIG,
      this.preTokenTrigger.fn,
      LambdaVersion.V2_0,
    );

    // 9. Outputs --------------------------------------------------------------
    //
    // The CfnOutputs the design enumerates (14.26, 14.44), with stable logical
    // ids and account/region-scoped export names so dependent stacks and the
    // deploy scripts can read them. No secret value is ever output: the user
    // pool ID, the Cognito domain URL, the Public_Client ID, the E2E_Client ID
    // (dev only), the Ses_Identity ARN, the Sender_Address, the configuration
    // set name, and — on the domain-create path only — the DKIM record
    // names/values. The E2E_Users_Secret value is never output (14.42).
    const out = (id: string, value: string, description: string): void => {
      new CfnOutput(this, id, {
        value,
        description,
        exportName: `${config.envPrefix}Auth-${id}`,
      });
    };
    out('UserPoolId', this.userPool.userPoolId, 'The Cognito user pool ID.');
    out('CognitoDomainUrl', this.cognitoDomainUrl, 'The managed-login base URL.');
    out('PublicClientId', this.publicClient.userPoolClientId, 'The Public_Client app client ID.');
    if (this.e2eClient !== undefined) {
      out('E2eClientId', this.e2eClient.userPoolClientId, 'The dev E2E_Client app client ID.');
    }
    out('SesIdentityArn', this.sesIdentityArn, 'The Ses_Identity ARN Cognito sends from.');
    out('SenderAddress', this.senderAddress, 'The Sender_Address Cognito sends from.');
    out(
      'ConfigurationSetName',
      this.configurationSetName,
      'The Ses_Configuration_Set name for auth email.',
    );
    // DKIM record names/values only on the domain-create path (14.44); empty
    // elsewhere, where emitting them would be meaningless.
    this.dkimRecords.forEach((record, index) => {
      const n = index + 1;
      out(`DkimRecordName${String(n)}`, record.name, `Easy DKIM CNAME ${String(n)} name.`);
      out(`DkimRecordValue${String(n)}`, record.value, `Easy DKIM CNAME ${String(n)} value.`);
    });
  }
}

/**
 * Build the `ArnResourceNames` the Pre_Token_Trigger's `ComponentFunction`
 * needs. The `pre-token` role has no resource references, so only `userPoolId`
 * (and the construct-overridden `ownLogGroupArn`) are consulted at synth; the
 * other builders follow the `naming.ts` conventions so the context is complete
 * and type-safe rather than silently partial.
 */
function buildArnResourceNames(
  config: AuthStackProps['config'],
  userPoolId: string,
): ArnResourceNames {
  return {
    artifactBucket: `${config.lowerPrefix}artifacts`,
    projectsTable: `${config.envPrefix}Projects`,
    simulationsTable: `${config.envPrefix}Simulations`,
    userPoolId,
    functionName: (id) => `${config.envPrefix}${id}`,
    roleName: (id) => `${config.envPrefix}${id}-role`,
    stateMachineName: (name) => `${config.envPrefix}${name}`,
    agentRuntimeId: (agent) => `simtj_${config.env}_${agent}`,
    ecrRepoName: (repo) => `${config.lowerPrefix}${repo}`,
    taskDefinitionFamily: (job) => `${config.envPrefix}${job}`,
    simClusterName: `${config.envPrefix}Sim`,
    // `ComponentFunction` overrides this with the ARN of the log group it
    // creates, so this value is never consulted for the `pre-token` role (which
    // has no own-log resource reference in `PERMISSIONS` either). A fixed,
    // syntactically valid placeholder keeps the context complete.
    ownLogGroupArn: `arn:aws:logs:${config.region}:*:log-group:/aws/lambda/placeholder`,
    bedrockModelArns: config.bedrock.modelArns,
    helperBedrockModelArns: ['UNUSED_HELPER_MODEL'],
    helperMemoryArn: 'UNUSED_HELPER_MEMORY',
  };
}
