// Spín, the AI Helper (DC-49, read-only): a launcher at the bottom right with a help menu
// (toolbar) above it, and a chat panel docked to the right edge. On viewports under 900 px the
// panel is a full-width overlay sheet. While the panel is open the floating launcher and menu are
// not rendered; the same menu items sit in the panel header as a compact toolbar. The panel is a non-modal dialog: focus moves into it on
// open and returns to the launcher on close, Escape closes it, and new replies are announced by
// a polite live log. Every assistant message carries the AI label and says it is not a
// simulation result.
import {
  useEffect,
  useId,
  useRef,
  useState,
  type SyntheticEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from 'react';
import { MAX_HELPER_MESSAGE_LENGTH } from '@simtj/contracts';
import type { ApiClient } from '../api/api-client';
import { ErrorMessage } from '../errors/ErrorMessage';
import { useLocale, useT } from '../i18n/i18n';
import { Icon } from '../icons/Icon';
import { Button } from '../ui/Button';
import { useOptionalHelperBridge } from './helper-bridge';
import type { HelperCitation } from './helper-endpoints';
import { useSetHelperDockInset } from './helper-dock';
import { HelperMemorySection } from './HelperMemorySection';
import { Markdown } from './markdown';
import { SpinLogo } from './SpinLogo';
import {
  CollapsibleSection,
  GlossaryBody,
  HelpBody,
  ShortcutsBody,
  helpTopicForRoute,
} from './SpinSections';
import { SpinToolbar, type SpinMenuItemId, type SpinSection } from './SpinToolbar';
import { useNarrowViewport, usePanelWidth } from './use-panel-width';
import { useHelperChat, type HelperMessage } from './use-helper-chat';

export interface HelperWidgetProps {
  readonly client: ApiClient;
  readonly projectId: string;
  /** The shell route ID, used to pick the "Help for this page" text. */
  readonly routeId?: string;
}

function citationLabelKey(
  type: HelperCitation['type'],
): 'helper.citationEdge' | 'helper.citationJunction' | 'helper.citationRoute' {
  if (type === 'edge') return 'helper.citationEdge';
  if (type === 'junction') return 'helper.citationJunction';
  return 'helper.citationRoute';
}

function citationId(citation: HelperCitation): string {
  if (citation.type === 'edge') return citation.edgeId;
  if (citation.type === 'junction') return citation.junctionId;
  return citation.routeId;
}

function AssistantMessage({ message }: { readonly message: HelperMessage }): ReactElement {
  const t = useT();
  const highlighted = (message.uiActions ?? []).reduce(
    (sum, action) => sum + action.routeIds.length,
    0,
  );
  return (
    <li className="rounded-md border border-line bg-surface p-3 text-sm" data-role="assistant">
      <p className="m-0 mb-1 flex items-center gap-2 text-xs font-semibold">
        <span className="rounded border border-primary px-1.5 py-0.5 text-primary">
          {t('helper.aiLabel')}
        </span>
        <SpinLogo size={18} />
        <span>{t('helper.assistantName')}</span>
      </p>
      <Markdown text={message.text} />
      {(message.citations ?? []).length > 0 ? (
        <div className="mt-2 text-xs">
          <p className="m-0 font-medium">{t('helper.citationsTitle')}</p>
          <ul className="m-0 list-disc pl-5">
            {(message.citations ?? []).map((c) => (
              <li key={`${c.type}:${citationId(c)}:${c.source}`}>
                {t(citationLabelKey(c.type), { id: citationId(c) })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {highlighted > 0 ? (
        <p className="m-0 mt-2 text-xs">
          {t('helper.highlightRequested', { count: String(highlighted) })}
        </p>
      ) : null}
      <p className="m-0 mt-2 text-xs text-muted">{t('helper.disclosureNote')}</p>
    </li>
  );
}

function UserMessage({ message }: { readonly message: HelperMessage }): ReactElement {
  const t = useT();
  return (
    <li
      className="ml-8 rounded-md bg-primary-container p-3 text-sm text-on-primary-container"
      data-role="user"
    >
      <p className="m-0 mb-1 text-xs font-semibold">{t('helper.you')}</p>
      <p className="m-0 whitespace-pre-wrap break-words">{message.text}</p>
    </li>
  );
}

type FocusTarget = 'input' | SpinSection;
interface FocusRequest {
  readonly target: FocusTarget;
  readonly n: number;
}
const LAUNCHER_GAP_PX = 16;
const KEY_STEP_PX = 16;
const KEY_STEP_LARGE_PX = 64;
function ResizeHandle({
  width,
  min,
  max,
  onResize,
}: {
  readonly width: number;
  readonly min: number;
  readonly max: number;
  readonly onResize: (px: number) => void;
}): ReactElement {
  const t = useT();
  const drag = useRef<{ x: number; width: number } | null>(null);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (drag.current === null) return;
    // The panel is on the right edge, so dragging left widens it.
    onResize(drag.current.width + (drag.current.x - event.clientX));
  };
  const onPointerUp = (): void => {
    drag.current = null;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? KEY_STEP_LARGE_PX : KEY_STEP_PX;
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = width + step;
    else if (event.key === 'ArrowRight') next = width - step;
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    if (next === null) return;
    event.preventDefault();
    onResize(next);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('helper.resizeLabel')}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      data-spin-resize=""
      className="group/handle flex w-6 shrink-0 cursor-col-resize touch-none items-stretch justify-center bg-sunken hover:bg-hover"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    >
      <span aria-hidden="true" className="w-0.5 bg-line-strong group-hover/handle:bg-primary" />
    </div>
  );
}
export function HelperWidget({ client, projectId, routeId }: HelperWidgetProps): ReactElement {
  const t = useT();
  const [locale] = useLocale();
  const bridge = useOptionalHelperBridge();
  const setDockInset = useSetHelperDockInset();
  const narrow = useNarrowViewport();
  const panelWidth = usePanelWidth();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [expanded, setExpanded] = useState<SpinSection | null>(null);
  const [surfaced, setSurfaced] = useState<Exclude<SpinSection, 'memory'> | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest>({ target: 'input', n: 0 });
  const [top, setTop] = useState(0);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);
  const panelId = useId();
  const titleId = useId();
  const inputId = useId();
  const hintId = useId();
  const chat = useHelperChat({ client, projectId, locale, bridge });
  const docked = open && !narrow;
  const requestFocus = (target: FocusTarget): void => {
    setFocusRequest((prev) => ({ target, n: prev.n + 1 }));
  };
  // Focus moves into the panel on open and returns to the launcher on close.
  useEffect(() => {
    if (!open) {
      if (wasOpen.current) toggleRef.current?.focus();
    } else if (focusRequest.target === 'input') {
      inputRef.current?.focus();
    } else {
      panelRef.current
        ?.querySelector<HTMLElement>(`[data-section-toggle="${focusRequest.target}"]`)
        ?.focus();
    }
    wasOpen.current = open;
    // Runs on open/close and on every focus request.
  }, [open, focusRequest]);
  useEffect(() => {
    const log = logRef.current;
    if (log !== null) log.scrollTop = log.scrollHeight;
  }, [chat.messages, chat.pending]);
  // The docked panel starts below the app header and tracks it while the page scrolls.
  useEffect(() => {
    if (!docked) return;
    const measure = (): void => {
      const header = document.querySelector('header');
      setTop(header === null ? 0 : Math.max(0, Math.round(header.getBoundingClientRect().bottom)));
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true, capture: true });
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure, { capture: true });
      window.removeEventListener('resize', measure);
    };
  }, [docked]);
  // The page content shrinks by the panel width while the panel is docked.
  useEffect(() => {
    setDockInset?.(docked ? panelWidth.width : 0);
    return () => {
      setDockInset?.(0);
    };
  }, [docked, panelWidth.width, setDockInset]);
  const send = (text: string): void => {
    if (text.trim() === '' || chat.pending) return;
    chat.send(text);
  };
  const submit = (event?: SyntheticEvent): void => {
    event?.preventDefault();
    if (draft.trim() === '' || chat.pending) return;
    chat.send(draft);
    setDraft('');
  };
  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // A nested dialog (clear all) handles its own Escape and marks the event.
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (open) {
      event.preventDefault();
      setOpen(false);
    } else if ((event.target as Element).closest('[data-spin-toolbar]') !== null) {
      // From the help menu, Escape goes back to the launcher.
      event.preventDefault();
      toggleRef.current?.focus();
    }
  };
  const select = (item: SpinMenuItemId): void => {
    if (item === 'chat') {
      setExpanded(null);
      setOpen(true);
      requestFocus('input');
      return;
    }
    if (item !== 'memory') setSurfaced(item);
    setExpanded(item);
    setOpen(true);
    requestFocus(item);
  };
  const toggleSection = (id: SpinSection, next: boolean): void => {
    setExpanded(next ? id : expanded === id ? null : expanded);
  };
  const askQuestion = (question: string): void => {
    send(question);
    setExpanded(null);
    requestFocus('input');
  };
  const panelStyle = docked ? { top, width: panelWidth.width } : undefined;
  return (
    <div data-helper-widget="" onKeyDown={onKeyDown}>
      {open ? (
        <section
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          data-spin-layout={docked ? 'docked' : 'overlay'}
          style={panelStyle}
          className={`fixed bottom-0 right-0 z-50 flex max-w-full bg-raised text-on-surface shadow-overlay ${
            docked ? 'border-l border-line' : 'inset-0 w-full'
          }`}
        >
          {docked ? (
            <ResizeHandle
              width={panelWidth.width}
              min={panelWidth.min}
              max={panelWidth.max}
              onResize={panelWidth.setWidth}
            />
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
            <header className="flex flex-wrap items-start gap-3 border-b border-line px-4 py-3">
              <SpinLogo size={36} />
              <div className="min-w-0 flex-1">
                <h2 id={titleId} className="m-0 text-base">
                  {t('helper.title')}
                </h2>
                <p className="m-0 text-xs text-muted">{t('helper.subtitle')}</p>
              </div>
              <button
                type="button"
                aria-label={t('helper.close')}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-transparent hover:bg-hover motion-safe:transition-colors"
                onClick={() => {
                  setOpen(false);
                }}
              >
                <Icon name="x" size={18} />
              </button>
              <div className="order-last flex w-full justify-center">
                <SpinToolbar
                  orientation="horizontal"
                  compact
                  active={expanded}
                  chatActive={expanded === null}
                  onSelect={select}
                />
              </div>
            </header>
            {surfaced === 'help' ? (
              <CollapsibleSection
                id="help"
                title={t('helper.helpTitle')}
                open={expanded === 'help'}
                onToggle={(next) => {
                  toggleSection('help', next);
                }}
              >
                <HelpBody topic={helpTopicForRoute(routeId)} />
              </CollapsibleSection>
            ) : null}
            {surfaced === 'glossary' ? (
              <CollapsibleSection
                id="glossary"
                title={t('helper.glossaryTitle')}
                open={expanded === 'glossary'}
                onToggle={(next) => {
                  toggleSection('glossary', next);
                }}
              >
                <GlossaryBody disabled={chat.pending} onAsk={askQuestion} />
              </CollapsibleSection>
            ) : null}
            {surfaced === 'shortcuts' ? (
              <CollapsibleSection
                id="shortcuts"
                title={t('helper.shortcutsTitle')}
                open={expanded === 'shortcuts'}
                onToggle={(next) => {
                  toggleSection('shortcuts', next);
                }}
              >
                <ShortcutsBody />
              </CollapsibleSection>
            ) : null}
            <HelperMemorySection
              client={client}
              projectId={projectId}
              open={expanded === 'memory'}
              onOpenChange={(next) => {
                toggleSection('memory', next);
              }}
            />
            <div
              ref={logRef}
              role="log"
              aria-live="polite"
              aria-relevant="additions"
              aria-label={t('helper.conversation')}
              tabIndex={0}
              className="min-h-24 flex-1 overflow-auto p-4"
            >
              {chat.messages.length === 0 ? (
                <p className="m-0 max-w-[70ch] text-sm text-muted">{t('helper.empty')}</p>
              ) : (
                <ol className="m-0 flex list-none flex-col gap-3 p-0">
                  {chat.messages.map((m) =>
                    m.role === 'assistant' ? (
                      <AssistantMessage key={m.id} message={m} />
                    ) : (
                      <UserMessage key={m.id} message={m} />
                    ),
                  )}
                </ol>
              )}
            </div>
            <div className="px-4">
              {chat.pending ? (
                <p role="status" className="m-0 flex items-center gap-2 py-1 text-sm text-muted">
                  <SpinLogo size={24} framed={false} state="thinking" />
                  {t('helper.thinking')}
                </p>
              ) : null}
              {chat.error === null ? null : (
                <ErrorMessage error={chat.error} onRetry={chat.retry} />
              )}
            </div>
            <form
              onSubmit={submit}
              className="sticky bottom-0 flex flex-col gap-1 border-t border-line bg-raised p-3"
            >
              <label htmlFor={inputId} className="text-sm font-medium">
                {t('helper.inputLabel')}
              </label>
              <textarea
                id={inputId}
                ref={inputRef}
                rows={2}
                value={draft}
                maxLength={MAX_HELPER_MESSAGE_LENGTH}
                aria-describedby={hintId}
                className="w-full resize-none rounded-md border border-line-strong bg-surface p-2 text-sm"
                onChange={(e) => {
                  setDraft(e.target.value);
                }}
                onKeyDown={onInputKeyDown}
              />
              <div className="flex items-center justify-between gap-2">
                <span id={hintId} className="text-xs text-muted">
                  {t('helper.inputHint')}
                </span>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={chat.pending || draft.trim() === ''}
                >
                  {t('helper.send')}
                </Button>
              </div>
            </form>
          </div>
        </section>
      ) : null}
      {open ? null : (
        <div
          className="group fixed bottom-4 z-40 flex flex-col items-center gap-3"
          style={{ right: LAUNCHER_GAP_PX }}
        >
          <div className="pointer-events-none opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 motion-safe:transition-opacity">
            <SpinToolbar orientation="vertical" active={expanded} onSelect={select} />
          </div>
          <button
            ref={toggleRef}
            type="button"
            aria-expanded={false}
            aria-label={t('helper.toggle')}
            style={{ backgroundColor: 'var(--spin-navy)' }}
            className="inline-flex size-14 items-center justify-center rounded-2xl border-2 border-transparent shadow-overlay hover:brightness-125 motion-safe:transition-[filter]"
            onClick={() => {
              setOpen(true);
              requestFocus('input');
            }}
          >
            <SpinLogo size={40} framed={false} state={chat.pending ? 'thinking' : 'idle'} />
          </button>
        </div>
      )}
    </div>
  );
}
