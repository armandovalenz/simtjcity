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
import { CITATIONS } from '../../shared/helper/testing-citations';
import { parseContract } from '@simtj/contracts';
import { LayoutShell } from './LayoutShell';
import { installSessionReader } from '../../shared/session/active-session';
import {
  CORRELATION_ID,
  createRouter,
  page,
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
      // The Memory view also lists stored recommendations; an empty list unless a test sets one.
      responder: createRouter({
        'GET /projects/:projectId/ai/recommendations': () => page([]),
        ...table,
      }),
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

const toggle = (name = 'Spín'): HTMLElement => screen.getByRole('button', { name });

describe('gating', () => {
  it.each([
    'simtj-admin',
    'simtj-scenario-admin',
    'simtj-scenario-runner',
    'simtj-player',
  ] as const)('renders for %s as a project member (helper.use)', (role) => {
    mount({}, { role });
    expect(toggle()).toBeTruthy();
  });
  it('does not render without membership of the active project', () => {
    mount({}, { member: false });
    expect(screen.queryByRole('button', { name: 'Spín' })).toBeNull();
    cleanup();
    mount({}, { member: false, role: 'simtj-player' });
    expect(screen.queryByRole('button', { name: 'Spín' })).toBeNull();
  });
});

describe('toggle, focus and keyboard', () => {
  it('exposes aria-expanded, moves focus into the panel and restores it on Escape', async () => {
    const user = userEvent.setup();
    mount({});
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle());
    // While open, the launcher is replaced by the panel header's own menu.
    expect(screen.queryByRole('button', { name: 'Spín' })).toBeNull();
    const dialog = screen.getByRole('dialog', { name: 'Spín' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(screen.getByLabelText('Message to Spín'));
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
    await user.click(screen.getByRole('button', { name: 'Close Spín' }));
    expect(document.activeElement).toBe(toggle());
  });

  it('uses no animation outside motion-safe', async () => {
    const user = userEvent.setup();
    const s = mount({});
    await user.click(toggle());
    const widget = document.querySelector('[data-helper-widget]')?.innerHTML ?? '';
    expect(widget).not.toMatch(/animate-/);
    expect(s.container).toBeTruthy();
    for (const name of ['Chat with Spín', 'Close Spín']) {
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
    await user.type(screen.getByLabelText('Message to Spín'), 'What is a lane?{Enter}');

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
    const input = screen.getByLabelText('Message to Spín');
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
    await user.type(screen.getByLabelText('Message to Spín'), 'hi{Enter}');
    expect(await screen.findByText(/Spín is thinking/i)).toBeTruthy();
    expect(
      screen
        .getByText(/Spín is thinking/i)
        .closest('[role="status"]')
        ?.querySelector('[data-state="thinking"]'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByLabelText<HTMLTextAreaElement>('Message to Spín').disabled).toBe(true);
    await act(async () => {
      release(reply());
      await pending;
    });
    await screen.findByText('A lane is one strip of a road segment.');
    expect(screen.queryByText(/Spín is thinking/i)).toBeNull();
    expect(document.querySelector('[data-state="thinking"]')).toBeNull();
  });

  it('puts the header logo in the thinking state while pending, never the avatar of a finished reply', async () => {
    const user = userEvent.setup();
    const gate: { release: (r: Response) => void } = { release: () => undefined };
    let calls = 0;
    const s = renderScreen(
      <HelperBridgeProvider>
        <HelperWidgetMount projectId={PROJECT} />
      </HelperBridgeProvider>,
      {
        responder: () => {
          calls += 1;
          if (calls === 1) return Promise.resolve(reply());
          return new Promise<Response>((resolve) => {
            gate.release = resolve;
          });
        },
      },
    );
    act(() => {
      s.writer.addVisibleProjects([PROJECT]);
      s.writer.setActiveProject(PROJECT);
    });
    await user.click(toggle());
    const dialog = screen.getByRole('dialog');
    const states = (root: ParentNode): (string | null)[] =>
      Array.from(root.querySelectorAll('[data-testid="spin-logo"]')).map((e) =>
        e.getAttribute('data-state'),
      );
    const header = dialog.querySelector('header') as HTMLElement;
    expect(states(header)).toEqual(['idle']);
    const input = screen.getByLabelText('Message to Spín');
    await user.type(input, 'one{Enter}');
    await screen.findByText('A lane is one strip of a road segment.');
    expect(states(header)).toEqual(['idle']);
    await user.type(input, 'two{Enter}');
    await screen.findByText(/Spín is thinking/i);
    expect(states(header)).toEqual(['thinking']);
    // The finished first answer stays still; the pending row below the log carries the thinking.
    const log = screen.getByRole('log');
    expect(states(log)).toEqual(['idle']);
    await act(async () => {
      gate.release(reply());
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByText(/Spín is thinking/i)).toBeNull();
    });
    expect(states(header)).toEqual(['idle']);
    expect(states(screen.getByRole('log'))).toEqual(['idle', 'idle']);
  });
  it('renders the floating launcher emblem at 50 px', () => {
    mount({});
    const logo = toggle().querySelector<HTMLElement>('[data-testid="spin-logo"]');
    expect(logo?.style.width).toBe('50px');
    expect(logo?.querySelector('img')?.getAttribute('width')).toBe('50');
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
    await user.type(screen.getByLabelText('Message to Spín'), 'hi{Enter}');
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
    await user.type(screen.getByLabelText('Message to Spín'), 'show routes{Enter}');
    await screen.findByText(/highlight 2 transit routes/i);
    expect(seen).toHaveBeenCalledWith({ type: 'highlightTransitRoutes', routeIds: ['r1', 'r2'] });
  });

  it('rejects a response that breaks the contract', async () => {
    const user = userEvent.setup();
    mount({
      'POST /projects/:projectId/ai/helper/chat': () => reply({ disclosure: 'HUMAN' }),
    });
    await user.click(toggle());
    await user.type(screen.getByLabelText('Message to Spín'), 'hi{Enter}');
    await screen.findByRole('alert');
    expect(screen.queryByText('A lane is one strip of a road segment.')).toBeNull();
  });
});

describe('memory', () => {
  async function openMemory(table: Parameters<typeof createRouter>[0]): Promise<Screen> {
    const user = userEvent.setup();
    const s = mount(table);
    await user.click(toggle());
    await user.click(screen.getByRole('button', { name: 'Memory' }));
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
    expect(screen.getByRole('dialog', { name: 'Spín' })).toBeTruthy();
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

  const STORED = {
    schemaVersion: '1.0.0',
    recommendationId: 'rec-001',
    projectId: PROJECT,
    sourceAgent: 'evaluation',
    sourceRequestId: 'req-001',
    scenarioId: 'scn-001',
    scenarioVersionId: 'v000001',
    runIds: [],
    recommendations: [{ text: 'Next step to test: lengthen the green phase.' }],
    createdAt: '2026-10-01T10:00:00Z',
    createdBy: '0b6f7c2e-5d1a-4a62-8f0a-2f4f0a6c9d11',
  };

  it('still lists a stored recommendation when the memory is empty (expired or cleared)', async () => {
    await openMemory({
      'GET /projects/:projectId/ai/helper/memory': () => memoryPage([]),
      'GET /projects/:projectId/ai/recommendations': () => page([STORED]),
    });
    expect(await screen.findByText('Next step to test: lengthen the green phase.')).toBeTruthy();
    expect(await screen.findByText('Nothing is remembered for this project.')).toBeTruthy();
  });

  it('"Create scenario from this" sends one chat message naming the record and shows the chat', async () => {
    const user = userEvent.setup();
    const s = await openMemory({
      'GET /projects/:projectId/ai/helper/memory': () => memoryPage([]),
      'GET /projects/:projectId/ai/recommendations': () => page([STORED]),
      'POST /projects/:projectId/ai/helper/chat': () => reply(),
    });
    await user.click(await screen.findByRole('button', { name: 'Create scenario from this' }));
    await screen.findByText('A lane is one strip of a road segment.');
    const calls = s.requests('POST', '/projects/prj-1/ai/helper/chat');
    expect(calls).toHaveLength(1);
    const body = JSON.parse(calls[0]?.body ?? '{}') as Record<string, unknown>;
    expect(body['message']).toBe('Create a scenario from stored recommendation rec-001.');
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
    await user.click(screen.getByRole('button', { name: 'Spín' }));
    const input = screen.getByLabelText('Mensaje a Spín');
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

describe('citations', () => {
  const EXPECTED = {
    'en-US': [
      'Road segment e1',
      'Intersection j1',
      'Transit route r1',
      'Scenario scn-1',
      'Scenario version v000001',
      'Demand (synthetic) demand-1',
      'Zone set zones-1',
      'Run run-1',
      'Metric from result manifest: meanTravelTimeSeconds, run run-1',
    ],
    'es-MX': [
      'Tramo de calle e1',
      'Intersección j1',
      'Ruta de transporte público r1',
      'Escenario scn-1',
      'Versión de escenario v000001',
      'Demanda (sintética) demand-1',
      'Conjunto de zonas zones-1',
      'Ejecución run-1',
      'Métrica del manifiesto de resultados: meanTravelTimeSeconds, ejecución run-1',
    ],
  } as const;
  it('the fixtures are contract-valid citations', () => {
    for (const c of CITATIONS) {
      const r = parseContract('HelperChatResponse', {
        sessionId: 'session-helper-test-one',
        reply: 'x',
        citations: [c],
        uiActions: [],
        disclosure: 'AI',
        correlationId: CORRELATION_ID,
      });
      expect(r.ok, c.type).toBe(true);
    }
  });
  it.each(['en-US', 'es-MX'] as const)('renders every citation type in %s', async (locale) => {
    const user = userEvent.setup();
    mount(
      {
        'POST /projects/:projectId/ai/helper/chat': () => reply({ citations: CITATIONS }),
        'GET /projects/:projectId/ai/helper/memory': () => memoryPage([]),
      },
      { locale },
    );
    await user.click(screen.getByRole('button', { name: 'Spín' }));
    await user.type(screen.getByRole('textbox'), 'hi{Enter}');
    const items = await screen.findAllByRole('listitem');
    const texts = items.map((i) => i.textContent);
    for (const label of EXPECTED[locale]) expect(texts, label).toContain(label);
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
      await user.click(screen.getByRole('button', { name: locale === 'en-US' ? 'Spín' : 'Spín' }));
      await user.type(screen.getByRole('textbox'), 'hi{Enter}');
      await screen.findByText(/r1/);
      await user.click(screen.getByRole('button', { name: /^(Memory|Memoria)$/ }));
      await screen.findByText('Remember m1');
      const results = await axe.run('[data-helper-widget]', {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
    },
  );
});

describe('composer and views', () => {
  it('keeps the draft while another view shows, and Shift+Enter adds a line without sending', async () => {
    const user = userEvent.setup();
    const s = mount({ 'POST /projects/:projectId/ai/helper/chat': () => reply() });
    await user.click(toggle());
    const input = screen.getByLabelText<HTMLTextAreaElement>('Message to Spín');
    await user.type(input, 'one{Shift>}{Enter}{/Shift}two');
    expect(input.value).toBe('one\ntwo');
    expect(s.requests('POST', '/projects/prj-1/ai/helper/chat')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));
    expect(screen.queryByRole('log')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Chat with Spín' }));
    expect(screen.getByLabelText<HTMLTextAreaElement>('Message to Spín').value).toBe('one\ntwo');
  });
});
describe('help menu (toolbar)', () => {
  const menuItem = (name: string): HTMLElement => screen.getByRole('button', { name });
  it('is a labelled toolbar with the five items and one tab stop', () => {
    mount({});
    const bar = screen.getByRole('toolbar', { name: 'Spín help menu' });
    expect(bar.getAttribute('aria-orientation')).toBe('vertical');
    const buttons = within(bar).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Chat with Spín',
      'Help for this page',
      'SUMO glossary questions',
      'Keyboard shortcuts',
      'Memory',
    ]);
    expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1);
  });
  it('moves between items with the arrow keys, Home and End, wrapping around', async () => {
    const user = userEvent.setup();
    mount({});
    menuItem('Chat with Spín').focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(menuItem('Help for this page'));
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(menuItem('Memory'));
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(menuItem('Chat with Spín'));
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(menuItem('Memory'));
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(menuItem('Chat with Spín'));
  });
  it('sends Escape from the menu back to the launcher without opening the panel', async () => {
    const user = userEvent.setup();
    mount({});
    menuItem('Help for this page').focus();
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(toggle());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('opens the chat from the menu and focuses the message box', async () => {
    const user = userEvent.setup();
    mount({});
    await user.click(menuItem('Chat with Spín'));
    expect(screen.getByRole('dialog', { name: 'Spín' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Message to Spín'));
  });
  it('shows the subtitle and the About text in the help section', async () => {
    const user = userEvent.setup();
    mount({});
    await user.click(menuItem('Help for this page'));
    expect(screen.getByText('Your traffic-engineering assistant')).toBeTruthy();
    // One view at a time: the help region replaces the conversation, and focus moves into it.
    const view = screen.getByRole('region', { name: 'Help for this page' });
    expect(document.activeElement).toBe(view);
    expect(menuItem('Help for this page').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('log')).toBeNull();
    expect(screen.getByText(/Rafael Cal y Mayor Reyes Spíndola \(1923–1987\)/)).toBeTruthy();
    // No route given: the general help.
    expect(screen.getByText(/explains SUMO terms and what you see on screen/)).toBeTruthy();
    // Back to the chat, which keeps its conversation.
    await user.click(menuItem('Chat with Spín'));
    expect(screen.getByRole('log')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Help for this page' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('Message to Spín'));
  });
  it('sends a glossary question to the chat, using road segment and intersection wording', async () => {
    const user = userEvent.setup();
    const s = mount({ 'POST /projects/:projectId/ai/helper/chat': () => reply() });
    await user.click(menuItem('SUMO glossary questions'));
    expect(screen.getAllByRole('button', { name: /^What is a/ })).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'What is a signal phase?' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'How do bus routes work here?' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'What is a road segment?' }));
    await screen.findByText('A lane is one strip of a road segment.');
    const body = JSON.parse(
      s.requests('POST', '/projects/prj-1/ai/helper/chat')[0]?.body ?? '{}',
    ) as { message: string };
    expect(body.message).toBe('What is a road segment?');
    expect(document.activeElement).toBe(screen.getByLabelText('Message to Spín'));
  });
  it('lists only the shortcuts Spín really has', async () => {
    const user = userEvent.setup();
    mount({});
    await user.click(menuItem('Keyboard shortcuts'));
    const terms = screen.getAllByRole('term').map((el) => el.textContent);
    expect(terms).toEqual([
      'Enter',
      'Shift+Enter',
      'Esc',
      'Arrow keys',
      'Home / End',
      'Left / Right',
    ]);
  });
  it('expands the memory section from the menu', async () => {
    const user = userEvent.setup();
    mount({ 'GET /projects/:projectId/ai/helper/memory': () => memoryPage(['m1']) });
    await user.click(menuItem('Memory'));
    expect(await screen.findByText('Remember m1')).toBeTruthy();
    expect(menuItem('Memory').getAttribute('aria-pressed')).toBe('true');
  });
  it('shows the help text for the current route and falls back to general help', async () => {
    const user = userEvent.setup();
    const s = renderScreen(
      <HelperBridgeProvider bridge={createHelperBridge()}>
        <HelperWidgetMount projectId={PROJECT} routeId="comparison" />
      </HelperBridgeProvider>,
      { responder: createRouter({}), role: 'simtj-scenario-admin' },
    );
    act(() => {
      s.writer.addVisibleProjects([PROJECT]);
      s.writer.setActiveProject(PROJECT);
    });
    await user.click(menuItem('Help for this page'));
    expect(screen.getByText(/Compare a baseline run with a candidate run/)).toBeTruthy();
  });
});
describe('assistant replies', () => {
  it('renders Markdown as elements, keeps the AI label and the disclosure note', async () => {
    const user = userEvent.setup();
    mount({
      'POST /projects/:projectId/ai/helper/chat': () =>
        reply({
          reply: 'A **lane** is:\n\n- one strip\n- <b>not html</b>\n\nSee [x](http://a.test)',
        }),
    });
    await user.click(toggle());
    await user.type(screen.getByRole('textbox'), 'hi{Enter}');
    const item = (await screen.findByText('lane')).closest('li') as HTMLElement;
    expect(within(item).getByText('lane').tagName).toBe('STRONG');
    expect(within(item).getAllByRole('listitem')).toHaveLength(2);
    expect(item.querySelector('b, a, script')).toBeNull();
    expect(item.textContent).toContain('<b>not html</b>');
    expect(item.textContent).not.toContain('**');
    expect(within(item).getByText('AI')).toBeTruthy();
    expect(within(item).getByText('Spín')).toBeTruthy();
    expect(within(item).getByText(/not a simulation result/)).toBeTruthy();
  });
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
    expect(screen.getByRole('button', { name: 'Spín' })).toBeTruthy();
  });
  it('reserves the docked panel width in the page body and releases it on close', async () => {
    const user = userEvent.setup();
    shell('/projects/prj-1', '/projects/:projectId/*');
    const body = (): HTMLElement =>
      document.querySelector('[data-helper-dock-inset]') as HTMLElement;
    expect(body().dataset['helperDockInset']).toBe('0');
    await user.click(screen.getByRole('button', { name: 'Spín' }));
    expect(screen.getByRole('dialog').dataset['spinLayout']).toBe('docked');
    expect(body().dataset['helperDockInset']).toBe('440');
    // The card is 420 px wide with a 10 px gap on each side.
    expect(body().style.paddingRight).toBe('440px');
    expect(body().contains(screen.getByRole('main'))).toBe(true);
    await user.keyboard('{Escape}');
    expect(body().dataset['helperDockInset']).toBe('0');
  });
  it('does not show it outside a project', () => {
    shell('/projects', '/projects');
    expect(screen.queryByRole('button', { name: 'Spín' })).toBeNull();
  });
});
