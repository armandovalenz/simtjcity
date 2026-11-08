import type { ValidatedZone } from './zone-validator.js';

/** The only Zone fields the TAZ file carries. */
export type TazZone = Pick<ValidatedZone, 'zoneId' | 'sourceEdgeIds' | 'sinkEdgeIds'>;

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Code-unit order, independent of locale. */
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Serializes zones to a SUMO TAZ additional file (Requirements 26.19, 26.34).
 * Pure and deterministic: zones, source edges and sink edges are sorted in
 * code-unit order, and the output holds no shape, comment, timestamp, host or path.
 */
export function writeTaz(zones: readonly TazZone[]): string {
  const parts: string[] = ['<?xml version="1.0" encoding="UTF-8"?>\n<additional>\n'];
  const sorted = [...zones].sort((a, b) => compareCodeUnits(a.zoneId, b.zoneId));
  for (const zone of sorted) {
    parts.push(`    <taz id="${escapeAttribute(zone.zoneId)}">\n`);
    for (const id of [...zone.sourceEdgeIds].sort(compareCodeUnits)) {
      parts.push(`        <tazSource id="${escapeAttribute(id)}" weight="1"/>\n`);
    }
    for (const id of [...zone.sinkEdgeIds].sort(compareCodeUnits)) {
      parts.push(`        <tazSink id="${escapeAttribute(id)}" weight="1"/>\n`);
    }
    parts.push('    </taz>\n');
  }
  parts.push('</additional>\n');
  return parts.join('');
}
