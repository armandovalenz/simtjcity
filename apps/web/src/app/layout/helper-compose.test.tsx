// Tests for `bridge.compose`: a feature prepares a message in Spín; the widget opens, fills the
// message box, focuses it with the caret at the end and never sends.
import { MAX_HELPER_MESSAGE_LENGTH } from '@simtj/contracts';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jsonResponse, type FakeResponder } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import {
  HelperBridgeProvider,
  createHelperBridge,
  useHelperCompose,
  type HelperBridge,
} from '../../shared/helper/helper-bridge';
import { HelperWidgetMount } from '../../shared/helper/HelperWidgetMount';
import { installSessionReader } from '../../shared/session/active-session';
import {
  CORRELATION_ID,
  createRouter,
  polyfillDialog,
  renderScreen,
  type Screen,
} from '../testing';
const PROJECT = 'prj-1';
beforeEach(polyfillDialog);
afterEach(() => {
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});
const reply = (): Response =>
  jsonResponse(200, {
    sessionId: 'session-helper-test-one',
    reply: 'A lane is one strip of a road segment.',
    citations: [],
    uiActions: [],
    disclosure: 'AI',
    correlationId: CORRELATION_ID,
  });
const CHAT = 'POST /projects/:projectId/ai/helper/chat';
function mount(
  bridge: HelperBridge,
  table: Parameters<typeof createRouter>[0] = {},
  locale: 'en-US' | 'es-MX' = 'en-US',
  responder: FakeResponder = createRouter(table),
): Screen {
  const s = renderScreen(
    <HelperBridgeProvider bridge={bridge}>
      <HelperWidgetMount projectId={PROJECT} />
    </HelperBridgeProvider>,
    { responder, locale, role: 'simtj-scenario-admin' },
  );
  act(() => {
    s.writer.addVisibleProjects([PROJECT]);
    s.writer.setActiveProject(PROJECT);
  });
  return s;
}
const box = (): HTMLTextAreaElement => screen.getByLabelText('Message to Spín');
const status = (): string =>
  document.querySelector('[data-spin-compose-status]')?.textContent ?? '';

describe('compose', () => {
  it('opens the chat view, fills the box, focuses it at the end and does not send', () => {
    const bridge = createHelperBridge();
    const s = mount(bridge, { [CHAT]: () => reply() });
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      bridge.compose({ text: '  What does reversing this road segment do?  ' });
    });
    expect(screen.getByRole('dialog', { name: 'Spín' })).toBeTruthy();
    expect(box().value).toBe('What does reversing this road segment do?');
    expect(document.activeElement).toBe(box());
    expect(box().selectionStart).toBe(box().value.length);
    expect(box().selectionEnd).toBe(box().value.length);
    expect(status()).toBe('Spín message prepared');
    expect(s.requests('POST', `/projects/${PROJECT}/ai/helper/chat`)).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(false);
  });

  it('switches from another view to chat', async () => {
    const user = userEvent.setup();
    const bridge = createHelperBridge();
    mount(bridge);
    await user.click(screen.getByRole('button', { name: 'Spín' }));
    await user.click(screen.getByRole('button', { name: /shortcuts/i }));
    act(() => {
      bridge.compose({ text: 'hello' });
    });
    expect(box().value).toBe('hello');
    expect(box().closest('[hidden]')).toBeNull();
  });

  it('keeps a typed draft and appends the text on a new line; replaces a blank draft', async () => {
    const user = userEvent.setup();
    const bridge = createHelperBridge();
    mount(bridge);
    await user.click(screen.getByRole('button', { name: 'Spín' }));
    await user.type(box(), 'my note  ');
    act(() => {
      bridge.compose({ text: 'prepared' });
    });
    expect(box().value).toBe('my note\nprepared');
    expect(box().selectionStart).toBe(box().value.length);
    await user.clear(box());
    await user.type(box(), '   ');
    act(() => {
      bridge.compose({ text: 'fresh' });
    });
    expect(box().value).toBe('fresh');
  });

  it('cuts the appended text so the draft is never lost or over the limit', () => {
    const bridge = createHelperBridge();
    mount(bridge);
    act(() => {
      bridge.compose({ text: 'a'.repeat(MAX_HELPER_MESSAGE_LENGTH - 10) });
    });
    act(() => {
      bridge.compose({ text: 'b'.repeat(100) });
    });
    const value = box().value;
    expect(value.length).toBe(MAX_HELPER_MESSAGE_LENGTH);
    expect(value.startsWith('a'.repeat(MAX_HELPER_MESSAGE_LENGTH - 10))).toBe(true);
    // Full draft: nothing is appended and the draft is unchanged.
    act(() => {
      bridge.compose({ text: 'ccc' });
    });
    expect(box().value).toBe(value);
  });

  it('caps one message to the contract limit and ignores empty text', () => {
    const bridge = createHelperBridge();
    mount(bridge);
    act(() => {
      bridge.compose({ text: '   ' });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      bridge.compose({ text: 'x'.repeat(MAX_HELPER_MESSAGE_LENGTH + 500) });
    });
    expect(box().value).toHaveLength(MAX_HELPER_MESSAGE_LENGTH);
  });

  it('prefills while a reply is pending, keeps send disabled, then focuses the box', async () => {
    const user = userEvent.setup();
    const bridge = createHelperBridge();
    let release: (r: Response) => void = () => undefined;
    const held = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const s = mount(bridge, {}, 'en-US', () => held);
    await user.click(screen.getByRole('button', { name: 'Spín' }));
    await user.type(box(), 'first{Enter}');
    expect(box().disabled).toBe(true);
    act(() => {
      bridge.compose({ text: 'second' });
    });
    expect(box().value).toBe('second');
    expect(box().disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true);
    expect(s.requests('POST', `/projects/${PROJECT}/ai/helper/chat`)).toHaveLength(1);
    await act(async () => {
      release(reply());
      await held;
    });
    await screen.findByText('A lane is one strip of a road segment.');
    expect(box().disabled).toBe(false);
    expect(document.activeElement).toBe(box());
    expect(s.requests('POST', `/projects/${PROJECT}/ai/helper/chat`)).toHaveLength(1);
  });

  it('announces in Spanish', () => {
    const bridge = createHelperBridge();
    mount(bridge, {}, 'es-MX');
    act(() => {
      bridge.compose({ text: 'hola' });
    });
    expect(status()).toBe('Mensaje de Spín preparado');
  });
});

describe('useHelperCompose', () => {
  function Probe({ out }: { out: { fn: unknown } }): null {
    out.fn = useHelperCompose();
    return null;
  }
  it('is null without a bridge', () => {
    const out = { fn: undefined as unknown };
    render(<Probe out={out} />);
    expect(out.fn).toBeNull();
  });
  it('calls bridge.compose with a bridge', () => {
    const bridge = createHelperBridge();
    const seen: string[] = [];
    bridge.subscribeCompose((r) => seen.push(r.text));
    const out = { fn: undefined as unknown };
    render(
      <HelperBridgeProvider bridge={bridge}>
        <Probe out={out} />
      </HelperBridgeProvider>,
    );
    (out.fn as (r: { text: string }) => void)({ text: ' hi ' });
    expect(seen).toEqual(['hi']);
  });
});
