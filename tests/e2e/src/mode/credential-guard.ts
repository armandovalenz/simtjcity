export interface LocalChildConfig {
  readonly region: string;
}

/** Child-process environment for local mode: no parent AWS_*, fake creds, loopback endpoints. */
export function buildChildEnv(
  parentEnv: Readonly<Record<string, string | undefined>>,
  cfg: LocalChildConfig,
  endpoints: Readonly<Record<string, string>>,
  preloadPath: string,
): Record<string, string> {
  if (parentEnv['SIMTJ_ALLOW_FAKE_ENGINE'] !== undefined) {
    throw new Error('E2E_FAKE_ENGINE_FORBIDDEN');
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parentEnv)) {
    if (v !== undefined && !k.startsWith('AWS_')) out[k] = v;
  }
  out['AWS_ACCESS_KEY_ID'] = 'e2e-local-fake';
  out['AWS_SECRET_ACCESS_KEY'] = 'e2e-local-fake';
  out['AWS_REGION'] = cfg.region;
  out['AWS_SHARED_CREDENTIALS_FILE'] = '/dev/null';
  out['AWS_CONFIG_FILE'] = '/dev/null';
  out['AWS_EC2_METADATA_DISABLED'] = 'true';
  for (const [svc, url] of Object.entries(endpoints)) {
    out[`AWS_ENDPOINT_URL_${svc.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`] = url;
  }
  out['NODE_OPTIONS'] = `--import ${preloadPath}`;
  return out;
}
