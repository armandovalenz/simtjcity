// Member row view (Requirements 18.3, 18.4, 18.5): a `null` name or email shows the `userSub`, and a
// `null` role shows "Role not available". Pure.
import type { ContractOf } from '@simtj/contracts';
import type { MessageKey } from '../../shared/i18n/i18n';

type ProjectMemberView = ContractOf<'ProjectMemberView'>;

export interface MemberRowView {
  /** The display name, else the email, else the `userSub`. */
  primary: string;
  /** The email when the display name is the primary text; otherwise `null`. */
  secondary: string | null;
  roleKey: MessageKey;
  addedAt: string;
}

export function memberRowView(m: ProjectMemberView): MemberRowView {
  const primary = m.displayName ?? m.email ?? m.userSub;
  return {
    primary,
    secondary: m.displayName !== null && m.email !== null ? m.email : null,
    roleKey: m.role === null ? 'members.roleNotAvailable' : (`roles.${m.role}` as MessageKey),
    addedAt: m.addedAt,
  };
}
