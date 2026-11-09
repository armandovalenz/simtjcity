// Build scan rules (design "Build checks"; Requirements 8.2, 13.4, 13.5, 16.3). Pure: no file or
// process access, so the property test can run it on generated text.
//
// The client-secret pattern is written with a one-letter class (`client_[s]ecret`) so that this
// file does not match its own rule when `scan-secrets.mjs` scans it.

/** @typedef {'COGNITO_POOL_ID'|'COGNITO_CLIENT_ID'|'COGNITO_DOMAIN'|'API_URL'|'IOT_ENDPOINT'|'TILE_KEY'|'AWS_ACCOUNT_ID'|'AWS_REGION'|'AWS_ACCESS_KEY'|'CLIENT_SECRET'|'SESSION_HOOK'|'TEST_BUILD_FLAG'|'SERVICE_WORKER'|'CACHE_STORAGE'|'CONFIG_FILE'} BundleRule */

/** Rules that match text. `CONFIG_FILE` is a file-name rule, see `isConfigFile`. */
export const TEXT_PATTERNS = Object.freeze({
  COGNITO_POOL_ID: /[a-z]{2}-[a-z]+-\d_[A-Za-z0-9]{9}/g,
  COGNITO_CLIENT_ID: /["'`][a-z0-9]{26}["'`]/g,
  COGNITO_DOMAIN: /[a-z0-9-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com/g,
  API_URL: /[a-z0-9]+\.execute-api\.[a-z0-9-]+\.amazonaws\.com/g,
  IOT_ENDPOINT: /[a-z0-9]+-ats\.iot\.[a-z0-9-]+\.amazonaws\.com/g,
  TILE_KEY:
    /api\.maptiler\.com[^"'\s]*[?&]key=[A-Za-z0-9]{16,}|tileApiKey["']?\s*[:=]\s*["'][A-Za-z0-9]{16,}/g,
  AWS_ACCOUNT_ID: /["'`]\d{12}["'`]/g,
  AWS_REGION:
    /\b(?:us|eu|ap|sa|ca|me|af|il|mx)-(?:east|west|north|south|central|northeast|southeast|northwest)-\d\b/g,
  AWS_ACCESS_KEY: /(?:AKIA|ASIA)[A-Z0-9]{16}/g,
  CLIENT_SECRET: /client_[s]ecret/g,
  SESSION_HOOK: /__simtjSessionHook|installSessionHook/g,
  TEST_BUILD_FLAG:
    /(?:__)?SIMTJ_TEST_BUILD(?:__)?|(?:__)?SIMTJ_E2E_CLIENT_ID(?:__)?/g,
  SERVICE_WORKER: /serviceWorker\.register/g,
  CACHE_STORAGE: /caches\.open/g,
});

export const ALL_RULES = Object.freeze([...Object.keys(TEXT_PATTERNS), 'CONFIG_FILE']);

/** Rules of `pnpm build` and `pnpm lint` source scan (8.2). */
export const SECRET_RULES = Object.freeze(['TILE_KEY', 'AWS_ACCESS_KEY', 'CLIENT_SECRET']);

/** Rules that `build:test` skips, because the test build installs the session hook (16.4). */
export const TEST_BUILD_ONLY_RULES = Object.freeze(['SESSION_HOOK', 'TEST_BUILD_FLAG']);

/**
 * @param {string} file
 * @param {string} text
 * @param {readonly BundleRule[]} rules
 * @returns {{ file: string, rule: BundleRule, offset: number }[]} sorted by offset, then rule
 */
export function scanText(file, text, rules) {
  const findings = [];
  for (const rule of rules) {
    const source = TEXT_PATTERNS[rule];
    if (source === undefined) continue; // CONFIG_FILE has no text form
    const pattern = new RegExp(source.source, source.flags);
    for (const match of text.matchAll(pattern)) {
      findings.push({ file, rule, offset: match.index });
    }
  }
  return findings.sort((a, b) => a.offset - b.offset || a.rule.localeCompare(b.rule));
}

/** `dist/config.json` must never exist (13.4). `relativePath` is relative to the build directory. */
export function isConfigFile(relativePath) {
  return relativePath.replaceAll('\\', '/') === 'config.json';
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*');
  return new RegExp(`^${escaped}$`);
}

/**
 * Removes reviewed false positives. An entry is `{ rule, file, offset?, reason }`. `file` is a path
 * relative to the scanned directory and may use `*` inside one segment. Without `offset` it covers
 * every finding of that rule in the file. An entry without a reason is ignored.
 * @param {{ file: string, rule: string, offset: number }[]} findings
 * @param {readonly { rule: string, file: string, offset?: number, reason?: string }[]} allowlist
 */
export function applyAllowlist(findings, allowlist) {
  const usable = allowlist.filter((e) => typeof e.reason === 'string' && e.reason.trim() !== '');
  return findings.filter(
    (f) =>
      !usable.some(
        (e) =>
          e.rule === f.rule &&
          globToRegExp(e.file).test(f.file.replaceAll('\\', '/')) &&
          (e.offset === undefined || e.offset === f.offset),
      ),
  );
}

/** True for a source file the secret scan must skip: `*.fixture.*` holds synthetic keys. */
export function isFixtureFile(path) {
  return /\.fixture\.[^/\\]+$/.test(path);
}
