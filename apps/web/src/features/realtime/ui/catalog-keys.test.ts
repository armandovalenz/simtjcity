import { describe, expect, it } from 'vitest';
import enUS from '../../../shared/i18n/en-US.json';
import esMX from '../../../shared/i18n/es-MX.json';
import { REALTIME_CATALOG_KEYS } from './catalog-keys';

type Catalog = Record<string, Record<string, string>>;
const lookup = (catalog: Catalog, fullKey: string): string | undefined => {
  const dot = fullKey.indexOf('.');
  return catalog[fullKey.slice(0, dot)]?.[fullKey.slice(dot + 1)];
};
const placeholders = (v: string): string[] => [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '');

describe('REALTIME_CATALOG_KEYS (task 11.1)', () => {
  it('lists 9 statuses and 7 failure categories', () => {
    expect(REALTIME_CATALOG_KEYS.filter((k) => k.startsWith('realtime.status.'))).toHaveLength(9);
    expect(REALTIME_CATALOG_KEYS.filter((k) => k.startsWith('realtime.failure.'))).toHaveLength(7);
  });
  it.each(REALTIME_CATALOG_KEYS)('%s has a non-empty value in both catalogs', (key) => {
    const en = lookup(enUS, key);
    const es = lookup(esMX, key);
    expect(en?.trim().length ?? 0).toBeGreaterThan(0);
    expect(es?.trim().length ?? 0).toBeGreaterThan(0);
    expect(placeholders(es ?? '').sort()).toEqual(placeholders(en ?? '').sort());
  });
  it('carries the requirement texts for the new keys in en-US', () => {
    const en = enUS;
    expect(lookup(en, 'realtime.connection.reconnectingAttempt')).toBe(
      'Reconnecting (attempt {n} of 10)',
    );
    expect(lookup(en, 'realtime.lastKnownNotLive')).toBe('Last known status, not live');
    expect(lookup(en, 'realtime.staleNoUpdates')).toBe('No live updates for 30 seconds');
  });
});
