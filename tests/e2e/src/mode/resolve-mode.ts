export type ExecutionMode = 'local-fixture' | 'cloud';
export type ModeResolution =
  | { kind: 'run'; mode: ExecutionMode; env: 'local' | 'dev'; approvedBy: string | null }
  | { kind: 'skip-cloud'; reason: 'CLOUD_MODE_NOT_APPROVED' }
  | {
      kind: 'abort';
      code: 'E2E_LOCAL_CREDENTIALS_PRESENT' | 'E2E_ENV_NOT_ALLOWED' | 'E2E_MODE_UNKNOWN';
      detail: string;
    };

export const AWS_CREDENTIAL_VARS = ['AWS_ACCESS_KEY_ID', 'AWS_SESSION_TOKEN', 'AWS_PROFILE'] as const;

export function resolveMode(env: Readonly<Record<string, string | undefined>>): ModeResolution {
  const mode = env['SIMTJ_E2E_MODE'];
  if (mode === undefined || mode === 'local') {
    const set = AWS_CREDENTIAL_VARS.filter((v) => (env[v] ?? '') !== '');
    if (set.length > 0) {
      return { kind: 'abort', code: 'E2E_LOCAL_CREDENTIALS_PRESENT', detail: set.join(',') };
    }
    return { kind: 'run', mode: 'local-fixture', env: 'local', approvedBy: null };
  }
  if (mode !== 'cloud') return { kind: 'abort', code: 'E2E_MODE_UNKNOWN', detail: 'SIMTJ_E2E_MODE' };
  if (env['SIMTJ_E2E_ENV'] !== 'dev') {
    return { kind: 'abort', code: 'E2E_ENV_NOT_ALLOWED', detail: 'SIMTJ_E2E_ENV' };
  }
  const approver = (env['SIMTJ_E2E_APPROVED_BY'] ?? '').trim();
  if (approver === '' || env['SIMTJ_E2E_CI_ENVIRONMENT'] !== 'e2e-cloud') {
    return { kind: 'skip-cloud', reason: 'CLOUD_MODE_NOT_APPROVED' };
  }
  return { kind: 'run', mode: 'cloud', env: 'dev', approvedBy: approver };
}
