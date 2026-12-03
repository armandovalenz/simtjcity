// Supported locales, namespaces and the pure initial-locale choice (Requirement 15.1, 15.6, 15.7).

export const SUPPORTED_LOCALES = ['es-MX', 'en-US'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'es-MX';
export const LOCALE_STORAGE_KEY = 'simtj.locale';

export const SHELL_NAMESPACES = [
  'common',
  'auth',
  'nav',
  'titles',
  'labels',
  'errors',
  'fieldErrors',
  'roles',
  'permissions',
  'projects',
  'members',
  'users',
  'map',
  'a11y',
  'config',
  'locale',
  'about',
  'helper',
  'tour',
] as const;

/** `evaluation` is shell-owned (15.21); the others are filled by their Feature_Module owners. */
export const FEATURE_NAMESPACES = [
  'editor',
  'playback',
  'realtime',
  'comparison',
  'evaluation',
] as const;

export function isSupportedLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * Saved preference if it is exactly a Supported_Locale; otherwise the first browser language
 * whose primary subtag is `es` or `en`; otherwise `es-MX` (15.7).
 */
export function selectInitialLocale(saved: string | null, languages: readonly string[]): Locale {
  if (isSupportedLocale(saved)) return saved;
  for (const tag of languages) {
    const primary = (tag.split(/[-_]/)[0] ?? '').toLowerCase();
    if (primary === 'es') return 'es-MX';
    if (primary === 'en') return 'en-US';
  }
  return DEFAULT_LOCALE;
}

/** `{ namespace: { key: value } }`. A key may contain dots (`goals.reduce_stops`). */
export type Catalog = Readonly<Record<string, Readonly<Record<string, string>>>>;
