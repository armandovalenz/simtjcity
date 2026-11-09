// Task 23.6. Log-scan test (TypeScript side). Requirements 18.5, 22.11, 25.20,
// 29.18. The suite-wide scan is `test/support/log-scan.setup.ts`: it runs after
// every test file and fails it on a JWT-shaped string, `Authorization`,
// `X-Amz-Signature`, an email, a display name, a request body string fixture, or
// (deletion suite) a `projects/` key. This file proves the scanner detects each
// rule and drives requests that carry such values through the pipeline.
import { describe, expect, it } from 'vitest';
import { handler as allowlistAdmin } from '../src/handlers/allowlist-admin.js';
import { handler as membership } from '../src/handlers/membership.js';
import { handler as project } from '../src/handlers/project.js';
import { routesOf } from '../src/http/dispatch.js';
import { CAPTURED_LOG_LINES } from '../src/log/logger.js';
import { asAdmin, harness, idem, seedProject, USER_A_SUB } from './support/harness.js';
import { findViolations } from './support/log-scan.js';

const JWT = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJl';
const route = (d: object, key: string) => {
  const fn = routesOf(d)?.[key];
  if (fn === undefined) throw new Error(key);
  return fn;
};

describe('log scan (TypeScript)', () => {
  it('the scanner reports every forbidden shape', () => {
    const bad = [
      `{"message":"x","detail":"${JWT}"}`,
      '{"message":"Authorization: Bearer abc"}',
      '{"message":"https://s3/x?X-Amz-Signature=abc"}',
      '{"message":"user ana@example.test"}',
      '{"message":"Ana Fixture Name"}',
      '{"message":"Zona Rio"}',
    ];
    for (const line of bad) expect(findViolations([line]), line).not.toEqual([]);
    expect(findViolations(['{"message":"p","key":"projects/prj-1/a.json"}'])).toEqual([]);
    expect(
      findViolations(['{"message":"p","key":"projects/prj-1/a.json"}'], {
        forbidProjectKeys: true,
      }),
    ).not.toEqual([]);
    expect(
      findViolations([
        '{"level":"info","message":"request","routeKey":"GET /projects","durationMs":3}',
      ]),
    ).toEqual([]);
  });

  it('requests that carry secrets, emails, names and bodies leave a clean log', async () => {
    const h = harness();
    await seedProject(h, 'prj-01aaaa', '2026-01-01T00:00:00.000Z');
    const before = CAPTURED_LOG_LINES.length;
    const withSecrets = {
      authorization: `Bearer ${JWT}`,
      'x-amz-signature': 'abcdef',
      'x-correlation-id': '0b9f6a52-3c1e-4d6e-8a52-5f1f0a6f9a10',
    };
    // Success, validation failure, conflict and not-found paths.
    await route(project, 'POST /projects')(
      asAdmin({ body: { name: 'Zona Rio' }, headers: { ...idem(), ...withSecrets } }),
      h.deps,
    );
    await route(project, 'POST /projects')(
      asAdmin({ body: { name: 'Project 1' }, headers: { ...idem(), ...withSecrets } }),
      h.deps,
    );
    await route(project, 'POST /projects')(
      asAdmin({
        body: { name: 'Zona Rio', createdBy: 'ana@example.test' },
        headers: { ...idem('idem-other-0123456789'), ...withSecrets },
      }),
      h.deps,
    );
    await route(allowlistAdmin, 'POST /admin/users')(
      asAdmin({
        body: { email: 'Ana@Example.Test', role: 'simtj-player' },
        headers: { ...idem('idem-user-0123456789'), ...withSecrets },
      }),
      h.deps,
    );
    await route(membership, 'POST /projects/{projectId}/members')(
      asAdmin({
        path: { projectId: 'prj-01aaaa' },
        body: { email: 'ana@example.test' },
        headers: { ...idem('idem-member-0123456789'), ...withSecrets },
      }),
      h.deps,
    );
    await route(membership, 'GET /projects/{projectId}/members/{userSub}')(
      asAdmin({ path: { projectId: 'prj-01zzzz', userSub: USER_A_SUB }, headers: withSecrets }),
      h.deps,
    );
    const lines = CAPTURED_LOG_LINES.slice(before);
    expect(lines.length).toBeGreaterThanOrEqual(6);
    expect(findViolations(lines)).toEqual([]);
    expect(h.logger.lines.length).toBeGreaterThanOrEqual(6);
  });
});
