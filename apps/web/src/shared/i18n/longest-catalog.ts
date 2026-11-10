// Layout-test catalog (Requirement 15.19): for each key, the longer value by grapheme count.
import type { Catalog, Locale } from './locale';

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function graphemeCount(value: string): number {
  return Array.from(segmenter.segment(value)).length;
}

/** Pure. `en-US` wins a tie. Keys are the union of both locales (equal sets in practice). */
export function buildLongestCatalog(catalogs: Readonly<Record<Locale, Catalog>>): Catalog {
  const out: Record<string, Record<string, string>> = {};
  const namespaces = new Set([
    ...Object.keys(catalogs['en-US']),
    ...Object.keys(catalogs['es-MX']),
  ]);
  for (const ns of namespaces) {
    const en = catalogs['en-US'][ns] ?? {};
    const es = catalogs['es-MX'][ns] ?? {};
    const section: Record<string, string> = {};
    for (const key of new Set([...Object.keys(en), ...Object.keys(es)])) {
      const a = en[key];
      const b = es[key];
      if (a === undefined) section[key] = b ?? '';
      else if (b === undefined) section[key] = a;
      else section[key] = graphemeCount(b) > graphemeCount(a) ? b : a;
    }
    out[ns] = section;
  }
  return out;
}
