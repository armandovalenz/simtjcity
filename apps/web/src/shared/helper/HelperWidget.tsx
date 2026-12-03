// Spín, the AI Helper (DC-49, read-only): a launcher at the bottom right with a help menu
// (toolbar) above it, and a chat panel docked to the right edge as a floating card under the app
// header. Under 900 px the panel is a sheet that fills the width below the header. While the panel
// is open the floating launcher and menu are not rendered; the same menu items sit in the panel
// header as a segmented toolbar that switches one view at a time: chat (the default), page help,
// SUMO questions, shortcuts and memory. The panel is a non-modal dialog: focus moves into it on
// open and returns to the launcher on close, Escape closes it, and new replies are announced by a
// polite live log. Every assistant message carries the AI label and says it is not a simulation
// result. Layering (z-index scale) is in `a11y/tokens.css`; the card styles are in
// `a11y/spin-panel.css`.
//
// Keeping clear of other UI: an element the launcher must not cover (for example a player bar at
// the bottom right) declares `data-spin-avoid` (`SPIN_AVOID_ATTRIBUTE`, exported from
// `shared/helper`). The launcher lifts itself, with a transform only and no motion under
// prefers-reduced-motion, so its bottom edge sits at least 12 px above the highest such element in
// its column, and never leaves the viewport. The hover menu moves with it. See `launcher-avoid.ts`.
//
// The launcher button and the open panel both carry `data-tour="spin"`, the guided tour's anchor
// for its Spín step (`shared/tour`).
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from 'react';
import { MAX_HELPER_MESSAGE_LENGTH } from '@simtj/contracts';
import type { ApiClient } from '../api/api-client';
import { ErrorMessage } from '../errors/ErrorMessage';
import { useLocale, useT } from '../i18n/i18n';
import { Icon } from '../icons/Icon';
import { useOptionalHelperBridge } from './helper-bridge';
import { useSetHelperDockInset } from './helper-dock';
import { HelperMemorySection } from './HelperMemorySection';
import { HelperRecommendationsSection } from './HelperRecommendationsSection';
import { SpinComposer } from './SpinComposer';
import { SpinLog, type SpinLogHandle } from './SpinMessages';
import { SpinLogo } from './SpinLogo';
import { SpinFocusChip } from './SpinFocusChip';
import { SpinReplayChip } from './SpinReplayChip';
import { GlossaryBody, HelpBody, ShortcutsBody, SpinView, helpTopicForRoute } from './SpinSections';
import { SpinToolbar, type SpinMenuItemId } from './SpinToolbar';
import { useLauncherAvoid } from './use-launcher-avoid';
import { useNarrowViewport, usePanelWidth } from './use-panel-width';
import { useHelperChat } from './use-helper-chat';
export interface HelperWidgetProps {
  readonly client: ApiClient;
  readonly projectId: string;
  /** The shell route ID, used to pick the "Help for this page" text. */
  readonly routeId?: string;
}

type FocusTarget = 'input' | Exclude<SpinMenuItemId, 'chat'>;
interface FocusRequest {
  readonly target: FocusTarget;
  readonly n: number;
}

/** How long the "message prepared" announcement stays in the live region. */
const ANNOUNCE_MS = 3000;
const LAUNCHER_GAP_PX = 16;
/** Launcher emblem size: 42 px scaled by 1.2 and rounded. The button in spin-panel.css scales with it. */
const LAUNCHER_LOGO_PX = 50;
/** Gap between the docked card and the viewport edge, and between the card and the page. */
export const SPIN_PANEL_GAP_PX = 10;
/** The sheet never takes more than this share of a short viewport for the header above it. */
const SHEET_MAX_HEADER_SHARE = 0.35;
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
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width };
    setDragging(true);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (drag.current === null) return;
    // The panel is on the right edge, so dragging left widens it.
    onResize(drag.current.width + (drag.current.x - event.clientX));
  };
  const onPointerUp = (): void => {
    drag.current = null;
    setDragging(false);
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
      data-dragging={dragging ? 'true' : 'false'}
      className="spin-resize"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    >
      <span aria-hidden="true" />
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
  const [view, setView] = useState<SpinMenuItemId>('chat');
  const [focusRequest, setFocusRequest] = useState<FocusRequest>({ target: 'input', n: 0 });
  /** 0 = nothing to announce; each prepared message gets a new number so it is read again. */
  const [announcement, setAnnouncement] = useState(0);
  const [top, setTop] = useState(0);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const launcherRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<SpinLogHandle>(null);
  const panelRef = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);
  const wantInput = useRef(false);
  const caretToEnd = useRef(false);
  const draftRef = useRef('');
  draftRef.current = draft;
  const announceCount = useRef(0);
  const pendingRef = useRef(false);
  const panelId = useId();
  const titleId = useId();
  const chat = useHelperChat({ client, projectId, locale, bridge });
  pendingRef.current = chat.pending;
  const docked = open && !narrow;
  useLauncherAvoid(launcherRef, toggleRef, !open);

  const requestFocus = (target: FocusTarget): void => {
    setFocusRequest((prev) => ({ target, n: prev.n + 1 }));
  };

  // Focus moves into the panel on open and returns to the launcher on close.
  useEffect(() => {
    if (!open) {
      if (wasOpen.current) toggleRef.current?.focus();
    } else if (focusRequest.target === 'input') {
      const input = inputRef.current;
      if (input !== null && !input.disabled) {
        input.focus();
        if (caretToEnd.current) input.setSelectionRange(input.value.length, input.value.length);
        caretToEnd.current = false;
      } else panelRef.current?.querySelector<HTMLElement>('[role="log"]')?.focus();
    } else {
      panelRef.current
        ?.querySelector<HTMLElement>(`[data-spin-view="${focusRequest.target}"]`)
        ?.focus();
    }
    wasOpen.current = open;
    // Runs on open/close and on every focus request.
  }, [open, focusRequest]);

  // The message box is disabled while a reply is pending. Put the cursor back once it is done.
  useEffect(() => {
    if (chat.pending || !wantInput.current) return;
    wantInput.current = false;
    const active = document.activeElement;
    const log = panelRef.current?.querySelector('[role="log"]');
    // Only take focus back if it is still where we parked it (the log) or was dropped.
    if (open && view === 'chat' && (active === document.body || active === log)) {
      inputRef.current?.focus();
      if (caretToEnd.current) {
        const end = inputRef.current?.value.length ?? 0;
        inputRef.current?.setSelectionRange(end, end);
      }
    }
    caretToEnd.current = false;
  }, [chat.pending, open, view]);

  // A feature asked for a prepared message (`bridge.compose`). Open the chat view and fill the
  // message box without sending. An empty (or blank) draft is replaced; a draft the user has
  // typed is kept and the new text goes on a new line after it, cut to fit the message limit.
  useEffect(() => {
    if (bridge === null) return;
    return bridge.subscribeCompose(({ text }) => {
      const current = draftRef.current;
      let next = text;
      if (current.trim() !== '') {
        const head = `${current.trimEnd()}\n`;
        next =
          `${head}${text.slice(0, Math.max(0, MAX_HELPER_MESSAGE_LENGTH - head.length))}`.trimEnd();
        if (next.length <= head.length - 1) next = current;
      }
      if (next !== current) {
        draftRef.current = next;
        setDraft(next);
        announceCount.current += 1;
        setAnnouncement(announceCount.current);
      }
      setView('chat');
      setOpen(true);
      caretToEnd.current = true;
      wantInput.current = pendingRef.current;
      setFocusRequest((prev) => ({ target: 'input', n: prev.n + 1 }));
    });
  }, [bridge]);
  useEffect(() => {
    if (announcement === 0) return;
    const timer = window.setTimeout(() => {
      setAnnouncement(0);
    }, ANNOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [announcement]);

  // The message box is disabled while a reply is pending. Park focus on the conversation log so a
  // keyboard user keeps their place (and Escape still reaches the panel) instead of losing focus.
  const parkFocus = (): void => {
    panelRef.current?.querySelector<HTMLElement>('[role="log"]')?.focus({ preventScroll: true });
  };

  // The panel starts below the app header and tracks it while the page scrolls.
  useEffect(() => {
    if (!open) return;
    const measure = (): void => {
      const header = document.querySelector('[data-app-header]');
      const bottom =
        header === null ? 0 : Math.max(0, Math.round(header.getBoundingClientRect().bottom));
      setTop(
        narrow
          ? Math.min(bottom, Math.round(window.innerHeight * SHEET_MAX_HEADER_SHARE))
          : bottom + SPIN_PANEL_GAP_PX,
      );
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true, capture: true });
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure, { capture: true });
      window.removeEventListener('resize', measure);
    };
  }, [open, narrow]);

  // The page content shrinks by the card width plus its two gaps while the panel is docked.
  useEffect(() => {
    setDockInset?.(docked ? panelWidth.width + SPIN_PANEL_GAP_PX * 2 : 0);
    return () => {
      setDockInset?.(0);
    };
  }, [docked, panelWidth.width, setDockInset]);

  const send = (text: string): void => {
    if (text.trim() === '' || chat.pending) return;
    wantInput.current = true;
    parkFocus();
    chat.send(text);
  };
  const submit = (): void => {
    if (draft.trim() === '' || chat.pending) return;
    wantInput.current = true;
    parkFocus();
    chat.send(draft);
    setDraft('');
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
    setView(item);
    setOpen(true);
    requestFocus(item === 'chat' ? 'input' : item);
  };
  const createScenarioFrom = (recommendationId: string): void => {
    send(t('helper.recommendations.createMessage', { id: recommendationId }));
    setView('chat');
    requestFocus('input');
  };
  const askQuestion = (question: string): void => {
    send(question);
    setView('chat');
    requestFocus('input');
  };

  const activeView = view === 'chat' ? null : view;
  const panelStyle = docked ? { top, width: panelWidth.width } : { top };
  return (
    <div data-helper-widget="" onKeyDown={onKeyDown}>
      <p role="status" aria-live="polite" className="sr-only" data-spin-compose-status="">
        {announcement === 0 ? null : <span key={announcement}>{t('helper.composePrepared')}</span>}
      </p>
      {open ? (
        <section
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          data-spin-layout={docked ? 'docked' : 'overlay'}
          data-tour="spin"
          style={panelStyle}
          className="spin-panel"
        >
          {docked ? (
            <ResizeHandle
              width={panelWidth.width}
              min={panelWidth.min}
              max={panelWidth.max}
              onResize={panelWidth.setWidth}
            />
          ) : null}
          <div className="spin-panel-inner">
            <header className="flex flex-col gap-3 border-b border-line px-4 pt-3 pb-3">
              <div className="flex items-center gap-3">
                <SpinLogo size={32} framed={false} state={chat.pending ? 'thinking' : 'idle'} />
                <div className="min-w-0 flex-1">
                  <h2 id={titleId} className="m-0 text-base">
                    {t('helper.title')}
                  </h2>
                  <p className="m-0 text-xs text-muted">{t('helper.subtitle')}</p>
                </div>
                <button
                  type="button"
                  aria-label={t('helper.close')}
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-transparent hover:bg-hover motion-safe:transition-colors"
                  onClick={() => {
                    setOpen(false);
                  }}
                >
                  <Icon name="x" size={18} />
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                <SpinReplayChip bridge={bridge} />
                <SpinFocusChip bridge={bridge} />
              </div>
              <SpinToolbar
                orientation="horizontal"
                compact
                active={activeView}
                chatActive={view === 'chat'}
                onSelect={select}
              />
            </header>
            {view === 'help' ? (
              <SpinView id="help" title={t('helper.helpTitle')}>
                <HelpBody topic={helpTopicForRoute(routeId)} />
              </SpinView>
            ) : null}
            {view === 'glossary' ? (
              <SpinView id="glossary" title={t('helper.glossaryTitle')}>
                <GlossaryBody disabled={chat.pending} onAsk={askQuestion} />
              </SpinView>
            ) : null}
            {view === 'shortcuts' ? (
              <SpinView id="shortcuts" title={t('helper.shortcutsTitle')}>
                <ShortcutsBody />
              </SpinView>
            ) : null}
            {view === 'memory' ? (
              <SpinView id="memory" title={t('helper.memoryToggle')}>
                <HelperRecommendationsSection
                  client={client}
                  projectId={projectId}
                  bridge={bridge}
                  busy={chat.pending}
                  onCreateScenario={createScenarioFrom}
                />
                <HelperMemorySection client={client} projectId={projectId} />
              </SpinView>
            ) : null}
            {/* The chat stays mounted while another view shows, so the scroll position and the
                draft survive a visit to help. */}
            <div hidden={view !== 'chat'} className="flex min-h-0 flex-1 flex-col">
              <SpinLog
                ref={logRef}
                messages={chat.messages}
                pending={chat.pending}
                proposals={{
                  bridge,
                  proposals: chat.proposals,
                  onDecide: chat.decideProposal,
                  onPreview: chat.previewProposal,
                  projectId,
                  delegation: {
                    client,
                    projectId,
                    onCreateScenario: createScenarioFrom,
                    busy: chat.pending,
                  },
                }}
              />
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
              <SpinComposer
                ref={inputRef}
                value={draft}
                onChange={setDraft}
                onSubmit={submit}
                pending={chat.pending}
              />
            </div>
          </div>
        </section>
      ) : null}
      {open ? null : (
        <div
          ref={launcherRef}
          className="group fixed bottom-4 z-(--z-docked) flex flex-col items-center gap-3 motion-safe:transition-transform"
          style={{ right: LAUNCHER_GAP_PX }}
        >
          <div className="pointer-events-none opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 motion-safe:transition-opacity">
            <SpinToolbar orientation="vertical" active={activeView} onSelect={select} />
          </div>
          <button
            ref={toggleRef}
            type="button"
            aria-expanded={false}
            aria-label={t('helper.toggle')}
            data-tour="spin"
            data-thinking={chat.pending ? 'true' : 'false'}
            className="spin-launcher motion-safe:transition-[box-shadow,background-color]"
            onClick={() => {
              setView('chat');
              setOpen(true);
              requestFocus('input');
            }}
          >
            <SpinLogo
              size={LAUNCHER_LOGO_PX}
              framed={false}
              drift
              state={chat.pending ? 'thinking' : 'idle'}
            />
          </button>
        </div>
      )}
    </div>
  );
}
