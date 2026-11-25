import { z } from 'zod';
import { E2E_USER_KEYS, E2E_USER_ROLES } from '../identity/e2e-users.js';

const UserSchema = z
  .object({
    key: z.enum(E2E_USER_KEYS),
    username: z.string().min(1),
    password: z.string().min(1),
    group: z.string().min(1),
  })
  .strict()
  .refine((u) => u.group === E2E_USER_ROLES[u.key], { message: 'group does not match E2E_USER_ROLES' });

export const E2eUsersSecretSchema = z
  .object({ users: z.array(UserSchema).length(5) })
  .strict()
  .refine((s) => new Set(s.users.map((u) => u.key)).size === 5, { message: 'keys must be unique' });

export type E2eUsersSecret = z.infer<typeof E2eUsersSecretSchema>;

export function parseE2eUsersSecret(json: unknown): E2eUsersSecret {
  const r = E2eUsersSecretSchema.safeParse(json);
  if (!r.success) throw new Error('E2E_USERS_SECRET_INVALID');
  return r.data;
}
