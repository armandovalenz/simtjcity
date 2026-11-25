// The floating AI Helper (DC-49, slice 1, read-only): a button at the bottom right that opens a
// chat panel. It is a non-modal dialog: focus moves to the message box on open and returns to the
// button on close, Escape closes it, and new replies are announced by a polite live log.
// Every assistant message carries the AI label and says it is not a simulation result.
import {
  useEffect,
  useId,
  useRef,
  useState,
  type SyntheticEvent,
  type KeyboardEvent,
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
import { HelperMascot } from './HelperMascot';
import { HelperMemorySection } from './HelperMemorySection';
import { useHelperChat, type HelperMessage } from './use-helper-chat';

export interface HelperWidgetProps {
  readonly client: ApiClient;
  readonly projectId: string;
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
        <span>{t('helper.assistantName')}</span>
      </p>
      <p className="m-0 whitespace-pre-wrap break-words">{message.text}</p>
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

export function HelperWidget({ client, projectId }: HelperWidgetProps): ReactElement {
  const t = useT();
  const [locale] = useLocale();
  const bridge = useOptionalHelperBridge();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const toggleRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const panelId = useId();
  const titleId = useId();
  const inputId = useId();
  const hintId = useId();
  const chat = useHelperChat({ client, projectId, locale, bridge });

  // Focus moves into the panel on open and returns to the toggle on close.
  useEffect(() => {
    if (open) inputRef.current?.focus();
    else if (wasOpen.current) toggleRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    const log = logRef.current;
    if (log !== null) log.scrollTop = log.scrollHeight;
  }, [chat.messages, chat.pending]);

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
    if (event.key === 'Escape' && open && !event.defaultPrevented) {
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div
      className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-3"
      data-helper-widget=""
      onKeyDown={onKeyDown}
    >
      {open ? (
        <section
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          className="flex h-[32rem] max-h-[calc(100dvh-7rem)] w-[24rem] max-w-[calc(100vw-2rem)] flex-col overflow-y-auto overflow-x-hidden rounded-lg border border-line bg-raised text-on-surface shadow-overlay"
        >
          <header className="flex items-start gap-3 border-b border-line px-4 py-3">
            <HelperMascot size={36} />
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
          </header>

          <div
            ref={logRef}
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            aria-label={t('helper.conversation')}
            tabIndex={0}
            className="min-h-20 flex-1 overflow-auto p-4"
          >
            {chat.messages.length === 0 ? (
              <p className="m-0 text-sm text-muted">{t('helper.empty')}</p>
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
              <p role="status" className="m-0 py-1 text-sm text-muted">
                {t('helper.thinking')}
              </p>
            ) : null}
            {chat.error === null ? null : <ErrorMessage error={chat.error} onRetry={chat.retry} />}
          </div>

          <form onSubmit={submit} className="flex flex-col gap-1 border-t border-line p-3">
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

          <HelperMemorySection client={client} projectId={projectId} />
        </section>
      ) : null}

      <button
        ref={toggleRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={t('helper.toggle')}
        className="inline-flex size-16 items-center justify-center rounded-full border-2 border-primary bg-surface shadow-overlay hover:bg-primary-container motion-safe:transition-colors"
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        <HelperMascot size={44} />
      </button>
    </div>
  );
}
