// Roles and the Role_Resolver (Requirement 23.1, 23.2, 23.17, 23.18; D-06,
// `docs/ACCESS_CONTROL.md`). A role is a Cognito user pool group name. These are
// pure constants and a pure function: no I/O, clock or environment access
// (23.16).

/**
 * The four SimTJ City roles, as their Cognito group / token values, ranked
 * highest to lowest (23.1, D-06). `ROLES[0]` is the highest role.
 */
export const ROLES = Object.freeze([
  'simtj-admin',
  'simtj-scenario-admin',
  'simtj-scenario-runner',
  'simtj-player',
] as const);

export type Role = (typeof ROLES)[number];

/**
 * Rank of each Role, admin highest (23.2). A higher number is a higher role.
 * Used by `resolveRole` and the monotonicity property (23.22).
 */
export const ROLE_RANK: Readonly<Record<Role, number>> = Object.freeze({
  'simtj-admin': 4,
  'simtj-scenario-admin': 3,
  'simtj-scenario-runner': 2,
  'simtj-player': 1,
});

/** True when `name` equals one of the four Role values. */
function isRole(name: string): name is Role {
  return (ROLES as readonly string[]).includes(name);
}

/**
 * The highest-ranked Role present in a list of Cognito group names, or `null`
 * (23.17, 23.18). Names that are not a Role value are ignored; an empty list or
 * a list with no Role value returns `null`.
 */
export function resolveRole(groups: readonly string[]): Role | null {
  let best: Role | null = null;
  for (const name of groups) {
    if (isRole(name) && (best === null || ROLE_RANK[name] > ROLE_RANK[best])) {
      best = name;
    }
  }
  return best;
}
