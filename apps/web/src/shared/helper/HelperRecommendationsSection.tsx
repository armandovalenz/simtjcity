// The project's stored recommendations, listed from the durable `Recommendation` records. The list
// does not depend on the Helper Memory: it still shows a recommendation after its memory entry
// expired or was cleared. Text from a result is untrusted, so it renders as plain text only.
import { useState, type ReactElement } from 'react';
import { announce } from '../a11y/announce';
import { ConfirmDialog } from '../a11y/ConfirmDialog';
import type { ApiClient } from '../api/api-client';
import { ErrorMessage } from '../errors/ErrorMessage';
import { formatDateTime } from '../i18n/format';
import { useLocale, useT } from '../i18n/i18n';
import { Button } from '../ui/Button';
import type { HelperBridge } from './helper-bridge';
import type { StoredRecommendation } from './helper-endpoints';
import { PlaceChips } from './SpinDelegationCard';
import { useRecommendations } from './use-recommendations';

export interface HelperRecommendationsSectionProps {
  readonly client: ApiClient;
  readonly projectId: string;
  readonly bridge: HelperBridge | null;
  /** Sends "create a scenario from this" to Spín as a new chat message. */
  readonly onCreateScenario: (recommendationId: string) => void;
  /** True while Spín is answering, so a second message cannot start. */
  readonly busy: boolean;
}

function RecordItem({
  record,
  bridge,
  busy,
  onCreate,
  onDelete,
}: {
  readonly record: StoredRecommendation;
  readonly bridge: HelperBridge | null;
  readonly busy: boolean;
  readonly onCreate: () => void;
  readonly onDelete: () => void;
}): ReactElement {
  const t = useT();
  const [locale] = useLocale();
  return (
    <li data-stored-recommendation="" className="rounded-lg border border-line px-3 py-2 text-sm">
      <p className="m-0 mb-1 text-xs text-muted">
        {t('helper.recommendations.meta', {
          source: t(
            record.sourceAgent === 'planning'
              ? 'helper.recommendations.sourcePlanning'
              : 'helper.recommendations.sourceEvaluation',
          ),
          date: formatDateTime(locale, record.createdAt),
        })}
      </p>
      <p className="m-0 mb-1 text-xs text-muted">
        {t('helper.recommendations.scenario', {
          scenario: record.scenarioId,
          version: record.scenarioVersionId,
        })}
      </p>
      <ul className="m-0 mb-2 list-none p-0">
        {record.recommendations.map((item, i) => (
          <li key={`${String(i)}-${item.text}`} className="mb-2 last:mb-0">
            <p className="m-0 break-words">{item.text}</p>
            {item.truncated === true ? (
              <p className="m-0 mt-1 text-xs text-muted">{t('helper.recommendations.truncated')}</p>
            ) : null}
            {(item.targets ?? []).length > 0 ? (
              <PlaceChips targets={item.targets ?? []} bridge={bridge} />
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-9 px-3" disabled={busy} onClick={onCreate}>
          {t('helper.recommendations.create')}
        </Button>
        <Button className="min-h-9 px-3" variant="danger" onClick={onDelete}>
          {t('helper.recommendations.delete')}
        </Button>
      </div>
    </li>
  );
}

/** The body of the recommendations list. Mounted while the Memory view shows. */
export function HelperRecommendationsSection({
  client,
  projectId,
  bridge,
  onCreateScenario,
  busy,
}: HelperRecommendationsSectionProps): ReactElement {
  const t = useT();
  const list = useRecommendations({ client, projectId, active: true });
  const [confirmId, setConfirmId] = useState<string | null>(null);
  return (
    <section aria-labelledby="helper-recommendations-title" className="mb-4">
      <h3 id="helper-recommendations-title" className="m-0 mb-1 text-sm">
        {t('helper.recommendations.title')}
      </h3>
      <p className="m-0 mb-2 text-xs text-muted">{t('helper.recommendations.intro')}</p>
      {list.error === null ? null : <ErrorMessage error={list.error} onRetry={list.reload} />}
      {list.loading && !list.loaded ? (
        <p role="status" className="m-0 text-sm">
          {t('common.loading')}
        </p>
      ) : null}
      {list.loaded && list.records.length === 0 ? (
        <p className="m-0 text-sm">{t('helper.recommendations.empty')}</p>
      ) : null}
      {list.records.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {list.records.map((record) => (
            <RecordItem
              key={record.recommendationId}
              record={record}
              bridge={bridge}
              busy={busy}
              onCreate={() => {
                onCreateScenario(record.recommendationId);
              }}
              onDelete={() => {
                setConfirmId(record.recommendationId);
              }}
            />
          ))}
        </ul>
      ) : null}
      {list.nextCursor === null ? null : (
        <Button className="mt-2" disabled={list.loading} onClick={list.loadMore}>
          {t('common.loadMore')}
        </Button>
      )}
      <ConfirmDialog
        open={confirmId !== null}
        title={t('helper.recommendations.confirmTitle')}
        body={t('helper.recommendations.confirmBody')}
        confirmLabel={t('helper.recommendations.delete')}
        confirmVariant="danger"
        onCancel={() => {
          setConfirmId(null);
        }}
        onConfirm={() => {
          const id = confirmId;
          setConfirmId(null);
          if (id === null) return;
          void list.remove(id).then((gone) => {
            if (gone) announce(t('helper.recommendations.deleted'));
          });
        }}
      />
    </section>
  );
}
