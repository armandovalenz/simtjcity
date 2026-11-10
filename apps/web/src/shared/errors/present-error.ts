// Error_Presenter core (Requirement 6, 15.14): a pure mapping from an envelope to catalog keys.
// The server `message` is never read here, so it cannot be rendered.
import type { ErrorEnvelope } from '@simtj/contracts';
import type { UnknownEnvelope } from '../api/types';
import type { MessageKey } from '../i18n/i18n';
import enUS from '../i18n/en-US.json';
import { ERROR_MESSAGE_KEYS, UNKNOWN_ERROR_KEY } from './error-messages';

export interface PresentedFieldError {
  path: string;
  messageKey: MessageKey;
}

export interface PresentedError {
  messageKey: MessageKey;
  correlationId: string;
  retry: boolean;
  placedFieldErrors: ReadonlyArray<PresentedFieldError>;
  unplacedFieldErrors: ReadonlyArray<PresentedFieldError>;
}

const FIELD_ERROR_NAMES: ReadonlySet<string> = new Set(Object.keys(enUS.fieldErrors));

/** `fieldErrors.<CODE>` when the catalog has the code, `fieldErrors.generic` otherwise. */
export function fieldErrorKey(code: string): MessageKey {
  return FIELD_ERROR_NAMES.has(code) && code !== 'generic'
    ? (`fieldErrors.${code}` as MessageKey)
    : 'fieldErrors.generic';
}

export function messageKeyFor(code: string): MessageKey {
  return Object.hasOwn(ERROR_MESSAGE_KEYS, code)
    ? ERROR_MESSAGE_KEYS[code as keyof typeof ERROR_MESSAGE_KEYS]
    : UNKNOWN_ERROR_KEY;
}

export function presentError(
  e: ErrorEnvelope | UnknownEnvelope,
  knownFieldPaths: ReadonlySet<string>,
): PresentedError {
  const placed: PresentedFieldError[] = [];
  const unplaced: PresentedFieldError[] = [];
  const fieldErrors = 'fieldErrors' in e ? (e.fieldErrors ?? []) : [];
  for (const fe of fieldErrors) {
    const entry = { path: fe.path, messageKey: fieldErrorKey(fe.code) };
    (knownFieldPaths.has(fe.path) ? placed : unplaced).push(entry);
  }
  return {
    messageKey: messageKeyFor(e.code),
    correlationId: e.correlationId,
    retry: e.retryable,
    placedFieldErrors: placed,
    unplacedFieldErrors: unplaced,
  };
}
