// `lib/constructs/simtj-stack.ts` — the base `Stack` every SimTJ stack extends.
//
// `SimtjStack` centralizes the three things every per-Environment stack needs
// and that the design (mechanism 4, "Synth never needs credentials") requires:
//
//  1. The CloudFormation `env` (account and region). The region is the resolved
//     region from `InfraConfig`, except that the Web_Cert_Stack passes
//     `region: 'us-east-1'` because CloudFront accepts ACM certificates only
//     from there. The account may be `undefined` at synth (Requirement 8
//     criterion 3); CDK then synthesizes a region-only environment, which is
//     exactly what credential-free synth and cross-region references need (R-04).
//  2. The `simtj:owner-spec` provenance, recorded as construct metadata so the
//     `TagAspect` (task 7.2) can read the nearest `ownerSpec` and fall back to
//     `infrastructure-security` for platform stacks (Requirement 19 criterion 3,
//     5.4).
//  3. A two-AZ `availabilityZones` override built from `Fn::GetAZs`, so that a
//     `Vpc` never triggers an Availability-Zone context lookup during synth
//     (Requirement 1 criterion 4).
//
// The shared aspects (`TagAspect`, `LogGroupAspect`, `AwsSolutionsChecks`) are
// applied once in `bin/app.ts` across every stack, per the design "Aspects
// applied in bin/app.ts" table — not here. This keeps `SimtjStack` free of any
// dependency on the task 7.2 aspect modules, so the base class and the aspects
// land independently. The `ownerSpec` metadata written here is the seam those
// aspects read.

import { Fn, Stack, type StackProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';

import type { InfraConfig, OwnerSpec } from '../config.js';

/**
 * A CloudFormation stack name in this app: either a per-Environment name
 * `SimTJ-<Env>-<Name>` (built by `stackName`/the `p()` helper in `bin/app.ts`)
 * or the account-scoped `SimTJ-Shared-CiAccess`. The template type documents
 * the shape without constraining `<Name>`.
 */
export type StackName = `SimTJ-${string}`;

/** The construct-tree metadata key under which a stack records its owning spec. */
export const OWNER_SPEC_METADATA_KEY = 'simtj:owner-spec' as const;

/** Props every `SimtjStack` subclass accepts (design `SimtjStackProps`). */
export interface SimtjStackProps extends StackProps {
  /** The frozen configuration produced by `loadConfig`; shared, never mutated. */
  readonly config: InfraConfig;
  /**
   * The spec that owns the runtime code this stack deploys. Omitted for
   * platform stacks, which the `TagAspect` tags `infrastructure-security`
   * (Requirement 19 criterion 3).
   */
  readonly ownerSpec?: OwnerSpec;
  /**
   * An explicit region override. Only the Web_Cert_Stack sets this, to
   * `us-east-1`; every other stack takes the resolved region from `config`.
   */
  readonly region?: string;
}

/**
 * The base class for every SimTJ CDK stack. Subclasses pass their fully-formed
 * stack name and the shared config; this class wires `env`, the owner-spec
 * metadata and the AZ override, and exposes the config to subclasses.
 */
export abstract class SimtjStack extends Stack {
  /** The shared, frozen configuration, available to every subclass. */
  protected readonly config: InfraConfig;

  /** The spec that owns this stack's runtime code, if any. */
  readonly ownerSpec: OwnerSpec | undefined;

  constructor(scope: Construct, name: StackName, props: SimtjStackProps) {
    const { config, ownerSpec, region, ...rest } = props;
    super(scope, name, {
      ...rest,
      stackName: name,
      // The region resolves at synth; the account may stay undefined, which
      // yields a region-only environment — exactly what credential-free synth
      // and cross-region references expect (Requirement 8 criterion 3, R-04).
      // Under exactOptionalPropertyTypes, `account` is set only when resolved.
      env: {
        region: region ?? config.region,
        ...(config.account !== undefined ? { account: config.account } : {}),
      },
    });

    this.config = config;
    this.ownerSpec = ownerSpec;

    // Record provenance for the TagAspect (task 7.2) to read. Platform stacks
    // omit ownerSpec and are tagged `infrastructure-security` by the aspect.
    if (ownerSpec !== undefined) {
      this.node.addMetadata(OWNER_SPEC_METADATA_KEY, ownerSpec);
    }
  }

  /**
   * Two Availability Zones expressed as `Fn::Select` over `Fn::GetAZs`, so a
   * `Vpc` in this stack lays out subnets across two AZs without the synth-time
   * AZ context lookup that `Stack.availabilityZones` would otherwise perform
   * (Requirement 1 criterion 4, design mechanism 4). The returned tokens
   * resolve to real zone names only at deploy time.
   */
  override get availabilityZones(): string[] {
    return [Fn.select(0, Fn.getAzs()), Fn.select(1, Fn.getAzs())];
  }
}
