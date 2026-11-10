// Unit tests for the session readers and the no-local-table rule (Requirements 17.4, 17.6, 17.8, 17.17).
import { act, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installAccessTokenSource, getAccessToken } from './access-token';
import { installSessionReader } from './active-session';
import { can, useCan, useCurrentRole, useSessionClaims } from './permission-check';
import { createSessionStore, type SessionClaims } from './session-store';

function claims(role: SessionClaims['role']): SessionClaims {
  return {
    userSub: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
    role,
    origin: 'https://app.example.test',
    accessExp: 2_000_000_000,
  };
}

function Probe() {
  const allowed = useCan('project.create');
  const role = useCurrentRole();
  const sessionClaims = useSessionClaims();
  return (
    <p data-testid="probe">{`${String(allowed)}|${role ?? 'none'}|${sessionClaims?.userSub ?? 'none'}`}</p>
  );
}

afterEach(() => {
  installSessionReader(null);
  installAccessTokenSource(null);
});

describe('session readers', () => {
  it('starts resolving with no role and denies everything', () => {
    const { reader } = createSessionStore();
    installSessionReader(reader);
    expect(reader.getSnapshot().status).toBe('resolving');
    expect(can('project.create')).toBe(false);
  });

  it('re-renders useCan, useCurrentRole and useSessionClaims when the writer publishes a role', () => {
    const { reader, writer } = createSessionStore();
    installSessionReader(reader);
    act(() => {
      writer.setClaims(claims('simtj-player'));
    });
    render(<Probe />);
    expect(screen.getByTestId('probe').textContent).toBe(
      'false|simtj-player|3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
    );
    act(() => {
      writer.setClaims(claims('simtj-admin'));
    });
    expect(screen.getByTestId('probe').textContent).toContain('true|simtj-admin|');
    act(() => {
      writer.setClaims(claims(null));
    });
    expect(screen.getByTestId('probe').textContent).toContain('false|none|');
    act(() => {
      writer.setClaims(null);
    });
    expect(screen.getByTestId('probe').textContent).toBe('false|none|none');
    expect(reader.getSnapshot().status).toBe('signedOut');
  });

  it('clears the active project and Visible_Project set on sign-out', () => {
    const { reader, writer } = createSessionStore();
    writer.setClaims(claims('simtj-player'));
    writer.setActiveProject('prj-a');
    writer.addVisibleProjects(['prj-a', 'prj-b']);
    expect(reader.getSnapshot().visibleProjectIds.has('prj-b')).toBe(true);
    writer.clearVisibleProjects();
    expect(reader.getSnapshot().visibleProjectIds.size).toBe(0);
    writer.addVisibleProjects(['prj-a']);
    writer.setClaims(null);
    expect(reader.getSnapshot().activeProjectId).toBeNull();
    expect(reader.getSnapshot().visibleProjectIds.size).toBe(0);
  });

  it('uses the Visible_Project set for membership', () => {
    const { reader, writer } = createSessionStore();
    installSessionReader(reader);
    writer.setClaims(claims('simtj-scenario-admin'));
    writer.setActiveProject('prj-a');
    expect(can('scenario.create')).toBe(false);
    writer.addVisibleProjects(['prj-a']);
    expect(can('scenario.create')).toBe(true);
  });

  it('exposes a reader with no setter', () => {
    const { reader } = createSessionStore();
    expect(Object.keys(reader).sort()).toEqual(['getSnapshot', 'subscribe']);
  });

  it('delegates getAccessToken to the installed source and rejects when none is installed', async () => {
    await expect(getAccessToken()).rejects.toThrow();
    installAccessTokenSource(() => Promise.resolve('opaque-token'));
    await expect(getAccessToken()).resolves.toBe('opaque-token');
  });
});

describe('no local role or permission table (17.8)', () => {
  const SRC = join(import.meta.dirname, '..', '..');
  const ROLE_LITERALS = [
    'simtj-admin',
    'simtj-scenario-admin',
    'simtj-scenario-runner',
    'simtj-player',
  ];
  const GUARDED_NAMES = ['ROLES', 'PERMISSIONS', 'PERMISSION_MATRIX', 'authorize'];

  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) return entry === 'features' ? [] : sources(full);
      return /\.(ts|tsx)$/.test(entry) &&
        !/\.test\.tsx?$/.test(entry) &&
        !/^testing\.tsx?$/.test(entry)
        ? [full]
        : [];
    });
  }

  it('declares no role list, permission list or grant table in src', () => {
    for (const file of sources(SRC)) {
      const text = readFileSync(file, 'utf8');
      const hits = ROLE_LITERALS.filter((role) => text.includes(`'${role}'`));
      expect(hits, `${file} must not hard-code role names`).toEqual([]);
      expect(text, file).not.toMatch(/(?:const|let)\s+(?:ROLES|PERMISSIONS|PERMISSION_MATRIX)\b/);
    }
  });

  it('imports ROLES, PERMISSIONS, PERMISSION_MATRIX and authorize only from @simtj/contracts', () => {
    const importPattern = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'([^']+)'/g;
    for (const file of sources(SRC)) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(importPattern)) {
        const names = (match[1] ?? '').split(',').map((n) => n.trim().split(/\s+as\s+/)[0]);
        if (names.some((n) => n !== undefined && GUARDED_NAMES.includes(n))) {
          expect(match[2], file).toBe('@simtj/contracts');
        }
      }
    }
  });
});
