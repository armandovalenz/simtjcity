import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { REFRESH_AFTER_SECONDS } from './authorizer/policy.js';
import {
  ENV_NAMES,
  MAX_TOPIC_BYTES,
  MAX_TOPIC_LEVELS,
  TOPIC_PROJECT_ID_PATTERN,
  TOPIC_RUN_ID_PATTERN,
} from './topics.js';

const README = readFileSync(fileURLToPath(new URL('../README.md', import.meta.url)), 'utf8');

describe('README stays in step with the topics.ts constants (7.6)', () => {
  it('carries the ID patterns exactly as the code defines them', () => {
    expect(README).toContain(`\`${TOPIC_PROJECT_ID_PATTERN.source}\``);
    expect(README).toContain(`\`${TOPIC_RUN_ID_PATTERN.source}\``);
  });
  it('lists every ENV_NAMES value and nothing else in the env row', () => {
    const row = README.split('\n').find((l) => l.includes('`ENV_NAMES`'));
    expect(row).toBeDefined();
    const cell = (row ?? '').split('|')[2] ?? '';
    const listed = [...cell.matchAll(/`([a-z]+)`/g)].map((m) => m[1]);
    expect(listed).toEqual([...ENV_NAMES]);
  });
  it('states the topic size limits', () => {
    expect(README).toContain(`${String(MAX_TOPIC_BYTES)} bytes`);
    expect(README).toContain(`${String(MAX_TOPIC_LEVELS)} levels`);
  });
  it('shows both topics, the publisher ARN pattern, the authorizer name and the WSS URL form', () => {
    expect(README).toContain('simtj/{env}/projects/{projectId}/runs/{runId}/events');
    expect(README).toContain('simtj/{env}/projects/{projectId}/runs/{runId}/telemetry');
    expect(README).toContain('topic/simtj/<env>/projects/*/runs/*');
    expect(README).toContain('simtj-<env>-authorizer');
    expect(README).toContain(
      'wss://<iotEndpoint>/mqtt?x-amz-customauthorizer-name=…&runId=…&token=…',
    );
  });
  it('documents the revocation lag from the policy constant', () => {
    expect(README).toContain(`**${String(REFRESH_AFTER_SECONDS)} s**`);
  });
  it('names the Python API of X-09', () => {
    for (const name of ['RunEventPublisher', 'PublishTarget', 'TelemetryCoalescer']) {
      expect(README).toContain(name);
    }
  });
});
