// One Idempotency-Key per user action, reused when the user presses "Try again" (ED-10, 5.6).
export type AttemptKind =
  | 'save'
  | 'saveBranch'
  | 'approve'
  | 'planning'
  | 'zoneSet'
  | 'studyArea'
  | 'demandBuild'
  | 'demandSwitch'
  | 'createScenario'
  | 'defaultDemand';

export interface Attempt {
  readonly kind: AttemptKind;
  readonly key: string;
}

export function newAttempt(kind: AttemptKind, newAttemptKey: () => string): Attempt {
  return { kind, key: newAttemptKey() };
}
