// `lib/constructs/iot-endpoint.ts` — the deploy-time lookup of the account's
// AWS IoT Core ATS data endpoint (design A-39, Realtime_Stack line).
//
// The browser MQTT-over-WSS client and the Runtime_Config's `iotEndpoint` field
// both need the account/region `iot:Data-ATS` endpoint address, which AWS does
// not expose as a synth-time constant and which differs per account. An
// `AwsCustomResource` resolves it at deploy time with `iot:DescribeEndpoint`
// (`endpointType: iot:Data-ATS`) and exposes the resulting `endpointAddress` as
// a CloudFormation token.
//
// `iot:DescribeEndpoint` is one of the sanctioned unscoped actions: AWS defines
// no resource ARN for the account endpoint lookup, so the provider policy uses
// `Resource: "*"`. That exception is declared once in `lib/iam-exceptions.ts`
// (`IAM_EXCEPTIONS`) and reused here rather than re-justified — this construct
// asserts the action it grants is the registered exception, so the grant and the
// allowlist can never drift apart.

import { Duration } from 'aws-cdk-lib';
import {
  AwsCustomResource,
  AwsCustomResourcePolicy,
  PhysicalResourceId,
} from 'aws-cdk-lib/custom-resources';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

import { isUnscopedException } from '../iam-exceptions.js';

/** The single unscoped action this custom resource needs (iam-exceptions). */
const IOT_DESCRIBE_ENDPOINT_ACTION = 'iot:DescribeEndpoint';

/** The ATS data-plane endpoint type, the one browsers connect to over WSS. */
const IOT_DATA_ATS_ENDPOINT_TYPE = 'iot:Data-ATS';

/** Props for {@link IotEndpoint}. The construct needs nothing but its scope. */
export interface IotEndpointProps {
  /**
   * An optional explicit id suffix for the underlying custom resource, so a
   * stack that creates more than one (it never should) stays unambiguous. The
   * default matches the construct id.
   */
  readonly resourceId?: string;
}

/**
 * Resolves the account's AWS IoT Core ATS data endpoint address at deploy time
 * and exposes it as {@link endpointAddress}, a CloudFormation token suitable for
 * the Runtime_Config `iotEndpoint` field and any realtime wiring.
 */
export class IotEndpoint extends Construct {
  /**
   * The `iot:Data-ATS` endpoint address, e.g. `a1b2c3d4e5f6g7-ats.iot.<region>.amazonaws.com`.
   * A deploy-time token, not known at synth.
   */
  readonly endpointAddress: string;

  constructor(scope: Construct, id: string, props: IotEndpointProps = {}) {
    super(scope, id);

    // Guard: the action we grant on `*` must be the registered exception. If
    // `iam-exceptions.ts` ever drops it, synth fails here rather than emitting
    // an unreviewed wildcard grant.
    if (!isUnscopedException(IOT_DESCRIBE_ENDPOINT_ACTION)) {
      throw new Error(
        `${IOT_DESCRIBE_ENDPOINT_ACTION} is not a registered IAM exception (iam-exceptions.ts)`,
      );
    }

    const resource = new AwsCustomResource(this, 'DescribeEndpoint', {
      // The endpoint address is account/region-stable, so a fixed physical id
      // keeps the resource from re-resolving on every deploy.
      resourceType: 'Custom::SimtjIotEndpoint',
      onCreate: {
        service: 'Iot',
        action: 'describeEndpoint',
        parameters: { endpointType: IOT_DATA_ATS_ENDPOINT_TYPE },
        physicalResourceId: PhysicalResourceId.of(
          `simtj-iot-endpoint-${props.resourceId ?? id}`,
        ),
      },
      // The endpoint can shift if AWS migrates the account; re-resolve on update.
      onUpdate: {
        service: 'Iot',
        action: 'describeEndpoint',
        parameters: { endpointType: IOT_DATA_ATS_ENDPOINT_TYPE },
        physicalResourceId: PhysicalResourceId.of(
          `simtj-iot-endpoint-${props.resourceId ?? id}`,
        ),
      },
      policy: AwsCustomResourcePolicy.fromStatements([
        // iot:DescribeEndpoint carries no resource ARN; the `*` is the sanctioned
        // exception declared in iam-exceptions.ts and asserted above.
        new PolicyStatement({
          actions: [IOT_DESCRIBE_ENDPOINT_ACTION],
          resources: ['*'],
        }),
      ]),
      timeout: Duration.minutes(2),
    });

    this.endpointAddress = resource.getResponseField('endpointAddress');
  }
}
