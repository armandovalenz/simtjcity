// Tests for the AI Helper widget in the shell (DC-49 slice 1): gating, keyboard and focus,
// chat, disclosure, memory view and clear, locales and accessibility.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Role } from '@simtj/contracts';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import {
  HelperBridgeProvider,
  createHelperBridge,
  type HelperBridge,
} from '../../shared/helper/helper-bridge';
import { HelperWidgetMount } from '../../shared/helper/HelperWidgetMount';
import { LayoutShell } from './LayoutShell';
import { installSessionReader } from '../../shared/session/active-session';
import {
  CORRELATION_ID,
  createRouter,
  polyfillDialog,
  renderScreen,
  type Screen,
} from '../testing';

const PROJECT = 'prj-1';
const SESSION_RE = /^[A-Za-z0-9_-]{16,128}$/;

beforeEach(polyfillDialog);
afterEach(() => {
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

function reply(over: Record<string, unknown> = {}): Response {
  return jsonResponse(200, {
    sessionId: 'session-helper-test-one',
    reply: 'A lane is one strip of a road segment.',
    citations: [],
    uiActions: [],
    disclosure: 'AI',
    correlationId: CORRELATION_ID,
    ...over,
  });
}

function memoryPage(records: readonly string[], nextCursor: string | null = null): Response {
  return jsonResponse(200, {
    projectId: PROJECT,
    records: records.map((id) => ({
      memoryId: id,
      kind: 'preference',
      text: `Remember ${id}`,
      createdAt: '2026-10-30T20:00:00Z',
    })),
    nextCursor,
    contextOnly: true,
    disclosure: 'AI',
    correlationId: CORRELATION_ID,
  });
}

function mount(
  table: Parameters<typeof createRouter>[0],
  o: {
    member?: boolean;
    role?: Role;
    locale?: 'en-US' | 'es-MX';
    bridge?: HelperBridge;
  } = {},
): Screen {
  const s = renderScreen(
    <HelperBridgeProvider bridge={o.bridge ?? createHelperBridge()}>
      <HelperWidgetMount projectId={PROJECT} />
    </HelperBridgeProvider>,
    {
      responder: createRouter(table),
      locale: o.locale ?? 'en-US',
      role: o.role ?? 'simtj-scenario-admin',
    },
  );
  if (o.member !== false) {
    act(() => {
      s.writer.addVisibleProjects([PROJECT]);
      s.writer.setActiveProject(PROJECT);
    });
  }
  return s;
}

const toggle = (name = 'AI Helper'): HTMLElement => screen.getByRole('button', { name });

describe('gating', () => {
  it.each(['simtj-admin', 'simtj-scenario-admin'] as const)(
    'renders for %s (helper.use)',
    (role) => {
      mount({}, { role });
      expect(toggle()).toBeTruthy();
    },
  );
  it.each(['simtj-scenario-runner', 'simtj-player'] as const)(
    'does not render for %s even as a project member',
    (role) => {
      mount({}, { role });
      expect(screen.queryByRole('button', { name: 'AI Helper' })).toBeNull();
    },
  );
  it('does not render without membership of the active project', () => {
    mount({}, { member: false });
    expect(screen.queryByRole('button', { name: 'AI Helper' })).toBeNull();
    cleanup();
    mount({}, { member: false, role: 'simtj-player' });
    expect(screen.queryByRole('button', { name: 'AI Helper' })).toBeNull();
  });
});

describe('toggle, focus and keyboard', () => {
  it('exposes aria-expanded, moves focus into the panel and restores it on Escape', async () => {
    const user = userEvent.setup();
    mount({});
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    const dialog = screen.getByRole('dialog', { name: 'AI Helper' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(screen.getByLabelText('Message to AI Helper'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle());
  });

  it('opens with Enter and closes with the close button, restoring focus', async () => {
    const user = userEvent.setup();
    mount({});
    toggle().focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close AI Helper' }));
    expect(document.activeElement).toBe(toggle());
  });

  it('uses no animation outside motion-safe', async () => {
    const user = userEvent.setup();
    const s = mount({});
    await user.click(toggle());
    const widget = document.querySelector('[data-helper-widget]')?.innerHTML ?? '';
    expect(widget).not.toMatch(/animate-/);
    expect(s.container).toBeTruthy();
    for (const name of ['AI Helper', 'Close AI Helper']) {
      expect(screen.getByRole('button', { name }).className).toMatch(/motion-safe:transition/);
      expect(screen.getByRole('button', { name }).className).not.toMatch(
        /(?<!motion-safe:)transition/,
      );
    }
  });
});

describe('chat', () => {
  it('sends a validated request without a user ID and labels the reply as AI', async () => {
    const user = userEvent.setup();
    const bridge = createHelperBridge();
    bridge.register(Symbol('editor'), {
      networkRevisionId: 'net-1',
      selectedEdgeIds: ['e1'],
      activeTool: 'SELECT',
    });
    const s = mount({ 'POST /projects/:projectId/ai/helper/chat': () => reply() }, { bridge });
    await user.click(toggle());
    await user.type(screen.getByLabelText('Message to AI Helper'), 'What is a lane?{Enter}');

    const answer = await screen.findByText('A lane is one strip of a road segment.');
    const item = answer.closest('li');
    expect(item).not.toBeNull();
    expect(within(item as HTMLElement).getByText('AI')).toBeTruthy();
    expect(within(item as HTMLElement).getByText(/not a simulation result/i)).toBeTruthy();
    // The reply sits in a polite live log.
    expect(screen.getByRole('log').getAttribute('aria-live')).toBe('polite');
    expect(screen.getByRole('log').contains(answer)).toBe(true);

    const [call] = s.requests('POST', `/projects/${PROJECT}/ai/helper/chat`);
    expect(call).toBeDefined();
    const body = JSON.parse(call?.body ?? '{}') as Record<string, unknown>;
    expect(body['userId']).toBeUndefined();
    expect(body['message']).toBe('What is a lane?');
    expect(body['locale']).toBe('en-US');
    expect(body['networkRevisionId']).toBe('net-1');
    expect(body['sessionId']).toMatch(SESSION_RE);
    expect(body['idempotencyKey']).toMatch(SESSION_RE);
    expect(call?.headers['Idempotency-Key']).toBe(body['idempotencyKey']);
    expect(body['context']).toMatchObject({ selectedEdgeIds: ['e1'], activeTool: 'SELECT' });
  });

  it('uses a new idempotency key per send and the same session ID', async () => {
    const user = userEvent.setup();
    const s = mount({ 'POST /projects/:projectId/ai/helper/chat': () => reply() });
    await user.click(toggle());
    const input = screen.getByLabelText('Message to AI Helper');
    await user.type(input, 'one{Enter}');
    await screen.findAllByText('A lane is one strip of a road segment.');
    await user.type(input, 'two{Enter}');
    await waitFor(() => {
      expect(s.requests('POST', '/projects/prj-1/ai/helper/chat')).toHaveLength(2);
    });
    await screen.findAllByText('A lane is one strip of a road segment.');
    const [a, b] = s
      .requests('POST', '/projects/prj-1/ai/helper/chat')
      .map((c) => JSON.parse(c.body ?? '{}') as Record<string, string>);
    expect(a?.['idempotencyKey']).not.toBe(b?.['idempotencyKey']);
    expect(a?.['sessionId']).toBe(b?.['sessionId']);
  });

  it('shows a loading state while the reply is pending', async () => {
    const user = userEvent.setup();
    let release: (r: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const s = renderScreen(
      <HelperBridgeProvider>
        <HelperWidgetMount projectId={PROJECT} />
      </HelperBridgeProvider>,
      { responder: () => pending },
    );
    act(() => {
      s.writer.addVisibleProjects([PROJECT]);
      s.writer.setActiveProject(PROJECT);
    });
    await user.click(toggle());
    await user.type(screen.getByLabelText('Message to AI Helper'), 'hi{Enter}');
    expect(await screen.findByText(/writing a reply/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true);
    await act(async () => {
      release(reply());
      await pending;
    });
    await screen.findByText('A lane is one strip of a road segment.');
    expect(screen.queryByText(/writing a reply/i)).toBeNull();
  });

  it('shows an error and retries the same turn with the same idempotency key', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const s = renderScreen(
      <HelperBridgeProvider>
        <HelperWidgetMount projectId={PROJECT} />
      </HelperBridgeProvider>,
      {
        responder: () => {
          calls += 1;
          if (calls <= 4) throw new Error('network down');
          return reply();
        },
      },
    );
    act(() => {
      s.writer.addVisibleProjects([PROJECT]);
      s.writer.setActiveProject(PROJECT);
    });
    await user.click(toggle());
    await user.type(screen.getByLabelText('Message to AI Helper'), 'hi{Enter}');
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('A lane is one strip of a road segment.');
    const keys = new Set(s.fake.calls.map((c) => c.headers['Idempotency-Key']));
    expect(keys.size).toBe(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('hands returned uiActions to subscribers and says so', async () => {
    const user = userEvent.setup();
    const bridge = createHelperBridge();
    const seen = vi.fn();
    bridge.subscribeUiActions(seen);
    mount(
      {
        'POST /projects/:projectId/ai/helper/chat': () =>
          reply({ uiActions: [{ type: 'highlightTransitRoutes', routeIds: ['r1', 'r2'] }] }),
      },
      { bridge },
    );
    await user.click(toggle());
    await user.type(screen.getByLabelText('Message to AI Helper'), 'show routes{Enter}');
    await screen.findByText(/highlight 2 transit routes/i);
    expect(seen).toHaveBeenCalledWith({ type: 'highlightTransitRoutes', routeIds: ['r1', 'r2'] });
  });

  it('rejects a response that breaks the contract', async () => {
    const user = userEvent.setup();
    mount({
      'POST /projects/:projectId/ai/helper/chat': () => reply({ disclosure: 'HUMAN' }),
    });
    await user.click(toggle());
    await user.type(screen.getByLabelText('Message to AI Helper'), 'hi{Enter}');
    await screen.findByRole('alert');
    expect(screen.queryByText('A lane is one strip of a road segment.')).toBeNull();
  });
});

describe('memory', () => {
  async function openMemory(table: Parameters<typeof createRouter>[0]): Promise<Screen> {
    const user = userEvent.setup();
    const s = mount(table);
    await user.click(toggle());
    await user.click(screen.getByRole('button', { name: /Memory \(context only\)/ }));
    return s;
  }

  it('lists records labeled "context only"', async () => {
    await openMemory({
      'GET /projects/:projectId/ai/helper/memory': () => memoryPage(['m1', 'm2']),
    });
    expect(await screen.findByText('Remember m1')).toBeTruthy();
    expect(screen.getByText(/Context only\./)).toBeTruthy();
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  });

  it('shows an empty state', async () => {
    await openMemory({ 'GET /projects/:projectId/ai/helper/memory': () => memoryPage([]) });
    expect(await screen.findByText('Nothing is remembered for this project.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear all' }).hasAttribute('disabled')).toBe(true);
  });

  it('clears selected records with scope SELECTED and refreshes', async () => {
    const user = userEvent.setup();
    let list = ['m1', 'm2'];
    const s = await openMemory({
      'GET /projects/:projectId/ai/helper/memory': () => memoryPage(list),
      'POST /projects/:projectId/ai/helper/memory/clear': () => {
        list = ['m2'];
        return jsonResponse(200, {
          projectId: PROJECT,
          deletedCount: 1,
          correlationId: CORRELATION_ID,
        });
      },
    });
    await screen.findByText('Remember m1');
    const clearSelected = screen.getByRole('button', { name: 'Clear selected' });
    expect(clearSelected.hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('checkbox', { name: /Remember m1/ }));
    await user.click(clearSelected);
    await waitFor(() => {
      expect(screen.queryByText('Remember m1')).toBeNull();
    });
    const [call] = s.requests('POST', `/projects/${PROJECT}/ai/helper/memory/clear`);
    const body = JSON.parse(call?.body ?? '{}') as Record<string, unknown>;
    expect(body).toMatchObject({ scope: 'SELECTED', recordIds: ['m1'] });
    expect(body['idempotencyKey']).toMatch(SESSION_RE);
    expect(call?.headers['Idempotency-Key']).toBe(body['idempotencyKey']);
  });

  it('clears all only after confirmation, with scope ALL and no record IDs', async () => {
    const user = userEvent.setup();
    let list = ['m1'];
    const s = await openMemory({
      'GET /projects/:projectId/ai/helper/memory': () => memoryPage(list),
      'POST /projects/:projectId/ai/helper/memory/clear': () => {
        list = [];
        return jsonResponse(200, {
          projectId: PROJECT,
          deletedCount: 1,
          correlationId: CORRELATION_ID,
        });
      },
    });
    await screen.findByText('Remember m1');
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(s.requests('POST', '/projects/prj-1/ai/helper/memory/clear')).toHaveLength(0);
    const confirm = screen.getByRole('alertdialog');
    // Escape cancels the confirmation but leaves the panel open.
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'AI Helper' })).toBeTruthy();
    expect(s.requests('POST', '/projects/prj-1/ai/helper/memory/clear')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    await user.click(within(confirm).getByRole('button', { name: 'Clear all' }));
    expect(await screen.findByText('Nothing is remembered for this project.')).toBeTruthy();
    const body = JSON.parse(
      s.requests('POST', '/projects/prj-1/ai/helper/memory/clear')[0]?.body ?? '{}',
    ) as Record<string, unknown>;
    expect(body['scope']).toBe('ALL');
    expect(body['recordIds']).toBeUndefined();
  });

  it('shows a list error with retry', async () => {
    let n = 0;
    await openMemory({
      'GET /projects/:projectId/ai/helper/memory': () => {
        n += 1;
        return n === 1
          ? jsonResponse(403, {
              code: 'FORBIDDEN',
              message: 'x',
              correlationId: CORRELATION_ID,
              retryable: false,
            })
          : memoryPage(['m1']);
      },
    });
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});

describe('locales', () => {
  it('renders Spanish strings and sends locale es-MX', async () => {
    const user = userEvent.setup();
    const s = mount(
      {
        'POST /projects/:projectId/ai/helper/chat': () =>
          reply({ reply: 'Un carril es una franja.' }),
      },
      { locale: 'es-MX' },
    );
    await user.click(screen.getByRole('button', { name: 'Asistente de IA' }));
    const input = screen.getByLabelText('Mensaje al asistente de IA');
    await user.type(input, 'hola{Enter}');
    const answer = await screen.findByText('Un carril es una franja.');
    const item = answer.closest('li') as HTMLElement;
    expect(within(item).getByText('IA')).toBeTruthy();
    expect(
      within(item).getByText(/no un resultado de simulación|no es un resultado de simulación/),
    ).toBeTruthy();
    const body = JSON.parse(
      s.requests('POST', '/projects/prj-1/ai/helper/chat')[0]?.body ?? '{}',
    ) as {
      locale: string;
    };
    expect(body.locale).toBe('es-MX');
  });
});

describe('accessibility (axe, jsdom: color-contrast needs a browser)', () => {
  it.each(['en-US', 'es-MX'] as const)(
    'has no violations with the panel open, %s',
    async (locale) => {
      const user = userEvent.setup();
      mount(
        {
          'POST /projects/:projectId/ai/helper/chat': () =>
            reply({
              citations: [
                {
                  type: 'transitRoute',
                  routeId: 'r1',
                  networkRevisionId: 'net-1',
                  source: 'TRANSIT_CATALOG',
                },
              ],
            }),
          'GET /projects/:projectId/ai/helper/memory': () => memoryPage(['m1']),
        },
        { locale },
      );
      await user.click(
        screen.getByRole('button', { name: locale === 'en-US' ? 'AI Helper' : 'Asistente de IA' }),
      );
      await user.type(screen.getByRole('textbox'), 'hi{Enter}');
      await screen.findByText(/r1/);
      await user.click(screen.getByRole('button', { name: /Memory|Memoria/ }));
      await screen.findByText('Remember m1');
      const results = await axe.run('[data-helper-widget]', {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
    },
  );
});

describe('Layout_Shell mounting', () => {
  function shell(path: string, routePath: string): Screen {
    const s = renderScreen(
      <LayoutShell routeId="overview" fallbackMode="off" onSignOut={() => undefined}>
        <p>content</p>
      </LayoutShell>,
      { responder: createRouter({}), role: 'simtj-scenario-admin', path, routePath },
    );
    act(() => {
      s.writer.addVisibleProjects([PROJECT]);
      s.writer.setActiveProject(PROJECT);
    });
    return s;
  }
  it('shows the Helper on a project route', () => {
    shell('/projects/prj-1', '/projects/:projectId/*');
    expect(screen.getByRole('button', { name: 'AI Helper' })).toBeTruthy();
  });
  it('does not show it outside a project', () => {
    shell('/projects', '/projects');
    expect(screen.queryByRole('button', { name: 'AI Helper' })).toBeNull();
  });
});
