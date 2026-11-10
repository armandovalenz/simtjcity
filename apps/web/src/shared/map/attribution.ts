// Attribution composition (Requirement 8.4). Pure.
import type { MessageKey } from '../i18n/i18n';

export interface AttributionSegment {
  textKey?: MessageKey;
  text?: string;
  href?: string;
}

export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

const OSM_CREDIT = /(?:©|&copy;|\(c\))?\s*OpenStreetMap(?:\s+contributors)?/gi;
const MARKUP = /<[^>]*>/g;
const EDGE_SEPARATORS = /^[\s|,;·\-–—]+|[\s|,;·\-–—]+$/g;

/**
 * The first segment is the OpenStreetMap credit, linked to its copyright page. The second, when
 * present, is `tileAttribution` as text, with any repeated OpenStreetMap credit and markup
 * removed so the credit appears once.
 */
export function composeAttribution(tileAttribution: string): AttributionSegment[] {
  const osm: AttributionSegment = { textKey: 'map.osmCredit', href: OSM_COPYRIGHT_URL };
  const rest = tileAttribution
    .replace(MARKUP, ' ')
    .replace(OSM_CREDIT, ' ')
    .replace(/\s+/g, ' ')
    .replace(EDGE_SEPARATORS, '');
  return rest === '' ? [osm] : [osm, { text: rest }];
}
