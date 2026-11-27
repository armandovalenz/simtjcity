// Memory view for the AI Helper: the caller's remembered records in this project, labeled
// "context only", with clear selected and clear all.
import { useId, useRef, useState, type ReactElement } from 'react';
import { announce } from '../a11y/announce';
import { ConfirmDialog } from '../a11y/ConfirmDialog';
import type { ApiClient } from '../api/api-client';
import { ErrorMessage } from '../errors/ErrorMessage';
import { formatDateTime } from '../i18n/format';
import { useLocale, useT } from '../i18n/i18n';
import { Button } from '../ui/Button';
import { Icon } from '../icons/Icon';
import type { HelperMemoryRecord } from './helper-endpoints';
import { HELPER_MEMORY_EVENT_EXPIRY_DAYS } from './helper-memory-config';
import { useHelperMemory } from './use-helper-memory';

export interface HelperMemorySectionProps {
  readonly client: ApiClient;
  readonly projectId: string;
  /** Controlled expansion. Without it the section keeps its own state, collapsed at first. */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

function kindKey(
  kind: HelperMemoryRecord['kind'],
): 'helper.memoryKindSummary' | 'helper.memoryKindSemantic' | 'helper.memoryKindPreference' {
  if (kind === 'summary') return 'helper.memoryKindSummary';
  if (kind === 'semantic') return 'helper.memoryKindSemantic';
  return 'helper.memoryKindPreference';
}

export function HelperMemorySection({
  client,
  projectId,
  open: controlledOpen,
  onOpenChange,
}: HelperMemorySectionProps): ReactElement {
  const t = useT();
  const [locale] = useLocale();
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean): void => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  const [confirming, setConfirming] = useState(false);
  const bodyId = useId();
  const clearAllRef = useRef<HTMLButtonElement>(null);
  const memory = useHelperMemory({ client, projectId, active: open });
  const busy = memory.loading || memory.clearing;

  const finish = (deleted: number | null): void => {
    if (deleted !== null) announce(t('helper.memoryCleared', { count: String(deleted) }));
  };

  return (
    <section aria-label={t('helper.memoryTitle')} className="border-b border-line">
      <h3 className="m-0 text-sm">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          data-section-toggle="memory"
          onClick={() => {
            setOpen(!open);
          }}
          className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left font-medium"
        >
          <span>{t('helper.memoryToggle')}</span>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} />
        </button>
      </h3>
      <div id={bodyId} hidden={!open} className="max-h-56 overflow-auto px-4 pb-3">
        {open ? (
          <>
            <p className="m-0 mb-2 text-xs text-muted">{t('helper.memoryContextOnly')}</p>
            <p className="m-0 mb-2 text-xs text-muted">
              {t('helper.memoryRetention', { days: String(HELPER_MEMORY_EVENT_EXPIRY_DAYS) })}
            </p>
            {memory.error === null ? null : (
              <ErrorMessage error={memory.error} onRetry={memory.reload} />
            )}
            {memory.loading && !memory.loaded ? (
              <p role="status" className="m-0 text-sm">
                {t('common.loading')}
              </p>
            ) : null}
            {memory.loaded && memory.records.length === 0 ? (
              <p className="m-0 text-sm">{t('helper.memoryEmpty')}</p>
            ) : null}
            {memory.records.length > 0 ? (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {memory.records.map((record) => (
                  <li key={record.memoryId} className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      id={`${bodyId}-${record.memoryId}`}
                      className="mt-1 size-4"
                      checked={memory.selected.has(record.memoryId)}
                      disabled={busy}
                      onChange={() => {
                        memory.toggle(record.memoryId);
                      }}
                    />
                    <label htmlFor={`${bodyId}-${record.memoryId}`} className="min-w-0 flex-1">
                      <span className="block text-xs text-muted">
                        {t('helper.memoryRecordMeta', {
                          kind: t(kindKey(record.kind)),
                          date: formatDateTime(locale, record.createdAt),
                        })}
                      </span>
                      <span className="block break-words">{record.text}</span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : null}
            {memory.nextCursor === null ? null : (
              <Button className="mt-2" disabled={busy} onClick={memory.loadMore}>
                {t('common.loadMore')}
              </Button>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                disabled={busy || memory.selected.size === 0}
                onClick={() => {
                  void memory.clearSelected().then(finish);
                }}
              >
                {t('helper.memoryClearSelected')}
              </Button>
              <Button
                ref={clearAllRef}
                variant="danger"
                disabled={busy || memory.records.length === 0}
                onClick={() => {
                  setConfirming(true);
                }}
              >
                {t('helper.memoryClearAll')}
              </Button>
            </div>
          </>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirming}
        title={t('helper.memoryConfirmTitle')}
        body={t('helper.memoryConfirmBody')}
        confirmLabel={t('helper.memoryClearAll')}
        confirmVariant="danger"
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={() => {
          setConfirming(false);
          void memory.clearAll().then(finish);
        }}
      />
    </section>
  );
}
