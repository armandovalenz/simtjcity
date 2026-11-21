// "Request evaluation" body and Idempotency-Key (Requirement 17.13). Pure.
import {
  parseContract,
  type ComparisonResult,
  type CreateEvaluationRequest,
  type PlanningGoal,
} from '@simtj/contracts';
import type { Locale } from '../../../shared/i18n/locale';

export interface EvaluationRequestChoice {
  readonly comparisonId: ComparisonResult['comparisonId'];
  readonly locale: Locale;
  /** `null` is "No goal": the key is then absent from the body. */
  readonly goal: PlanningGoal | null;
}

/** `{ comparisonId, locale }` plus `goal` only when one is chosen, parsed with the contract. */
export function buildEvaluationRequest(choice: EvaluationRequestChoice): CreateEvaluationRequest {
  const body = {
    comparisonId: choice.comparisonId,
    locale: choice.locale,
    ...(choice.goal === null ? {} : { goal: choice.goal }),
  };
  const parsed = parseContract('CreateEvaluationRequest', body);
  if (!parsed.ok) throw new Error('The evaluation request body is not valid.');
  return parsed.value;
}

/** One user activation of "Request evaluation". Every retry of it sends the same key. */
export interface Activation {
  readonly idempotencyKey: string;
}

/** A new activation draws exactly one key from `newKey` (`crypto.randomUUID()` in production). */
export function createActivation(newKey: () => string): Activation {
  return Object.freeze({ idempotencyKey: newKey() });
}
