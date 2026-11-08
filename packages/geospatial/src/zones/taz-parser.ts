import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { GeoValidationError } from '../errors.js';

export interface ParsedTazZone {
  sourceEdgeIds: string[];
  sinkEdgeIds: string[];
}

const ATTR = '@_';
const ARRAY_TAGS = new Set(['taz', 'tazSource', 'tazSink']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: ATTR,
  parseAttributeValue: false,
  parseTagValue: false,
  ignoreDeclaration: true,
  processEntities: true,
  isArray: (tagName) => ARRAY_TAGS.has(tagName),
});

function fail(message: string, path = ''): never {
  throw new GeoValidationError(message, path);
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (value === '' || value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) fail('Unexpected content in TAZ file.', path);
  return value as Record<string, unknown>;
}

/** Rejects any child key that is not an attribute or one of `allowed`. */
function checkKeys(node: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(node)) {
    if (key.startsWith(ATTR)) {
      if (key !== `${ATTR}id` && key !== `${ATTR}weight`) fail(`Unknown attribute "${key.slice(2)}".`, path);
    } else if (key === '#text') {
      fail('Unexpected text in TAZ file.', path);
    } else if (!allowed.includes(key)) {
      fail(`Unknown element "${key}".`, path);
    }
  }
}

function requireId(node: Record<string, unknown>, path: string): string {
  const id = node[`${ATTR}id`];
  if (typeof id !== 'string' || id === '') fail('Missing id attribute.', path);
  return id;
}

/**
 * Parses a SUMO TAZ additional file written by `writeTaz` (Requirements 26.19, 26.34).
 * DOCTYPE declarations are rejected, so only the five predefined entities and
 * numeric character references are decoded. Unknown elements and duplicate `taz`
 * IDs throw `GeoValidationError`.
 */
export function parseTaz(xml: string): Map<string, ParsedTazZone> {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) fail('DOCTYPE declarations are not allowed in TAZ files.');

  // fast-xml-parser is lenient; require well-formed XML before parsing.
  // XMLValidator is deprecated in favour of the separate fast-xml-validator package, which is
  // not a workspace dependency; adding one needs a shared lockfile change outside this task.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  if (XMLValidator.validate(xml) !== true) fail('TAZ file is not well-formed XML.');

  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return fail('TAZ file is not well-formed XML.');
  }

  const rootKeys = Object.keys(doc);
  if (rootKeys.length !== 1 || rootKeys[0] !== 'additional') {
    fail('TAZ file must have a single "additional" root element.');
  }
  const root = asRecord(doc['additional'], 'additional');
  checkKeys(root, ['taz'], 'additional');

  const result = new Map<string, ParsedTazZone>();
  const tazList = (root['taz'] ?? []) as unknown[];
  tazList.forEach((rawTaz, index) => {
    const path = `additional.taz[${String(index)}]`;
    const taz = asRecord(rawTaz, path);
    checkKeys(taz, ['tazSource', 'tazSink'], path);
    const zoneId = requireId(taz, path);
    if (result.has(zoneId)) fail(`Duplicate taz id "${zoneId}".`, path);

    const collect = (tag: 'tazSource' | 'tazSink'): string[] =>
      ((taz[tag] ?? []) as unknown[]).map((raw, i) => {
        const childPath = `${path}.${tag}[${String(i)}]`;
        const child = asRecord(raw, childPath);
        checkKeys(child, [], childPath);
        return requireId(child, childPath);
      });

    result.set(zoneId, { sourceEdgeIds: collect('tazSource'), sinkEdgeIds: collect('tazSink') });
  });
  return result;
}
