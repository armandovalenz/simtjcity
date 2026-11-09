export type BundleRule =
  | 'COGNITO_POOL_ID'
  | 'COGNITO_CLIENT_ID'
  | 'COGNITO_DOMAIN'
  | 'API_URL'
  | 'IOT_ENDPOINT'
  | 'TILE_KEY'
  | 'AWS_ACCOUNT_ID'
  | 'AWS_REGION'
  | 'AWS_ACCESS_KEY'
  | 'CLIENT_SECRET'
  | 'SESSION_HOOK'
  | 'TEST_BUILD_FLAG'
  | 'SERVICE_WORKER'
  | 'CACHE_STORAGE'
  | 'CONFIG_FILE';

export interface Finding {
  file: string;
  rule: BundleRule;
  offset: number;
}

export interface AllowlistEntry {
  rule: string;
  file: string;
  offset?: number;
  reason?: string;
}

export const TEXT_PATTERNS: Readonly<Record<Exclude<BundleRule, 'CONFIG_FILE'>, RegExp>>;
export const ALL_RULES: readonly BundleRule[];
export const SECRET_RULES: readonly BundleRule[];
export const TEST_BUILD_ONLY_RULES: readonly BundleRule[];
export function scanText(file: string, text: string, rules: readonly BundleRule[]): Finding[];
export function isConfigFile(relativePath: string): boolean;
export function applyAllowlist(
  findings: readonly Finding[],
  allowlist: readonly AllowlistEntry[],
): Finding[];
export function isFixtureFile(path: string): boolean;
