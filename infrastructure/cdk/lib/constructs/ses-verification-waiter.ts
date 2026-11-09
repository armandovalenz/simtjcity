// `lib/constructs/ses-verification-waiter.ts` — the custom resource that blocks
// the Auth_Stack until a freshly created SES domain identity is verified and its
// Easy DKIM tokens are `SUCCESS` (design IS-3, Requirement R-11).
//
// Only the domain-create path with a known `sesHostedZoneId` creates this
// waiter: the DKIM `CNAME`s are written into the shared zone, and until SES sees
// them the identity's `VerifiedForSendingStatus` and `DkimAttributes.Status`
// stay `PENDING`. Cognito's `DEVELOPER` email configuration must not be wired to
// an unverified identity, so the user pool email configuration depends on this
// resource (the dependency is added by the Auth_Stack, task 12.2).
//
// It uses the custom-resource Provider framework in asynchronous mode: `onEvent`
// kicks the poll off and returns immediately, and `isComplete` is invoked
// repeatedly (the framework waits and retries) until it reports `IsComplete:
// true` or the `totalTimeout` of 60 minutes elapses. `GetEmailIdentity` is the
// only SES action the provider role carries, scoped to the identity ARN — no
// send, no create, no delete (NO_SES_SEND, 14.33).
//
// The poll handler is written inline (`lambda.Code.fromInline`) against the AWS
// SDK v3 that the Node.js Lambda runtime bundles, so the construct needs no
// package build output and synth stays credential-free. The `LogGroupAspect`
// (task 7.2) gives the provider's framework Lambdas retained log groups.

import { CustomResource, Duration } from 'aws-cdk-lib';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Code, Function as LambdaFunction, Runtime } from 'aws-cdk-lib/aws-lambda';
import { Provider } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

/** Props for {@link SesVerificationWaiter}. */
export interface SesVerificationWaiterProps {
  /**
   * The SES identity being verified — the bare domain, e.g. `forkork.com`. The
   * poll handler passes it to `GetEmailIdentity` as `EmailIdentity`.
   */
  readonly identity: string;
  /**
   * The SES identity ARN, used to scope the provider role's single
   * `ses:GetEmailIdentity` grant.
   */
  readonly identityArn: string;
  /**
   * How long to keep polling before failing the deploy. Defaults to the
   * design's 60 minutes (IS-3).
   */
  readonly totalTimeout?: Duration;
}

/**
 * The inline `isComplete` handler source. It reads the event's
 * `ResourceProperties.Identity`, calls SESv2 `GetEmailIdentity`, and reports
 * completion only when both the identity verification status and the DKIM
 * status are `SUCCESS`. On any transient error it returns `IsComplete: false`
 * so the framework retries within the total timeout.
 */
const IS_COMPLETE_SOURCE = `
const { SESv2Client, GetEmailIdentityCommand } = require('@aws-sdk/client-sesv2');
exports.handler = async (event) => {
  // DELETE never waits — the identity is being torn down.
  if (event.RequestType === 'Delete') return { IsComplete: true };
  const identity = event.ResourceProperties.Identity;
  const client = new SESv2Client({});
  try {
    const res = await client.send(new GetEmailIdentityCommand({ EmailIdentity: identity }));
    const verified = res.VerifiedForSendingStatus === true;
    const dkimStatus = res.DkimAttributes && res.DkimAttributes.Status;
    const dkimOk = dkimStatus === 'SUCCESS';
    return { IsComplete: verified && dkimOk };
  } catch (err) {
    // NotFound right after creation, or throttling: keep polling.
    return { IsComplete: false };
  }
};
`;

/** The inline `onEvent` handler: it only records the identity to poll. */
const ON_EVENT_SOURCE = `
exports.handler = async (event) => {
  if (event.RequestType === 'Delete') {
    return { PhysicalResourceId: event.PhysicalResourceId };
  }
  return { PhysicalResourceId: 'ses-verification-' + event.ResourceProperties.Identity };
};
`;

/** The single read-only SES action the provider role carries (design, 14.33). */
const SES_GET_IDENTITY_ACTION = 'ses:GetEmailIdentity';

/**
 * Blocks until the SES domain identity it is given is verified and its DKIM
 * tokens report `SUCCESS`, failing the deploy if that has not happened within
 * the total timeout. Instantiated only on the domain-create path with a known
 * hosted zone ID (IS-3).
 */
export class SesVerificationWaiter extends Construct {
  constructor(scope: Construct, id: string, props: SesVerificationWaiterProps) {
    super(scope, id);

    const onEvent = new LambdaFunction(this, 'OnEvent', {
      runtime: Runtime.NODEJS_24_X,
      handler: 'index.handler',
      code: Code.fromInline(ON_EVENT_SOURCE),
      timeout: Duration.minutes(1),
    });

    const isComplete = new LambdaFunction(this, 'IsComplete', {
      runtime: Runtime.NODEJS_24_X,
      handler: 'index.handler',
      code: Code.fromInline(IS_COMPLETE_SOURCE),
      timeout: Duration.minutes(1),
      initialPolicy: [
        // The only SES action the waiter needs, scoped to this identity ARN.
        new PolicyStatement({
          actions: [SES_GET_IDENTITY_ACTION],
          resources: [props.identityArn],
        }),
      ],
    });

    const provider = new Provider(this, 'Provider', {
      onEventHandler: onEvent,
      isCompleteHandler: isComplete,
      queryInterval: Duration.seconds(30),
      totalTimeout: props.totalTimeout ?? Duration.minutes(60),
    });

    new CustomResource(this, 'Resource', {
      serviceToken: provider.serviceToken,
      resourceType: 'Custom::SimtjSesVerificationWaiter',
      properties: {
        Identity: props.identity,
        // Carried so a region/account change invalidates the resource
        // consistently with the ARN it waits on.
        IdentityArn: props.identityArn,
      },
    });
  }
}
