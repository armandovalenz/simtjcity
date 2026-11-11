import { MAX_REQUEST_BODY_BYTES } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { SUBS, World } from '../testing/world.js';
import { loadVisibility, readBody, runPipeline } from './pipeline.js';

const PROJECT = 'prj-00000000000000000000000001';

describe('Feature: scenario-comparison', () => {
  describe('readBody (step 3)', () => {
    it('an absent or empty body is no text; a body at the limit passes; one byte over is TOO_LARGE', () => {
      expect(readBody({})).toEqual({ ok: true, text: undefined });
      expect(readBody({ rawBody: '' })).toEqual({ ok: true, text: undefined });
      expect(readBody({ rawBody: 'x'.repeat(MAX_REQUEST_BODY_BYTES) }).ok).toBe(true);
      expect(readBody({ rawBody: 'x'.repeat(MAX_REQUEST_BODY_BYTES + 1) })).toEqual({
        ok: false,
        reason: 'TOO_LARGE',
      });
    });
    it('counts UTF-8 bytes, not characters', () => {
      const raw = 'é'.repeat(MAX_REQUEST_BODY_BYTES / 2 + 1);
      expect(readBody({ rawBody: raw })).toEqual({ ok: false, reason: 'TOO_LARGE' });
    });
    it('measures base64 after decoding and rejects non-UTF-8 bytes', () => {
      const limit = Buffer.alloc(MAX_REQUEST_BODY_BYTES, 0x61).toString('base64');
      expect(readBody({ rawBody: limit, isBase64Encoded: true }).ok).toBe(true);
      const over = Buffer.alloc(MAX_REQUEST_BODY_BYTES + 1, 0x61).toString('base64');
      expect(readBody({ rawBody: over, isBase64Encoded: true })).toEqual({
        ok: false,
        reason: 'TOO_LARGE',
      });
      const bad = Buffer.from([0xff, 0xfe]).toString('base64');
      expect(readBody({ rawBody: bad, isBase64Encoded: true })).toEqual({
        ok: false,
        reason: 'NOT_UTF8',
      });
    });
  });

  describe('loadVisibility (step 5)', () => {
    it('an Admin needs no membership read; a deleting project counts as absent', async () => {
      const w = new World();
      w.seedProject(PROJECT);
      const v = await loadVisibility(w.meta, PROJECT, { sub: SUBS.admin, role: 'simtj-admin' });
      expect(v).toEqual({ projectExists: true, isProjectMember: false });
      expect(w.meta.callLog).toHaveLength(1);
      w.meta.setDeleting(PROJECT);
      expect(
        await loadVisibility(w.meta, PROJECT, { sub: SUBS.admin, role: 'simtj-admin' }),
      ).toEqual({
        projectExists: false,
        isProjectMember: false,
      });
    });
    it('a non-Admin member is visible; a non-member is not a member', async () => {
      const w = new World();
      w.seedProject(PROJECT);
      w.seedMember(PROJECT, SUBS.runner);
      const runner = { sub: SUBS.runner, role: 'simtj-scenario-runner' as const };
      expect(await loadVisibility(w.meta, PROJECT, runner)).toEqual({
        projectExists: true,
        isProjectMember: true,
      });
      expect(await loadVisibility(w.meta, PROJECT, { ...runner, sub: SUBS.outsider })).toEqual({
        projectExists: true,
        isProjectMember: false,
      });
    });
  });

  describe('runPipeline', () => {
    const req = (claims: Record<string, unknown> | undefined) => ({
      method: 'GET' as const,
      headers: {},
      claims,
      pathParameters: {},
      query: {},
    });
    it('reads nothing before the caller is known: 401 and 403 make no store call', async () => {
      const w = new World();
      const deps = { meta: w.meta, ids: w.ids };
      let prepared = 0;
      const prepare = () => {
        prepared += 1;
        return { ok: true as const, value: null, projectId: PROJECT };
      };
      const none = await runPipeline(
        deps,
        req(undefined),
        'GET /projects/{projectId}/comparisons',
        prepare,
      );
      expect(none.ok).toBe(false);
      if (!none.ok) expect(none.status).toBe(401);
      const noRole = await runPipeline(
        deps,
        req({ sub: SUBS.admin, 'cognito:groups': ['x'] }),
        'GET /projects/{projectId}/comparisons',
        prepare,
      );
      if (!noRole.ok) expect(noRole.status).toBe(403);
      expect(prepared).toBe(0);
      expect(w.meta.callLog).toHaveLength(0);
    });
    it('a target without a project is the same 404 as a project the caller cannot see', async () => {
      const w = new World();
      w.seedProject(PROJECT);
      const deps = { meta: w.meta, ids: w.ids };
      const claims = { sub: SUBS.outsider, 'cognito:groups': ['simtj-scenario-runner'] };
      const a = await runPipeline(
        deps,
        req(claims),
        'GET /projects/{projectId}/comparisons',
        () => ({
          ok: true,
          value: null,
          projectId: null,
        }),
      );
      const b = await runPipeline(
        deps,
        req(claims),
        'GET /projects/{projectId}/comparisons',
        () => ({
          ok: true,
          value: null,
          projectId: PROJECT,
        }),
      );
      if (a.ok || b.ok) throw new Error('expected failures');
      expect([a.status, a.envelope.code, a.envelope.message]).toEqual([
        b.status,
        b.envelope.code,
        b.envelope.message,
      ]);
    });
  });
});
