// Study area status and box messages (Requirements 18.10 to 18.14, 18.17 to 18.20). Pure.
import type { LocalMessageKey } from '../i18n/editor-messages';

export const BOX_CODE_KEYS: Readonly<Record<string, LocalMessageKey>> = {
  OUTSIDE_FIXTURE_BOUNDARY: 'editor.studyArea.invalid.outside',
  AREA_TOO_LARGE: 'editor.studyArea.invalid.tooLarge',
  NOT_A_BOX: 'editor.studyArea.invalid.notABox',
  SELF_INTERSECTING: 'editor.studyArea.invalid.selfIntersecting',
};

const STATUS_KEYS: Readonly<Record<string, LocalMessageKey>> = {
  PENDING: 'editor.studyArea.status.PENDING',
  PREPARING: 'editor.studyArea.status.PREPARING',
  VALIDATING: 'editor.studyArea.status.VALIDATING',
  READY: 'editor.studyArea.status.READY',
  FAILED: 'editor.studyArea.status.FAILED',
};

const FAILURE_KEYS: Readonly<Record<string, LocalMessageKey>> = {
  PREPARATION_TIMEOUT: 'editor.studyArea.failure.PREPARATION_TIMEOUT',
  NETWORK_TOO_LARGE: 'editor.studyArea.failure.NETWORK_TOO_LARGE',
  SOURCE_UNAVAILABLE: 'editor.studyArea.failure.SOURCE_UNAVAILABLE',
  SOURCE_CHECKSUM_MISMATCH: 'editor.studyArea.failure.SOURCE_CHECKSUM_MISMATCH',
  TOPOLOGY_INVALID: 'editor.studyArea.failure.TOPOLOGY_INVALID',
};

export function statusKey(status: string): LocalMessageKey | null {
  return STATUS_KEYS[status] ?? null;
}

export function failureKey(code: string): LocalMessageKey | null {
  return FAILURE_KEYS[code] ?? null;
}

/** One message per box code, in a fixed order, deduplicated. */
export function boxMessages(codes: readonly string[]): LocalMessageKey[] {
  const out: LocalMessageKey[] = [];
  for (const code of [
    'NOT_A_BOX',
    'OUTSIDE_FIXTURE_BOUNDARY',
    'AREA_TOO_LARGE',
    'SELF_INTERSECTING',
  ]) {
    const key = BOX_CODE_KEYS[code];
    if (codes.includes(code) && key !== undefined && !out.includes(key)) out.push(key);
  }
  return out;
}

export type PrepareState =
  | { readonly kind: 'enabled' }
  | {
      readonly kind: 'disabled';
      readonly reasonKey: LocalMessageKey | null;
    };

/** "Prepare network": disabled while the box is invalid, the name is empty or a request is in flight (18.14). */
export function prepareState(i: {
  readonly valid: boolean;
  readonly codes: readonly string[];
  readonly name: string;
  readonly busy: boolean;
}): PrepareState {
  if (i.busy) return { kind: 'disabled', reasonKey: 'editor.studyArea.inFlight' };
  if (!i.valid)
    return {
      kind: 'disabled',
      reasonKey: boxMessages(i.codes)[0] ?? 'editor.studyArea.invalid.notABox',
    };
  if (i.name.trim() === '') return { kind: 'disabled', reasonKey: 'editor.studyArea.nameRequired' };
  return { kind: 'enabled' };
}
