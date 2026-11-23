// Full `Template.fromStack` assertion suite for the Auth_Stack (task 12.4).
//
// This is the complete coverage of Requirement 14 for the resources the
// Auth_Stack owns across parts 12.1–12.3: the user pool, the managed-login
// domain and branding, the Public_Client and (dev-only) E2E_Client, the four
// Role_Groups, the E2E_Users_Secret, the SES plane and the Pre_Token_Trigger,
// plus the stack outputs. It consolidates the former per-part smoke blocks into
// one suite rather than duplicating them.
//
// Both configs are built via `loadConfig(reader, {})` from the committed
// `cdk.json`, which pins `sesExistingIdentity: true` for both environments, so
// every SES assertion here exercises the DOMAIN_EXISTING path: no
// `AWS::SES::EmailIdentity`, no Route53 record, the identity referenced by a
// composed ARN. The config also gives `dev` a `localhost` web origin and `demo`
// none, which the callback/logout URL assertions rely on.
//
// `Match.arrayEquals` is used wherever array order and membership must both be
// exact (sign-in factors, client auth flows, OAuth scopes); `Match.arrayWith`
// only where the criterion constrains membership, not the whole array.

import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { deriveAuthUrls } from '../auth-urls.js';
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { AuthStack } from './auth-stack.js';

const USER_POOL = 'AWS::Cognito::UserPool';
const USER_POOL_CLIENT = 'AWS::Cognito::UserPoolClient';
const USER_POOL_GROUP = 'AWS::Cognito::UserPoolGroup';
const USER_POOL_DOMAIN = 'AWS::Cognito::UserPoolDomain';
const MANAGED_LOGIN_BRANDING = 'AWS::Cognito::ManagedLoginBranding';
const USER_POOL_USER = 'AWS::Cognito::UserPoolUser';
const SECRET = 'AWS::SecretsManager::Secret';
const SES_CONFIG_SET = 'AWS::SES::ConfigurationSet';
const SES_CONFIG_SET_EVENT_DEST = 'AWS::SES::ConfigurationSetEventDestination';
const SES_EMAIL_IDENTITY = 'AWS::SES::EmailIdentity';
const SNS_TOPIC = 'AWS::SNS::Topic';
const SNS_TOPIC_POLICY = 'AWS::SNS::TopicPolicy';
const SNS_SUBSCRIPTION = 'AWS::SNS::Subscription';
const LAMBDA_FUNCTION = 'AWS::Lambda::Function';
const LAMBDA_PERMISSION = 'AWS::Lambda::Permission';
const IAM_POLICY = 'AWS::IAM::Policy';
const SES_IDENTITY_POLICY_CR = 'Custom::SimtjSesIdentityPolicy';

const COMMITTED_RAW = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;
// The committed `dev` now creates its own SES domain identity
// (`sesExistingIdentity: false`) while `demo` still references an existing one.
// This suite covers the existing-identity (DOMAIN_EXISTING) plane for both
// Environments, so it pins `dev` back to `true` here; the domain-create path is
// covered by the dedicated DOMAIN_CREATE suites and `lib/config.test.ts`.
const COMMITTED: Record<string, unknown> = {
  ...COMMITTED_RAW,
  dev: { ...(COMMITTED_RAW['dev'] as Record<string, unknown>), sesExistingIdentity: true },
};

type Env = 'dev' | 'demo';

function reader(top: Record<string, unknown>): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      if (key === 'environments') return COMMITTED;
      return top[key];
    },
  };
}

function configFor(env: Env): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2' }), {});
}

function stackNameFor(env: Env): `SimTJ-${string}` {
  return `SimTJ-${env === 'dev' ? 'Dev' : 'Demo'}-Auth`;
}

function authStack(env: Env): AuthStack {
  return new AuthStack(new App(), stackNameFor(env), { config: configFor(env) });
}

function templateFor(env: Env): Template {
  return Template.fromStack(authStack(env));
}

/** The `SimTJ-<Env>` prefix the stack uses in mixed-case physical names. */
function envPrefix(env: Env): 'Dev' | 'Demo' {
  return env === 'dev' ? 'Dev' : 'Demo';
}

/** The pre-token function's physical name, `SimTJ-<Env>-pre-token`. */
function preTokenFnName(env: Env): string {
  return `SimTJ-${envPrefix(env)}-pre-token`;
}

// Cache one template per environment: synth is deterministic, so this keeps the
// suite fast without weakening any assertion.
const templates: Record<Env, Template> = {
  dev: templateFor('dev'),
  demo: templateFor('demo'),
};

describe('Feature: infrastructure-security — Auth_Stack user pool (R14)', () => {
  describe.each(['dev', 'demo'] as const)('environment %s', (env) => {
    const template = templates[env];

    it('creates exactly one Essentials-plan pool with self sign-up off (14.1)', () => {
      template.resourceCountIs(USER_POOL, 1);
      template.hasResourceProperties(USER_POOL, {
        UserPoolName: `simtj-${env}-users`,
        UserPoolTier: 'ESSENTIALS',
        AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
      });
    });

    it('uses email as the only sign-in alias and a required attribute (14.1)', () => {
      template.hasResourceProperties(USER_POOL, {
        UsernameAttributes: Match.arrayEquals(['email']),
        AutoVerifiedAttributes: Match.arrayWith(['email']),
        Schema: Match.arrayWith([Match.objectLike({ Name: 'email', Required: true })]),
      });
    });

    it('allows exactly [PASSWORD, EMAIL_OTP] as first auth factors (14.2)', () => {
      template.hasResourceProperties(USER_POOL, {
        Policies: {
          SignInPolicy: {
            AllowedFirstAuthFactors: Match.arrayEquals(['PASSWORD', 'EMAIL_OTP']),
          },
        },
      });
    });

    it('sets MFA configuration to OFF (14.3)', () => {
      template.hasResourceProperties(USER_POOL, { MfaConfiguration: 'OFF' });
    });

    it('sets a >=12-char password policy with all four classes (14.15)', () => {
      template.hasResourceProperties(USER_POOL, {
        Policies: {
          PasswordPolicy: {
            MinimumLength: 12,
            RequireLowercase: true,
            RequireUppercase: true,
            RequireNumbers: true,
            RequireSymbols: true,
          },
        },
      });
    });

    it('sets account recovery to verified email only (design, D-03)', () => {
      template.hasResourceProperties(USER_POOL, {
        AccountRecoverySetting: {
          RecoveryMechanisms: Match.arrayEquals([{ Name: 'verified_email', Priority: 1 }]),
        },
      });
    });
  });

  it('retains the pool and enables deletion protection only in demo (14.43)', () => {
    templates.demo.hasResource(USER_POOL, {
      DeletionPolicy: 'Retain',
      Properties: Match.objectLike({ DeletionProtection: 'ACTIVE' }),
    });
    templates.dev.hasResource(USER_POOL, {
      DeletionPolicy: 'Delete',
      Properties: Match.objectLike({ DeletionProtection: 'INACTIVE' }),
    });
  });
});

describe('Feature: infrastructure-security — Auth_Stack managed login (R14)', () => {
  describe.each(['dev', 'demo'] as const)('environment %s', (env) => {
    const template = templates[env];

    it('creates one managed-login v2 domain with prefix simtj-<env>-auth (14.4)', () => {
      template.resourceCountIs(USER_POOL_DOMAIN, 1);
      template.hasResourceProperties(USER_POOL_DOMAIN, {
        Domain: `simtj-${env}-auth`,
        ManagedLoginVersion: 2,
      });
    });

    it('creates exactly one branding using Cognito-provided values (14.5, 14.6)', () => {
      template.resourceCountIs(MANAGED_LOGIN_BRANDING, 1);
      template.hasResourceProperties(MANAGED_LOGIN_BRANDING, {
        UseCognitoProvidedValues: true,
      });
    });
  });
});

describe('Feature: infrastructure-security — Auth_Stack public client (R14)', () => {
  describe.each(['dev', 'demo'] as const)('environment %s', (env) => {
    const template = templates[env];

    it('creates the SPA client with no secret and exact auth flows (14.7)', () => {
      template.hasResourceProperties(USER_POOL_CLIENT, {
        ClientName: `simtj-${env}-web`,
        GenerateSecret: false,
        ExplicitAuthFlows: Match.arrayEquals(['ALLOW_USER_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH']),
      });
    });

    it('configures OAuth code grant only, openid/email/profile, COGNITO (14.8)', () => {
      template.hasResourceProperties(USER_POOL_CLIENT, {
        ClientName: `simtj-${env}-web`,
        AllowedOAuthFlows: Match.arrayEquals(['code']),
        AllowedOAuthFlowsUserPoolClient: true,
        AllowedOAuthScopes: Match.arrayEquals(['openid', 'email', 'profile']),
        SupportedIdentityProviders: Match.arrayEquals(['COGNITO']),
      });
    });

    it('sets 60-min access/ID validity, refresh from config, revocation (14.11)', () => {
      const cfg = configFor(env);
      template.hasResourceProperties(USER_POOL_CLIENT, {
        ClientName: `simtj-${env}-web`,
        AccessTokenValidity: 60,
        IdTokenValidity: 60,
        RefreshTokenValidity: cfg.auth.refreshTokenValidityHours * 60,
        TokenValidityUnits: Match.objectLike({
          AccessToken: 'minutes',
          IdToken: 'minutes',
        }),
        EnableTokenRevocation: true,
        PreventUserExistenceErrors: 'ENABLED',
      });
    });

    it('derives callback/logout URLs from deriveAuthUrls over the origins (14.9)', () => {
      const cfg = configFor(env);
      const { callbackUrls, logoutUrls } = deriveAuthUrls(
        cfg.web.origins,
        cfg.auth.callbackPath,
        cfg.auth.logoutPath,
      );
      template.hasResourceProperties(USER_POOL_CLIENT, {
        ClientName: `simtj-${env}-web`,
        CallbackURLs: Match.arrayEquals(callbackUrls),
        LogoutURLs: Match.arrayEquals(logoutUrls),
      });
      // dev carries the localhost origin; demo must not.
      const hasLocalhost = (urls: string[]): boolean => urls.some((u) => u.includes('localhost'));
      if (env === 'dev') {
        expect(hasLocalhost(callbackUrls)).toBe(true);
        expect(hasLocalhost(logoutUrls)).toBe(true);
      } else {
        expect(hasLocalhost(callbackUrls)).toBe(false);
        expect(hasLocalhost(logoutUrls)).toBe(false);
      }
    });
  });
});

describe('Feature: infrastructure-security — Auth_Stack E2E client + secret (R14)', () => {
  it('creates the E2E_Client with password+refresh flows, no OAuth, dev only (14.13)', () => {
    const dev = templates.dev;
    // The public client plus the E2E client — exactly two in dev.
    dev.resourceCountIs(USER_POOL_CLIENT, 2);
    dev.hasResourceProperties(USER_POOL_CLIENT, {
      ClientName: 'simtj-dev-e2e',
      GenerateSecret: false,
      ExplicitAuthFlows: Match.arrayEquals([
        'ALLOW_USER_PASSWORD_AUTH',
        'ALLOW_REFRESH_TOKEN_AUTH',
      ]),
      AllowedOAuthFlowsUserPoolClient: false,
    });
  });

  it('gives the E2E_Client the same 60-min / refresh validity settings (14.11)', () => {
    const cfg = configFor('dev');
    templates.dev.hasResourceProperties(USER_POOL_CLIENT, {
      ClientName: 'simtj-dev-e2e',
      AccessTokenValidity: 60,
      IdTokenValidity: 60,
      RefreshTokenValidity: cfg.auth.refreshTokenValidityHours * 60,
      EnableTokenRevocation: true,
      PreventUserExistenceErrors: 'ENABLED',
    });
  });

  it('creates no E2E_Client and no password-auth client in demo (14.14)', () => {
    const demo = templates.demo;
    demo.resourceCountIs(USER_POOL_CLIENT, 1);
    const clients = demo.findResources(USER_POOL_CLIENT);
    for (const resource of Object.values(clients)) {
      const flows =
        (resource.Properties as { ExplicitAuthFlows?: string[] }).ExplicitAuthFlows ?? [];
      expect(flows).not.toContain('ALLOW_USER_PASSWORD_AUTH');
      expect(flows).not.toContain('ALLOW_USER_SRP_AUTH');
      expect(flows).not.toContain('ALLOW_ADMIN_USER_PASSWORD_AUTH');
      expect(flows).not.toContain('ALLOW_CUSTOM_AUTH');
      expect((resource.Properties as { ClientName?: string }).ClientName).not.toBe(
        'simtj-demo-e2e',
      );
    }
  });

  it('is the only client enabling ALLOW_USER_PASSWORD_AUTH, in dev only (14.13)', () => {
    const clients = templates.dev.findResources(USER_POOL_CLIENT);
    const passwordClients = Object.values(clients).filter((r) =>
      ((r.Properties as { ExplicitAuthFlows?: string[] }).ExplicitAuthFlows ?? []).includes(
        'ALLOW_USER_PASSWORD_AUTH',
      ),
    );
    expect(passwordClients).toHaveLength(1);
    expect((passwordClients[0]?.Properties as { ClientName?: string }).ClientName).toBe(
      'simtj-dev-e2e',
    );
  });

  it('creates the E2E_Users_Secret with an empty template, dev only (14.36)', () => {
    const dev = templates.dev;
    dev.resourceCountIs(SECRET, 1);
    dev.hasResourceProperties(SECRET, {
      Name: '/simtj/dev/auth/e2e-users',
      GenerateSecretString: Match.objectLike({
        // The template is the empty object; no value from repo/context/env.
        SecretStringTemplate: '{}',
        GenerateStringKey: 'placeholder',
      }),
    });
  });

  it('creates no auth secret at all in demo (14.36)', () => {
    templates.demo.resourceCountIs(SECRET, 0);
  });

  it('grants no role read on the E2E_Users_Secret (14.42)', () => {
    // No resource policy grants a principal access, and no IAM policy statement
    // targets the secret ARN with a get-secret-value action.
    templates.dev.resourceCountIs('AWS::SecretsManager::ResourcePolicy', 0);
    const policies = JSON.stringify(templates.dev.findResources(IAM_POLICY));
    expect(policies).not.toContain('secretsmanager:GetSecretValue');
    expect(policies).not.toContain('e2e-users');
  });

  it('exposes acceptedClientIds: public + E2E in dev, public only in demo (14.42)', () => {
    expect(authStack('dev').acceptedClientIds).toHaveLength(2);
    expect(authStack('demo').acceptedClientIds).toHaveLength(1);
  });
});

describe('Feature: infrastructure-security — Auth_Stack Role_Groups (R14)', () => {
  describe.each(['dev', 'demo'] as const)('environment %s', (env) => {
    const template = templates[env];

    it('creates exactly the four Role_Groups with precedence 0..3 (14.16)', () => {
      template.resourceCountIs(USER_POOL_GROUP, 4);
      for (const [groupName, precedence] of [
        ['simtj-admin', 0],
        ['simtj-scenario-admin', 1],
        ['simtj-scenario-runner', 2],
        ['simtj-player', 3],
      ] as const) {
        template.hasResourceProperties(USER_POOL_GROUP, {
          GroupName: groupName,
          Precedence: precedence,
        });
      }
    });

    it('creates no AWS::Cognito::UserPoolUser (14.17)', () => {
      template.resourceCountIs(USER_POOL_USER, 0);
    });
  });
});

describe('Feature: infrastructure-security — Auth_Stack SES plane, DOMAIN_EXISTING (R14)', () => {
  describe.each(['dev', 'demo'] as const)('environment %s', (env) => {
    const template = templates[env];

    it('creates the configuration set simtj-<env>-auth-email, TLS REQUIRE (14.21)', () => {
      template.resourceCountIs(SES_CONFIG_SET, 1);
      template.hasResourceProperties(SES_CONFIG_SET, {
        Name: `simtj-${env}-auth-email`,
        DeliveryOptions: { TlsPolicy: 'REQUIRE' },
      });
    });

    it('wires an SNS bounce/complaint destination and a CloudWatch set (14.21)', () => {
      template.resourceCountIs(SES_CONFIG_SET_EVENT_DEST, 2);
      // The SNS destination carries exactly bounce + complaint.
      template.hasResourceProperties(SES_CONFIG_SET_EVENT_DEST, {
        EventDestination: Match.objectLike({
          MatchingEventTypes: Match.arrayEquals(['bounce', 'complaint']),
          SnsDestination: Match.anyValue(),
        }),
      });
      // The CloudWatch destination carries the broader five-event set.
      template.hasResourceProperties(SES_CONFIG_SET_EVENT_DEST, {
        EventDestination: Match.objectLike({
          MatchingEventTypes: Match.arrayEquals([
            'send',
            'delivery',
            'bounce',
            'complaint',
            'reject',
          ]),
          CloudWatchDestination: Match.anyValue(),
        }),
      });
    });

    it('creates the Email_Events_Topic SimTJ-<Env>-EmailEvents (14.21)', () => {
      template.resourceCountIs(SNS_TOPIC, 1);
      template.hasResourceProperties(SNS_TOPIC, {
        TopicName: `SimTJ-${envPrefix(env)}-EmailEvents`,
      });
    });

    it('scopes the topic publish policy to SES with enforceSSL (14.21)', () => {
      // SES is allowed to publish, scoped to this account + config-set ARN.
      template.hasResourceProperties(SNS_TOPIC_POLICY, {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Sid: 'AllowSesPublish',
              Effect: 'Allow',
              Principal: { Service: 'ses.amazonaws.com' },
              Action: 'sns:Publish',
              Condition: Match.objectLike({
                StringEquals: Match.objectLike({ 'aws:SourceAccount': Match.anyValue() }),
                ArnEquals: Match.objectLike({ 'aws:SourceArn': Match.anyValue() }),
              }),
            }),
          ]),
        }),
      });
      // enforceSSL adds a deny-on-insecure-transport statement.
      template.hasResourceProperties(SNS_TOPIC_POLICY, {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Effect: 'Deny',
              Principal: '*',
              Action: 'sns:Publish',
              Condition: { Bool: { 'aws:SecureTransport': 'false' } },
            }),
          ]),
        }),
      });
    });

    it('subscribes each alertEmails address to the topic (14.21)', () => {
      const cfg = configFor(env);
      template.resourceCountIs(SNS_SUBSCRIPTION, cfg.cost.alertEmails.length);
      for (const address of cfg.cost.alertEmails) {
        template.hasResourceProperties(SNS_SUBSCRIPTION, {
          Protocol: 'email',
          Endpoint: address,
        });
      }
    });

    it('creates no SES identity and no Route53 record on the existing path (14.49)', () => {
      template.resourceCountIs(SES_EMAIL_IDENTITY, 0);
      template.resourceCountIs('AWS::Route53::RecordSet', 0);
    });

    it('sets the pool email config to DEVELOPER / sender / config set (14.22)', () => {
      template.hasResourceProperties(USER_POOL, {
        EmailConfiguration: Match.objectLike({
          EmailSendingAccount: 'DEVELOPER',
          From: 'noreply@forkork.com',
          ConfigurationSet: `simtj-${env}-auth-email`,
          SourceArn: Match.anyValue(),
        }),
      });
    });

    it('attaches exactly one sending-authorization custom resource (14.23)', () => {
      template.resourceCountIs(SES_IDENTITY_POLICY_CR, 1);
    });

    it('grants the identity-policy provider role no ses:Send* action (14.24, 14.33)', () => {
      // The custom resource's provider role gets only the three SESv2 identity-
      // policy actions on the identity ARN; it must never get a send action.
      const policies = JSON.stringify(template.findResources(IAM_POLICY));
      expect(policies).not.toContain('ses:SendEmail');
      expect(policies).not.toContain('ses:SendRawEmail');
      expect(policies).not.toContain('ses:SendTemplatedEmail');
      expect(policies).not.toMatch(/"ses:Send/);
    });
  });
});

describe('Feature: infrastructure-security — Auth_Stack SES references (12.3 consumers)', () => {
  it('exposes the SES typed references for the existing-identity path', () => {
    const stack = authStack('dev');
    expect(stack.senderAddress).toBe('noreply@forkork.com');
    expect(stack.configurationSetName).toBe('simtj-dev-auth-email');
    expect(stack.sesIdentityArn).toContain(':identity/forkork.com');
    expect(stack.emailEventsTopic).toBeDefined();
    // No DKIM records on the existing-identity path.
    expect(stack.dkimRecords).toHaveLength(0);
  });
});

describe('Feature: infrastructure-security — Auth_Stack Pre_Token_Trigger (R14 1/7/8/9)', () => {
  describe.each(['dev', 'demo'] as const)('environment %s', (env) => {
    const template = templates[env];

    it('creates the pre-token function: nodejs24.x, arm64, 5 s timeout (14.1, 14.7)', () => {
      template.hasResourceProperties(LAMBDA_FUNCTION, {
        FunctionName: preTokenFnName(env),
        Runtime: 'nodejs24.x',
        Architectures: Match.arrayEquals(['arm64']),
        Timeout: 5,
      });
    });

    it('wires it to the pool as the V2 pre-token-generation trigger (14.3)', () => {
      template.hasResourceProperties(USER_POOL, {
        LambdaConfig: Match.objectLike({
          PreTokenGenerationConfig: Match.objectLike({
            LambdaVersion: 'V2_0',
            LambdaArn: Match.anyValue(),
          }),
        }),
      });
    });

    it('grants Cognito lambda:InvokeFunction on the function', () => {
      template.hasResourceProperties(LAMBDA_PERMISSION, {
        Action: 'lambda:InvokeFunction',
        Principal: 'cognito-idp.amazonaws.com',
      });
    });

    it('gives the pre-token role own-logs only — no cognito/data/sts (14.8)', () => {
      const policies = JSON.stringify(template.findResources(IAM_POLICY));
      expect(policies).toContain('logs:CreateLogStream');
      expect(policies).toContain('logs:PutLogEvents');
      expect(policies).not.toContain('cognito-idp:');
      expect(policies).not.toContain('cognito-identity:');
      expect(policies).not.toContain('identitystore:');
      expect(policies).not.toContain('dynamodb:');
      expect(policies).not.toContain('sts:');
    });

    it('passes an empty environment to the pre-token function (14.9)', () => {
      const fns = template.findResources(LAMBDA_FUNCTION, {
        Properties: { FunctionName: preTokenFnName(env) },
      });
      const entries = Object.values(fns);
      expect(entries).toHaveLength(1);
      for (const fn of entries) {
        const environment = (fn.Properties as { Environment?: unknown }).Environment;
        if (environment !== undefined) {
          expect((environment as { Variables?: Record<string, string> }).Variables ?? {}).toEqual(
            {},
          );
        }
      }
    });
  });

  it('exposes preTokenTrigger and functions as typed references', () => {
    const stack = authStack('dev');
    expect(stack.preTokenTrigger).toBeDefined();
    expect(stack.preTokenTrigger.fn).toBeDefined();
    expect(stack.functions).toHaveLength(1);
    expect(stack.functions[0]).toBe(stack.preTokenTrigger);
  });
});

describe('Feature: infrastructure-security — Auth_Stack outputs (14.26, 14.44)', () => {
  describe.each(['dev', 'demo'] as const)('environment %s', (env) => {
    const template = templates[env];

    it('emits the stable outputs with account/region-scoped export names (14.26)', () => {
      const prefix = envPrefix(env);
      for (const id of [
        'UserPoolId',
        'CognitoDomainUrl',
        'PublicClientId',
        'SesIdentityArn',
        'SenderAddress',
        'ConfigurationSetName',
      ]) {
        template.hasOutput(id, {
          Export: { Name: `SimTJ-${prefix}-Auth-${id}` },
        });
      }
    });

    it('emits the E2E client id output only in dev', () => {
      const outputs = template.findOutputs('*');
      const names = Object.keys(outputs);
      if (env === 'dev') {
        expect(names).toContain('E2eClientId');
      } else {
        expect(names).not.toContain('E2eClientId');
      }
    });

    it('emits no DKIM outputs on the committed DOMAIN_EXISTING path (14.44)', () => {
      const names = Object.keys(template.findOutputs('*'));
      expect(names.some((n) => n.startsWith('DkimRecord'))).toBe(false);
    });

    it('never outputs the E2E_Users_Secret value or its name (14.42)', () => {
      const outputs = JSON.stringify(template.findOutputs('*'));
      expect(outputs).not.toContain('e2e-users');
      expect(outputs).not.toContain('E2E_USER_PASSWORD');
    });
  });
});
