// `lib/constructs/ses-identity-policy.ts` — the SES sending-authorization policy
// that lets Cognito send sign-in email through the SES identity (design
// Ses_Identity table row, Requirements 14.23, 14.50).
//
// Cognito's `DEVELOPER` email configuration uses `ses:SendEmail` on behalf of
// the user pool, which requires a *sending authorization policy* attached to the
// SES identity (not an IAM policy). SESv2 exposes that through
// `CreateEmailIdentityPolicy` / `UpdateEmailIdentityPolicy` /
// `DeleteEmailIdentityPolicy`, which CDK has no L2 for, so this construct drives
// them with an `AwsCustomResource`.
//
// The policy this construct installs (the *sending-authorization* policy, named
// `simtj-<env>-cognito-send`) is deliberately narrow:
//   - principal: the Cognito service (`cognito-idp.amazonaws.com`) only;
//   - actions: `ses:SendEmail` and `ses:SendRawEmail` only;
//   - resource: this one SES identity ARN;
//   - conditions: `aws:SourceAccount` = this account, `aws:SourceArn` = the user
//     pool, and `ses:FromAddress` = the configured Sender_Address.
//
// The custom resource's own provider role is limited to exactly the three
// `CreateEmailIdentityPolicy`/`Update`/`Delete` actions on the identity ARN —
// it never gets `ses:Send*` (that would violate `NO_SES_SEND`, Requirement
// 14.33). Those three provider-role actions appear in the design "Permission
// table" custom-resource row as `PLATFORM`.

import { Duration, Stack } from 'aws-cdk-lib';
import {
  AwsCustomResource,
  AwsCustomResourcePolicy,
  PhysicalResourceId,
} from 'aws-cdk-lib/custom-resources';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

/** Props for {@link SesIdentityPolicy}. */
export interface SesIdentityPolicyProps {
  /**
   * The SES identity (domain or email address) the policy authorizes sending
   * for. This is the bare identity value, e.g. `forkork.com` or
   * `noreply@forkork.com` — the same string passed to SES as `EmailIdentity`.
   */
  readonly identity: string;
  /**
   * The SES identity ARN the provider role is scoped to and the policy document
   * targets, e.g. `arn:aws:ses:<region>:<account>:identity/<identity>`.
   */
  readonly identityArn: string;
  /**
   * The policy name, `simtj-<env>-cognito-send`. One policy only; the construct
   * creates, updates and deletes exactly this name.
   */
  readonly policyName: string;
  /** The Cognito user pool ARN, used as the `aws:SourceArn` condition value. */
  readonly userPoolArn: string;
  /** The Sender_Address, used as the `ses:FromAddress` condition value. */
  readonly senderAddress: string;
}

/** The Cognito service principal permitted to send through the identity. */
const COGNITO_SERVICE_PRINCIPAL = 'cognito-idp.amazonaws.com';

/** The only two send actions the sending-authorization policy grants. */
const SES_SEND_ACTIONS = ['ses:SendEmail', 'ses:SendRawEmail'] as const;

/** The three SESv2 policy actions the provider role is limited to. */
const SES_POLICY_PROVIDER_ACTIONS = [
  'ses:CreateEmailIdentityPolicy',
  'ses:UpdateEmailIdentityPolicy',
  'ses:DeleteEmailIdentityPolicy',
] as const;

/**
 * Attaches the `simtj-<env>-cognito-send` sending-authorization policy to the
 * SES identity so the Cognito user pool may send sign-in email, scoped to this
 * account, this user pool and the configured Sender_Address.
 */
export class SesIdentityPolicy extends Construct {
  /** The name of the sending-authorization policy this construct manages. */
  readonly policyName: string;

  constructor(scope: Construct, id: string, props: SesIdentityPolicyProps) {
    super(scope, id);

    this.policyName = props.policyName;
    const account = Stack.of(this).account;

    // The sending-authorization policy document attached to the identity. It is
    // a resource-based policy evaluated by SES when Cognito calls SendEmail, so
    // its `Resource` is the identity ARN and its `Principal` is the Cognito
    // service. The conditions pin it to this account, this user pool, and the
    // one From address.
    const policyDocument = JSON.stringify({
      Version: '2012-10-17',
      Statement: [
        {
          Sid: 'AllowCognitoSend',
          Effect: 'Allow',
          Principal: { Service: COGNITO_SERVICE_PRINCIPAL },
          Action: [...SES_SEND_ACTIONS],
          Resource: props.identityArn,
          Condition: {
            StringEquals: {
              'aws:SourceAccount': account,
              'aws:SourceArn': props.userPoolArn,
              'ses:FromAddress': props.senderAddress,
            },
          },
        },
      ],
    });

    const sdkCall = (action: 'createEmailIdentityPolicy' | 'updateEmailIdentityPolicy') => ({
      service: 'SESV2',
      action,
      parameters: {
        EmailIdentity: props.identity,
        PolicyName: props.policyName,
        Policy: policyDocument,
      },
      physicalResourceId: PhysicalResourceId.of(
        `ses-identity-policy-${props.policyName}`,
      ),
    });

    new AwsCustomResource(this, 'Policy', {
      resourceType: 'Custom::SimtjSesIdentityPolicy',
      onCreate: sdkCall('createEmailIdentityPolicy'),
      onUpdate: sdkCall('updateEmailIdentityPolicy'),
      onDelete: {
        service: 'SESV2',
        action: 'deleteEmailIdentityPolicy',
        parameters: {
          EmailIdentity: props.identity,
          PolicyName: props.policyName,
        },
      },
      // The provider role gets exactly the three policy actions on the identity
      // ARN — never `ses:Send*` (NO_SES_SEND, 14.33).
      policy: AwsCustomResourcePolicy.fromStatements([
        new PolicyStatement({
          actions: [...SES_POLICY_PROVIDER_ACTIONS],
          resources: [props.identityArn],
        }),
      ]),
      timeout: Duration.minutes(2),
    });
  }
}
