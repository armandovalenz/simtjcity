// Requirement 26.1 and 26.2: the `networkGeometry` artifact is size-checked before JSON.parse,
// parsed against the NetworkGeometry contract, and a missing object is an absent artifact (an
// older revision), not a failure.
import { MAX_NETWORK_GEOMETRY_BYTES } from '@simtj/contracts';
import { describe, expect, it, vi } from 'vitest';
import { smallGeometry } from '../testing/geometry';
import { createEffectRunner, type RunnerDeps } from './effect-runner';
import type { EditorEvent } from './events';

const CORRELATION = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function fetchGeometry(
  response: Response,
): Promise<{ events: EditorEvent[]; logged: Array<Record<string, unknown>> }> {
  const logged: Array<Record<string, unknown>> = [];
  const events: EditorEvent[] = [];
  const deps = {
    fetchFn: vi.fn(() => Promise.resolve(response)),
    log: (e: Record<string, unknown>) => logged.push(e),
    currentToken: () => 1,
    perfClock: { now: () => 0 },
  } as unknown as RunnerDeps;
  createEffectRunner(deps).run(
    [
      {
        kind: 'fetchArtifact',
        role: 'networkGeometry',
        url: 'https://s3.example.invalid/networkGeometry',
        token: 1,
        correlationId: CORRELATION,
      },
    ],
    (e) => events.push(e),
  );
  await flush();
  return { events, logged };
}

describe('Feature: 2d-editor networkGeometry artifact (Requirements 26.1, 26.2)', () => {
  it('happy path: parses a valid document and logs only the parse duration', async () => {
    const geometry = smallGeometry();
    const { events, logged } = await fetchGeometry(new Response(JSON.stringify(geometry)));
    expect(events).toMatchObject([
      { type: 'artifactResult', role: 'networkGeometry', outcome: { ok: true } },
    ]);
    const outcome = (events[0] as Extract<EditorEvent, { type: 'artifactResult' }>).outcome;
    expect(outcome.ok && (outcome.value as { counts: unknown }).counts).toEqual(geometry.counts);
    const perf = logged.find((e) => e['event'] === 'editor.perf.parse.networkGeometry');
    expect(perf).toMatchObject({ durationMs: 0 });
    expect(JSON.stringify(logged)).not.toContain('s3.example.invalid');
  });

  it('invalid input: a document that fails the contract is VALIDATION_ERROR', async () => {
    const broken = { ...smallGeometry(), lanes: [{ laneId: 'x' }] };
    const { events } = await fetchGeometry(new Response(JSON.stringify(broken)));
    const outcome = (events[0] as Extract<EditorEvent, { type: 'artifactResult' }>).outcome;
    expect(!outcome.ok && outcome.error.envelope.code).toBe('VALIDATION_ERROR');
  });

  it('boundary: a declared Content-Length over the cap is rejected before the body is read', async () => {
    const text = vi.fn(() => Promise.resolve('{}'));
    const response = {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': String(MAX_NETWORK_GEOMETRY_BYTES + 1) }),
      text,
      json: text,
    } as unknown as Response;
    const { events } = await fetchGeometry(response);
    const outcome = (events[0] as Extract<EditorEvent, { type: 'artifactResult' }>).outcome;
    expect(!outcome.ok && outcome.error.envelope.code).toBe('VALIDATION_ERROR');
    expect(text).not.toHaveBeenCalled();
  });

  it('boundary: a body over the cap without Content-Length is rejected before JSON.parse', async () => {
    const huge = ' '.repeat(MAX_NETWORK_GEOMETRY_BYTES + 1);
    const { events } = await fetchGeometry(new Response(huge));
    const outcome = (events[0] as Extract<EditorEvent, { type: 'artifactResult' }>).outcome;
    expect(!outcome.ok && outcome.error.envelope.code).toBe('VALIDATION_ERROR');
  });

  it('a missing object (404) is an absent artifact, not an error', async () => {
    const { events } = await fetchGeometry(new Response('{}', { status: 404 }));
    expect(events).toMatchObject([
      { type: 'artifactResult', role: 'networkGeometry', outcome: { ok: true, value: null } },
    ]);
  });

  it('any other failed read stays a retryable SERVICE_UNAVAILABLE', async () => {
    const { events } = await fetchGeometry(new Response('{}', { status: 503 }));
    const outcome = (events[0] as Extract<EditorEvent, { type: 'artifactResult' }>).outcome;
    expect(!outcome.ok && outcome.error.envelope.code).toBe('SERVICE_UNAVAILABLE');
  });
});
