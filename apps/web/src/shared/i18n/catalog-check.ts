// Pure Message_Catalog checks (Requirements 6.3, 15.1 to 15.3, 15.6, 15.15, 15.18, 15.21, 17.14,
// 20.13). `en-US` is the reference locale: a key only in `en-US` is reported as MISSING_KEY for
// `es-MX`, and a key only in `es-MX` as EXTRA_KEY for `es-MX`.
import { ERROR_CODES, PERMISSIONS, PERMISSION_KIND } from '@simtj/contracts';
import { BANNED_WORDING, findBannedPhrases } from './banned-wording';
import { EVALUATION_KEYS } from './evaluation-keys';
import {
  FEATURE_NAMESPACES,
  SHELL_NAMESPACES,
  SUPPORTED_LOCALES,
  type Catalog,
  type Locale,
} from './locale';

export interface CatalogDefect {
  kind:
    | 'MISSING_KEY'
    | 'EXTRA_KEY'
    | 'EMPTY_VALUE'
    | 'PLACEHOLDER_MISMATCH'
    | 'BANNED_WORDING'
    | 'NETWORK_TERM'
    | 'MISSING_NAMESPACE'
    | 'LABEL_VALUE';
  locale: Locale;
  key: string;
  detail?: string;
}

export interface CatalogRules {
  /** Every namespace that must exist in both locales. */
  readonly namespaces: readonly string[];
  /** Full keys (`ns.key`) that must exist in both locales. */
  readonly requiredKeys: readonly string[];
  /** Full keys whose value must equal the given text, per locale. */
  readonly requiredValues: Readonly<Record<Locale, Readonly<Record<string, string>>>>;
  readonly bannedWording: Readonly<Record<Locale, readonly string[]>>;
}

const REFERENCE: Locale = 'en-US';
const OTHER: Locale = 'es-MX';
const NETWORK_TERM = /\b(edges?|junctions?)\b/i;

const LABEL_VALUES: Readonly<Record<Locale, Readonly<Record<string, string>>>> = {
  'en-US': {
    'labels.syntheticDemand': 'SYNTHETIC DEMAND',
    'labels.simulated': 'SIMULATED',
    'labels.live': 'LIVE',
    'labels.replay': 'REPLAY',
    'labels.precomputed': 'PRECOMPUTED',
  },
  'es-MX': {
    'labels.syntheticDemand': 'DEMANDA SINTÉTICA',
    'labels.simulated': 'SIMULADO',
    'labels.live': 'EN VIVO',
    'labels.replay': 'REPETICIÓN',
    'labels.precomputed': 'PRECALCULADO',
  },
};

const REALTIME_VALUES: Readonly<Record<Locale, Readonly<Record<string, string>>>> = {
  'en-US': {
    'realtime.openReplay': 'Open replay',
    'realtime.liveNotConnected': "Live updates aren't connected.",
  },
  'es-MX': {
    'realtime.openReplay': 'Abrir repetición',
    'realtime.liveNotConnected': 'Las actualizaciones en vivo no están conectadas.',
  },
};

const REQUEST_NOT_ALLOWED: Readonly<Record<Locale, string>> = {
  'en-US': "Your role can't request AI evaluations.",
  'es-MX': 'Tu rol no puede solicitar evaluaciones de IA.',
};

const WRITE_PERMISSIONS = PERMISSIONS.filter((p) => PERMISSION_KIND[p] === 'WRITE');

/** The rules the shipped catalogs must satisfy. */
export const SHIPPED_CATALOG_RULES: CatalogRules = {
  namespaces: [...SHELL_NAMESPACES, ...FEATURE_NAMESPACES],
  requiredKeys: [
    ...Object.keys(LABEL_VALUES[REFERENCE]),
    ...WRITE_PERMISSIONS.map((p) => `permissions.${p}`),
    ...ERROR_CODES.map((c) => `errors.${c}`),
    'errors.unknown',
    'errors.reference',
    ...Object.keys(REALTIME_VALUES[REFERENCE]),
    ...EVALUATION_KEYS.map((k) => `evaluation.${k}`),
  ],
  requiredValues: {
    'en-US': {
      ...LABEL_VALUES['en-US'],
      ...REALTIME_VALUES['en-US'],
      'evaluation.requestNotAllowed': REQUEST_NOT_ALLOWED['en-US'],
    },
    'es-MX': {
      ...LABEL_VALUES['es-MX'],
      ...REALTIME_VALUES['es-MX'],
      'evaluation.requestNotAllowed': REQUEST_NOT_ALLOWED['es-MX'],
    },
  },
  bannedWording: BANNED_WORDING,
};

function placeholders(value: string): string[] {
  return [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? ''))].sort();
}

function entries(catalog: Catalog, ns: string): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const section = catalog[ns];
  if (section !== undefined) for (const [k, v] of Object.entries(section)) out.set(k, v);
  return out;
}

export function checkCatalogs(
  catalogs: Readonly<Record<Locale, Catalog>>,
  rules: CatalogRules,
): CatalogDefect[] {
  const defects: CatalogDefect[] = [];
  const seen = new Set<string>();
  const push = (d: CatalogDefect): void => {
    const id = `${d.kind}|${d.locale}|${d.key}`;
    if (seen.has(id)) return;
    seen.add(id);
    defects.push(d);
  };

  const flat: Record<Locale, Map<string, unknown>> = { 'en-US': new Map(), 'es-MX': new Map() };
  const hasNs: Record<Locale, Set<string>> = { 'en-US': new Set(), 'es-MX': new Set() };

  // Namespaces: required ones must exist in both locales.
  for (const locale of SUPPORTED_LOCALES) {
    for (const ns of rules.namespaces) {
      if (Object.hasOwn(catalogs[locale], ns)) hasNs[locale].add(ns);
      else push({ kind: 'MISSING_NAMESPACE', locale, key: ns });
    }
    for (const ns of Object.keys(catalogs[locale])) hasNs[locale].add(ns);
    for (const ns of hasNs[locale]) {
      for (const [k, v] of entries(catalogs[locale], ns)) flat[locale].set(`${ns}.${k}`, v);
    }
  }

  // Key parity. A namespace missing in one locale is reported once as MISSING_NAMESPACE only.
  const bothHave = (ns: string): boolean => hasNs[REFERENCE].has(ns) && hasNs[OTHER].has(ns);
  const nsOf = (fullKey: string): string => fullKey.slice(0, fullKey.indexOf('.'));
  for (const key of flat[REFERENCE].keys()) {
    if (bothHave(nsOf(key)) && !flat[OTHER].has(key))
      push({ kind: 'MISSING_KEY', locale: OTHER, key });
  }
  for (const key of flat[OTHER].keys()) {
    if (bothHave(nsOf(key)) && !flat[REFERENCE].has(key))
      push({ kind: 'EXTRA_KEY', locale: OTHER, key });
  }

  // Required keys.
  for (const key of rules.requiredKeys) {
    for (const locale of SUPPORTED_LOCALES) {
      if (hasNs[locale].has(nsOf(key)) && !flat[locale].has(key)) {
        push({ kind: 'MISSING_KEY', locale, key });
      }
    }
  }

  // Per-value checks.
  for (const locale of SUPPORTED_LOCALES) {
    for (const [key, value] of flat[locale]) {
      if (typeof value !== 'string' || value.trim() === '') {
        push({ kind: 'EMPTY_VALUE', locale, key });
        continue;
      }
      const banned = findBannedPhrases(value, rules.bannedWording[locale]);
      if (banned.length > 0)
        push({ kind: 'BANNED_WORDING', locale, key, detail: banned.join(', ') });
      const term = NETWORK_TERM.exec(value);
      if (term !== null) push({ kind: 'NETWORK_TERM', locale, key, detail: term[0] });
    }
    for (const [key, expected] of Object.entries(rules.requiredValues[locale])) {
      const value = flat[locale].get(key);
      if (typeof value === 'string' && value !== expected) {
        push({ kind: 'LABEL_VALUE', locale, key, detail: expected });
      }
    }
  }

  // Placeholder sets must match per key.
  for (const [key, ref] of flat[REFERENCE]) {
    const other = flat[OTHER].get(key);
    if (typeof ref !== 'string' || typeof other !== 'string') continue;
    if (ref.trim() === '' || other.trim() === '') continue;
    if (placeholders(ref).join(',') !== placeholders(other).join(',')) {
      push({ kind: 'PLACEHOLDER_MISMATCH', locale: OTHER, key });
    }
  }

  return defects;
}
