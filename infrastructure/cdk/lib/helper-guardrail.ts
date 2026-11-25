// `lib/helper-guardrail.ts` — the Amazon Bedrock Guardrail policy of the AI Helper
// (IR-045, ADR-015). Pure data: the Agents_Stack turns it into an
// `AWS::Bedrock::Guardrail` and a pinned `AWS::Bedrock::GuardrailVersion`.
//
// Field names and enum values follow the CloudFormation reference for
// `AWS::Bedrock::Guardrail` (ContentPolicyConfig, SensitiveInformationPolicyConfig).
// Tier: CLASSIC (the default). CLASSIC covers English and Spanish and needs no
// cross-Region guardrail profile, so the runtime role needs no profile ARN grant.
// STANDARD would be a separate decision (see docs/runbooks/ai-helper.md).

import type { CfnGuardrail } from 'aws-cdk-lib/aws-bedrock';

/**
 * Neutral blocked-input text, English then Spanish. It names no rule, filter, policy or model, so
 * it leaks no internal detail. 500 characters is the CloudFormation limit.
 */
export const HELPER_BLOCKED_INPUT_MESSAGE =
  'This request cannot be processed. Please rephrase it or ask about SimTJ City. / ' +
  'No es posible procesar esta solicitud. Reformúlala o pregunta sobre SimTJ City.';

/** Neutral blocked-output text, English then Spanish. */
export const HELPER_BLOCKED_OUTPUT_MESSAGE =
  'This response cannot be shown. Please try a different question. / ' +
  'No es posible mostrar esta respuesta. Intenta con otra pregunta.';

/** Content categories filtered in both directions. */
const SYMMETRIC_CONTENT_FILTERS: readonly { type: string; strength: string }[] = [
  { type: 'SEXUAL', strength: 'HIGH' },
  { type: 'VIOLENCE', strength: 'HIGH' },
  { type: 'HATE', strength: 'HIGH' },
  { type: 'MISCONDUCT', strength: 'HIGH' },
  // Frustrated users are expected in a planning tool; a lower strength limits false blocks.
  { type: 'INSULTS', strength: 'MEDIUM' },
];

/**
 * Content filters. `PROMPT_ATTACK` is input-only: CloudFormation requires its output strength to be
 * `NONE`.
 */
export const HELPER_CONTENT_POLICY: CfnGuardrail.ContentPolicyConfigProperty = {
  filtersConfig: [
    ...SYMMETRIC_CONTENT_FILTERS.map(({ type, strength }) => ({
      type,
      inputStrength: strength,
      outputStrength: strength,
    })),
    { type: 'PROMPT_ATTACK', inputStrength: 'HIGH', outputStrength: 'NONE' },
  ],
};

/**
 * Sensitive information. Email and phone are anonymized, since users paste them in ordinary chat
 * and the answer does not need them. Credentials and tokens are blocked outright: a message that
 * carries one should not reach the model or the Memory.
 *
 * The regexes avoid inline flags and spell out letter case, because the guardrail regex dialect
 * is not documented to accept `(?i)`.
 */
export const HELPER_SENSITIVE_INFORMATION_POLICY: CfnGuardrail.SensitiveInformationPolicyConfigProperty =
  {
    piiEntitiesConfig: [
      { type: 'EMAIL', action: 'ANONYMIZE' },
      { type: 'PHONE', action: 'ANONYMIZE' },
      { type: 'AWS_ACCESS_KEY', action: 'BLOCK' },
      { type: 'AWS_SECRET_KEY', action: 'BLOCK' },
      { type: 'PASSWORD', action: 'BLOCK' },
    ],
    regexesConfig: [
      {
        name: 'jwt-like-token',
        description: 'Three base64url segments, the first starting with eyJ (a JWT header).',
        pattern: 'eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}',
        action: 'BLOCK',
      },
      {
        name: 'bearer-token',
        description: 'An Authorization bearer credential.',
        pattern: '[Bb][Ee][Aa][Rr][Ee][Rr]\\s+[A-Za-z0-9._~+/=-]{16,}',
        action: 'BLOCK',
      },
    ],
  };
