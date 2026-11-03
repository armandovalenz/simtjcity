// `lib/iam-exceptions.ts` — the only IAM actions allowed to use `Resource: "*"`.
//
// `NO_STAR_RESOURCE` (design "Lint rules", 3.3) fails any statement whose
// resource is `*` unless every action in it appears here. These are the actions
// AWS defines with no resource (so a scoped ARN is impossible), plus the X-Ray
// write actions, which carry no resource and are only present when tracing is
// on (design "Permission table", "Lint rules"; Requirements 3.3, 18.7).
//
// This is pure data with no AWS or CDK import, so `lintPermissions` and the
// property tests can read it without synthesizing anything.

/** One unscoped action and the reason AWS leaves it resourceless. */
export interface IamException {
  /** The IAM action string, e.g. `iot:DescribeEndpoint`. */
  readonly action: string;
  /** Why the action cannot be scoped to a resource ARN. */
  readonly reason: string;
  /**
   * `true` for the X-Ray write actions, which are only emitted when
   * `tracing` is on. The linter treats them as allowed unconditionally; the
   * flag documents that no statement carries them unless tracing is enabled.
   */
  readonly tracingOnly?: true;
}

/**
 * The Step Functions vended-log delivery actions. CloudWatch Logs defines these
 * `logs:*LogDelivery*` / resource-policy / describe actions with no resource,
 * so a Standard state machine that logs to `/aws/vendedlogs/...` must hold them
 * on `*` (design "Permission table" custom-resource note, Requirement 18.7).
 */
export const STEP_FUNCTIONS_VENDED_LOG_ACTIONS = [
  'logs:CreateLogDelivery',
  'logs:GetLogDelivery',
  'logs:UpdateLogDelivery',
  'logs:DeleteLogDelivery',
  'logs:ListLogDeliveries',
  'logs:PutResourcePolicy',
  'logs:DescribeResourcePolicies',
  'logs:DescribeLogGroups',
] as const;

/** The X-Ray write actions, present only when `tracing` is on (18.7). */
export const XRAY_TRACING_ACTIONS = [
  'xray:PutTraceSegments',
  'xray:PutTelemetryRecords',
] as const;

/**
 * Every action permitted to appear with `Resource: "*"`, each with its reason.
 * Declaration order groups the two single-action exceptions, then the Step
 * Functions vended-log set, then the tracing-only X-Ray actions.
 */
export const IAM_EXCEPTIONS: readonly IamException[] = [
  {
    action: 'iot:DescribeEndpoint',
    reason: 'AWS IoT defines no resource for the account endpoint lookup.',
  },
  {
    action: 'ecr:GetAuthorizationToken',
    reason: 'ECR defines no resource for the registry authorization token.',
  },
  ...STEP_FUNCTIONS_VENDED_LOG_ACTIONS.map(
    (action): IamException => ({
      action,
      reason: 'Step Functions vended-log delivery; CloudWatch Logs defines no resource.',
    }),
  ),
  ...XRAY_TRACING_ACTIONS.map(
    (action): IamException => ({
      action,
      reason: 'X-Ray write action with no resource; present only when tracing is enabled.',
      tracingOnly: true,
    }),
  ),
];

/** The set of unscoped actions, for the `NO_STAR_RESOURCE` linter check. */
export const IAM_EXCEPTION_ACTIONS: ReadonlySet<string> = new Set(
  IAM_EXCEPTIONS.map((e) => e.action),
);

/** `true` when `action` is allowed to appear with `Resource: "*"`. */
export function isUnscopedException(action: string): boolean {
  return IAM_EXCEPTION_ACTIONS.has(action);
}
