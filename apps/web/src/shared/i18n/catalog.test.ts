import { describe, expect, it } from 'vitest';
import { checkCatalogs, SHIPPED_CATALOG_RULES } from './catalog-check';
import enUS from './en-US.json';
import esMX from './es-MX.json';
import { FEATURE_NAMESPACES, SHELL_NAMESPACES } from './locale';

describe('shipped Message_Catalog files', () => {
  it('have no defects', () => {
    const defects = checkCatalogs({ 'en-US': enUS, 'es-MX': esMX }, SHIPPED_CATALOG_RULES);
    const report = defects.map((d) => `${d.kind} ${d.locale} ${d.key} ${d.detail ?? ''}`.trim());
    expect(report).toEqual([]);
  });

  it('lists the evaluation namespace with the feature namespaces', () => {
    expect(FEATURE_NAMESPACES).toContain('evaluation');
  });

  it('holds every shell and feature namespace in both files', () => {
    for (const ns of [...SHELL_NAMESPACES, ...FEATURE_NAMESPACES]) {
      expect(Object.keys(enUS)).toContain(ns);
      expect(Object.keys(esMX)).toContain(ns);
    }
  });

  it('keeps the approved truthfulness labels', () => {
    expect(enUS.labels.syntheticDemand).toBe('SYNTHETIC DEMAND');
    expect(esMX.labels.syntheticDemand).toBe('DEMANDA SINTÉTICA');
    expect(esMX.labels.replay).toBe('REPETICIÓN');
    expect(esMX.labels.live).toBe('EN VIVO');
  });
});

describe('checkCatalogs', () => {
  const rules = {
    ...SHIPPED_CATALOG_RULES,
    requiredKeys: [],
    requiredValues: { 'en-US': {}, 'es-MX': {} },
  };
  const base = { a: { x: 'One {n}' } };

  it('reports a missing key with its kind, locale and key', () => {
    const defects = checkCatalogs(
      { 'en-US': { a: { x: 'One', y: 'Two' } }, 'es-MX': { a: { x: 'Uno' } } },
      { ...rules, namespaces: ['a'] },
    );
    expect(defects).toEqual([{ kind: 'MISSING_KEY', locale: 'es-MX', key: 'a.y' }]);
  });

  it('reports an empty value and a placeholder mismatch', () => {
    const defects = checkCatalogs(
      { 'en-US': { a: { x: 'One {n}', y: 'Two' } }, 'es-MX': { a: { x: 'Uno {m}', y: '  ' } } },
      { ...rules, namespaces: ['a'] },
    );
    expect(defects).toContainEqual({ kind: 'PLACEHOLDER_MISMATCH', locale: 'es-MX', key: 'a.x' });
    expect(defects).toContainEqual({ kind: 'EMPTY_VALUE', locale: 'es-MX', key: 'a.y' });
  });

  it('reports "edge" and "junction" as whole words only', () => {
    const defects = checkCatalogs(
      {
        'en-US': { a: { x: 'The edge', y: 'knowledge' } },
        'es-MX': { a: { x: 'Un junction', y: 'borde' } },
      },
      { ...rules, namespaces: ['a'] },
    );
    expect(defects.map((d) => `${d.kind}:${d.locale}:${d.key}`).sort()).toEqual([
      'NETWORK_TERM:en-US:a.x',
      'NETWORK_TERM:es-MX:a.x',
    ]);
  });

  it('accepts a minimal valid pair', () => {
    expect(
      checkCatalogs(
        { 'en-US': base, 'es-MX': { a: { x: 'Uno {n}' } } },
        { ...rules, namespaces: ['a'] },
      ),
    ).toEqual([]);
  });
});
