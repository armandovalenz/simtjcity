// "Add member" list (Requirement 18.8): enabled allowlist users who are not members yet.
import type { ContractOf } from '@simtj/contracts';

type AllowlistUser = ContractOf<'AllowlistUser'>;

/** Each user once, ordered by email. Disabled users and current members are left out. */
export function eligibleMembers(
  users: readonly AllowlistUser[],
  memberSubs: ReadonlySet<string>,
): AllowlistUser[] {
  const seen = new Set<string>();
  const out: AllowlistUser[] = [];
  for (const user of users) {
    if (!user.enabled || memberSubs.has(user.userSub) || seen.has(user.userSub)) continue;
    seen.add(user.userSub);
    out.push(user);
  }
  return out.sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : 0));
}
