import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { buildRunTopics, ENV_NAMES } from '../topics.js';
import { buildConnectionPolicy, connectionTtls } from './policy.js';

const suffix = fc.string({
  unit: fc.constantFrom(...'abcxyz0189-'.split('')),
  minLength: 1,
  maxLength: 64,
});
const region = fc
  .tuple(
    fc.string({ unit: fc.constantFrom(...'abcdefghij'.split('')), minLength: 2, maxLength: 2 }),
    fc.string({ unit: fc.constantFrom(...'abcdefghij'.split('')), minLength: 1, maxLength: 9 }),
    fc.integer({ min: 1, max: 9 }),
  )
  .map(([a, b, n]) => `${a}-${b}-${String(n)}`);
const account = fc.stringMatching(/^[0-9]{12}$/);

describe('Feature: realtime-mqtt', () => {
  test("Property 3: Allowed policies grant one run's two topics and deny every publish (Validates: Requirements 1.5, 1.6, 1.7)", () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.constantFrom(...ENV_NAMES),
        suffix,
        suffix,
        region,
        account,
        fc.integer({ min: 0, max: 2_000_000_000 }),
        fc.integer({ min: 1, max: 200_000 }),
        (sub, env, p, r, reg, acct, now, delta) => {
          const topics = buildRunTopics(env, `prj-${p}`, `run-${r}`);
          const docs = buildConnectionPolicy({
            region: reg,
            accountId: acct,
            callerSub: sub,
            topics,
          });
          expect(docs).toHaveLength(2);
          const arn = `arn:aws:iot:${reg}:${acct}`;
          expect(docs[0]?.Statement).toEqual([
            { Effect: 'Allow', Action: 'iot:Connect', Resource: `${arn}:client/${sub}-*` },
            {
              Effect: 'Allow',
              Action: 'iot:Subscribe',
              Resource: [
                `${arn}:topicfilter/${topics.events}`,
                `${arn}:topicfilter/${topics.telemetry}`,
              ],
            },
            {
              Effect: 'Allow',
              Action: 'iot:Receive',
              Resource: [`${arn}:topic/${topics.events}`, `${arn}:topic/${topics.telemetry}`],
            },
          ]);
          expect(docs[1]?.Statement).toEqual([
            { Effect: 'Deny', Action: ['iot:Publish', 'iot:RetainPublish'], Resource: '*' },
          ]);
          for (const d of docs) {
            expect(JSON.stringify(d).length).toBeLessThanOrEqual(2048);
            for (const st of d.Statement) {
              if (st.Effect !== 'Allow') continue;
              const res = Array.isArray(st.Resource) ? st.Resource : [st.Resource];
              for (const x of res as string[]) {
                expect(x.includes('#')).toBe(false);
                expect(x.includes('+')).toBe(false);
              }
            }
          }
          const t = connectionTtls(now + delta, now);
          expect(t.disconnectAfterInSeconds).toBe(Math.min(86_400, Math.max(300, delta)));
          expect(t.refreshAfterInSeconds).toBe(300);
        },
      ),
    );
  });
});
