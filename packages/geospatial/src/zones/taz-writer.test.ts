// Task 4.9: unit tests for the TAZ writer and parser.
import { describe, expect, it } from 'vitest';
import { GeoValidationError } from '../errors.js';
import { parseTaz } from './taz-parser.js';
import { writeTaz } from './taz-writer.js';

const EXPECTED_TWO_ZONES = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<additional>',
  '    <taz id="zone-a">',
  '        <tazSource id="e1" weight="1"/>',
  '        <tazSource id="e2" weight="1"/>',
  '        <tazSink id="e1" weight="1"/>',
  '        <tazSink id="e3" weight="1"/>',
  '    </taz>',
  '    <taz id="zone-b">',
  '        <tazSource id="g1" weight="1"/>',
  '        <tazSink id="g1" weight="1"/>',
  '    </taz>',
  '</additional>',
  '',
].join('\n');

// Deliberately unsorted: the writer owns the ordering.
const TWO_ZONES = [
  { zoneId: 'zone-b', sourceEdgeIds: ['g1'], sinkEdgeIds: ['g1'] },
  { zoneId: 'zone-a', sourceEdgeIds: ['e2', 'e1'], sinkEdgeIds: ['e3', 'e1'] },
];

const wrap = (body: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<additional>\n${body}</additional>\n`;

function expectRejected(xml: string): GeoValidationError {
  try {
    parseTaz(xml);
  } catch (error) {
    expect(error).toBeInstanceOf(GeoValidationError);
    return error as GeoValidationError;
  }
  throw new Error('parseTaz did not throw');
}

describe('writeTaz', () => {
  it('writes a two-zone set byte for byte (Validates: Requirements 26.19)', () => {
    expect(writeTaz(TWO_ZONES)).toBe(EXPECTED_TWO_ZONES);
  });

  it('writes only the empty document for no zones', () => {
    expect(writeTaz([])).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<additional>\n</additional>\n');
  });

  it('escapes the five XML special characters in attribute values', () => {
    const xml = writeTaz([{ zoneId: `a&<>"'`, sourceEdgeIds: [`e&1`], sinkEdgeIds: [] }]);
    expect(xml).toContain('<taz id="a&amp;&lt;&gt;&quot;&apos;">');
    expect(xml).toContain('<tazSource id="e&amp;1" weight="1"/>');
  });

  it('sorts in code-unit order, not locale order', () => {
    const xml = writeTaz([
      { zoneId: 'a', sourceEdgeIds: [], sinkEdgeIds: [] },
      { zoneId: 'B', sourceEdgeIds: [], sinkEdgeIds: [] },
    ]);
    expect(xml.indexOf('id="B"')).toBeLessThan(xml.indexOf('id="a"'));
  });
});

describe('parseTaz', () => {
  it('reads back what writeTaz wrote, with sorted edge lists (Validates: Requirements 26.19)', () => {
    const parsed = parseTaz(EXPECTED_TWO_ZONES);
    expect([...parsed.keys()]).toEqual(['zone-a', 'zone-b']);
    expect(parsed.get('zone-a')).toEqual({ sourceEdgeIds: ['e1', 'e2'], sinkEdgeIds: ['e1', 'e3'] });
    expect(parsed.get('zone-b')).toEqual({ sourceEdgeIds: ['g1'], sinkEdgeIds: ['g1'] });
  });

  it('decodes the five escapes', () => {
    const id = `a&<>"'`;
    const parsed = parseTaz(writeTaz([{ zoneId: id, sourceEdgeIds: [id], sinkEdgeIds: [] }]));
    expect(parsed.get(id)).toEqual({ sourceEdgeIds: [id], sinkEdgeIds: [] });
  });

  it('rejects a DOCTYPE declaration', () => {
    const xml = `<?xml version="1.0"?>\n<!DOCTYPE additional [<!ENTITY x "y">]>\n<additional>\n    <taz id="&x;"/>\n</additional>\n`;
    expect(expectRejected(xml).message).toMatch(/DOCTYPE/);
  });

  it('rejects an unknown element', () => {
    const error = expectRejected(wrap('    <taz id="z">\n        <tazShape id="e"/>\n    </taz>\n'));
    expect(error.message).toContain('tazShape');
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(expectRejected(wrap('    <route id="r"/>\n')).message).toContain('route');
  });

  it('rejects a duplicate taz id', () => {
    const error = expectRejected(
      wrap('    <taz id="z">\n    </taz>\n    <taz id="z">\n    </taz>\n'),
    );
    expect(error.message).toContain('Duplicate');
    expect(error.path).toBe('additional.taz[1]');
  });

  it('rejects a wrong root element', () => {
    expectRejected('<other/>');
  });

  it('rejects a mismatched closing tag as malformed XML', () => {
    const error = expectRejected('<additional><taz id="z"></additional>');
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toMatch(/well-formed/);
  });

  it('rejects an unclosed element as malformed XML', () => {
    const error = expectRejected('<additional>\n    <taz id="z">\n');
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toMatch(/well-formed/);
  });

  it('rejects a truncated document as malformed XML', () => {
    const error = expectRejected(EXPECTED_TWO_ZONES.slice(0, EXPECTED_TWO_ZONES.length - 20));
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toMatch(/well-formed/);
  });
});
