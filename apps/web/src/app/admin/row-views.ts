// User row view (Requirements 19.4, 19.13): the status key, the next action and the last sign-in.
import type { ContractOf } from '@simtj/contracts';
import type { MessageKey } from '../../shared/i18n/i18n';

type AllowlistUser = ContractOf<'AllowlistUser'>;

// `users.enabled` and `users.disabled` are the 19.16 and 19.17 announcements, so the status text
// comes from `common.enabled` and `common.disabled`.
export interface UserRowView {
  email: string;
  roleKey: MessageKey;
  statusKey: 'common.enabled' | 'common.disabled';
  /** `null` is shown as "Not available". */
  lastSignIn: string | null;
  action: 'disable' | 'enable';
}

export function userRowView(u: AllowlistUser): UserRowView {
  return {
    email: u.email,
    roleKey: `roles.${u.role}` as MessageKey,
    statusKey: u.enabled ? 'common.enabled' : 'common.disabled',
    lastSignIn: u.lastSignInAt ?? null,
    action: u.enabled ? 'disable' : 'enable',
  };
}
