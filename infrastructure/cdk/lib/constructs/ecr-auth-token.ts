// `ecr:GetAuthorizationToken` for a container-pulling execution role.
//
// ECR defines no resource for the registry authorization token, so the action
// is only grantable on `Resource: "*"`; it is the sanctioned unscoped action in
// `iam-exceptions.ts`. AgentCore validates it (with `BatchGetImage` and
// `GetDownloadUrlForLayer`) when a runtime is created, and ECS needs it to pull
// a task image. The repository-scoped pull actions stay in `PERMISSIONS`.
import * as iam from 'aws-cdk-lib/aws-iam';
import { isUnscopedException } from '../iam-exceptions.js';

export const ECR_AUTH_TOKEN_ACTION = 'ecr:GetAuthorizationToken';

/** The one `Resource: "*"` statement every ECR-pulling execution role carries. */
export function ecrAuthTokenStatement(): iam.PolicyStatement {
  if (!isUnscopedException(ECR_AUTH_TOKEN_ACTION)) {
    throw new Error(`${ECR_AUTH_TOKEN_ACTION} is missing from iam-exceptions.ts`);
  }
  return new iam.PolicyStatement({
    effect: iam.Effect.ALLOW,
    actions: [ECR_AUTH_TOKEN_ACTION],
    resources: ['*'],
  });
}
