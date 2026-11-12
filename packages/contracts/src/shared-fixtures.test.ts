// Shared cross-language fixtures that are not Contract documents (DC-34): the banned wording
// list (ai-planning-agent A-14, ai-evaluation-agent X-08) and the ED-1 twin-pair cases
// (2d-editor ED-1, ai-planning-agent G-12). The Python twin is `test_shared_fixtures.py`.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTRACT_FIXTURES_DIR } from './fixtures-path.js';
import { parseContract } from './validate.js';

function readJson(...segments: string[]): unknown {
  return JSON.parse(readFileSync(join(CONTRACT_FIXTURES_DIR, ...segments), 'utf8'));
}

describe('Feature: data-contracts, shared fixtures (DC-34)', () => {
  it('wording/banned-wording.json holds exactly the en-US and es-MX lists of non-empty, unique phrases', () => {
    const list = readJson('wording', 'banned-wording.json') as Record<string, unknown>;
    expect(Object.keys(list).sort()).toEqual(['en-US', 'es-MX']);
    for (const locale of ['en-US', 'es-MX']) {
      const phrases = list[locale] as string[];
      expect(phrases.length).toBeGreaterThan(0);
      for (const phrase of phrases) expect(phrase.trim()).toBe(phrase);
      expect(phrases.every((p) => p.length > 0)).toBe(true);
      expect(new Set(phrases.map((p) => p.toLowerCase())).size).toBe(phrases.length);
    }
  });

  it('wording/winner-wording.json holds the six en-US and six es-MX ranking phrases (DC-40, R-EV-2)', () => {
    const list = readJson('wording', 'winner-wording.json') as Record<string, string[]>;
    expect(Object.keys(list).sort()).toEqual(['en-US', 'es-MX']);
    expect(list['en-US']).toEqual([
      'winner',
      'wins',
      'best candidate',
      'outperforms',
      'is better than',
      'is worse than',
    ]);
    expect(list['es-MX']).toEqual([
      'ganador',
      'gana',
      'mejor candidato',
      'supera',
      'es mejor que',
      'es peor que',
    ]);
  });

  it('network/ed1-twin-pairs.json: the index parses and `expected` follows the ED-1 rule', () => {
    interface Edge {
      edgeId: string;
      fromJunctionId: string;
      toJunctionId: string;
    }
    interface Expected {
      edgeId: string;
      canonicalEdgeId: string;
      twinEdgeId: string | null;
      baseDirection: string;
    }
    const doc = readJson('network', 'ed1-twin-pairs.json') as {
      networkIdIndex: { edgeIds: string[]; junctionIds: string[] };
      edges: Edge[];
      expected: Expected[];
    };
    expect(parseContract('NetworkIdIndex', doc.networkIdIndex).ok).toBe(true);
    expect(doc.edges.map((e) => e.edgeId)).toEqual(doc.networkIdIndex.edgeIds);
    for (const e of doc.edges) {
      expect(doc.networkIdIndex.junctionIds).toContain(e.fromJunctionId);
      expect(doc.networkIdIndex.junctionIds).toContain(e.toJunctionId);
    }

    // The ED-1 rule, derived here independently of the fixture's `expected`.
    const dashes = (id: string): number => id.length - id.replace(/^-+/, '').length;
    const byId = new Map(doc.edges.map((e) => [e.edgeId, e]));
    const ordered = [...doc.edges].sort(
      (a, b) => dashes(a.edgeId) - dashes(b.edgeId) || (a.edgeId < b.edgeId ? -1 : 1),
    );
    const twinOf = new Map<string, string>();
    for (const edge of ordered) {
      if (twinOf.has(edge.edgeId)) continue;
      const other = byId.get(`-${edge.edgeId}`);
      if (other === undefined || twinOf.has(other.edgeId)) continue;
      if (other.fromJunctionId === edge.toJunctionId && other.toJunctionId === edge.fromJunctionId) {
        twinOf.set(edge.edgeId, other.edgeId);
        twinOf.set(other.edgeId, edge.edgeId);
      }
    }
    const derived: Expected[] = doc.edges.map((e) => {
      const twin = twinOf.get(e.edgeId) ?? null;
      return {
        edgeId: e.edgeId,
        canonicalEdgeId: twin !== null && e.edgeId === `-${twin}` ? twin : e.edgeId,
        twinEdgeId: twin,
        baseDirection: twin === null ? 'ONE_WAY_FORWARD' : 'TWO_WAY',
      };
    });
    expect(doc.expected).toEqual(derived);
    // The fixture exercises every case the design names.
    expect(derived.some((e) => e.twinEdgeId !== null && e.edgeId.includes('#'))).toBe(true);
    expect(derived.some((e) => e.twinEdgeId === null && e.edgeId.startsWith('-'))).toBe(true);
  });

  it('idempotency/request-hash.json: every case hashes to expectedRequestHash (DC-39)', () => {
    // The reference formula of services/api/src/idempotency/gate.ts `requestHash`, restated here
    // because this package cannot import a service. Planning's Python twin proves the same file.
    const reference = (routeKey: string, pathParams: Record<string, string>, body: Buffer): string => {
      const params = Object.entries(pathParams).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return createHash('sha256')
        .update(JSON.stringify([routeKey, params]), 'utf8')
        .update('\n')
        .update(body)
        .digest('hex');
    };
    const doc = readJson('idempotency', 'request-hash.json') as {
      cases: {
        name: string;
        routeKey: string;
        pathParams: Record<string, string>;
        bodyBase64: string;
        expectedRequestHash: string;
      }[];
    };
    expect(doc.cases.length).toBeGreaterThanOrEqual(8);
    expect(new Set(doc.cases.map((c) => c.name)).size).toBe(doc.cases.length);
    expect(new Set(doc.cases.map((c) => c.expectedRequestHash)).size).toBe(doc.cases.length);
    for (const c of doc.cases) {
      expect(c.expectedRequestHash, c.name).toMatch(/^[0-9a-f]{64}$/);
      expect(reference(c.routeKey, c.pathParams, Buffer.from(c.bodyBase64, 'base64')), c.name).toBe(
        c.expectedRequestHash,
      );
    }
  });
});
