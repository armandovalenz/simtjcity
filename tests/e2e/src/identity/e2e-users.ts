import type { Role } from '@simtj/contracts';

export const E2E_USER_KEYS = ['User_A', 'User_B', 'User_C', 'User_D', 'User_E'] as const;
export type E2eUserKey = (typeof E2E_USER_KEYS)[number];

export const E2E_USER_ROLES: Readonly<Record<E2eUserKey, Role>> = {
  User_A: 'simtj-scenario-admin',
  User_B: 'simtj-scenario-runner',
  User_C: 'simtj-player',
  User_D: 'simtj-admin',
  User_E: 'simtj-scenario-runner',
};

export interface TokenSet {
  readonly idToken: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly issuedAtMs: number;
  readonly sub: string;
}
