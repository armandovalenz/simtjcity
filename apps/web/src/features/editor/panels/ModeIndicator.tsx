// ModeIndicator: which thing is open (study area, or scenario and version), whether there are
// unsaved changes, and a version switcher. Versions of a scenario are numbered monotonically
// without gaps, so `v000001..head` are all the versions that exist; switching is a search-param
// change that the store provider turns into a session reload (the unsaved guard asks first).
import { VersionIdSchema } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { Icon, buttonClass } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { guardDirty } from '../session/unsaved-guard';
import { useAvailability, useEditorState } from '../session/store';
/** Pure: `v000001` to the head, ascending. Empty for a head that is not a version ID. */
export function versionIdsUpTo(head: string): string[] {
  if (!VersionIdSchema.safeParse(head).success) return [];
  const last = Number(head.slice(1));
  return Array.from({ length: last }, (_, i) => `v${String(i + 1).padStart(6, '0')}`);
}
/** Pure: the search string of a link that opens one version of a scenario in the editor. */
export function versionSearch(scenarioId: string, versionId: string, areaId?: string): string {
  const params = new URLSearchParams({ scenarioId, versionId });
  if (areaId !== undefined) params.set('areaId', areaId);
  return `?${params.toString()}`;
}

export function ModeIndicator(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const availability = useAvailability();
  if (state.load.kind !== 'ready') return null;
  const dirty = guardDirty(state, availability['zones.save']);
  const version = state.version;
  const versions = version === null ? [] : versionIdsUpTo(version.scenario.headVersionId);
  const areaId = version?.scenario.areaId ?? state.route.areaId;
  return (
    <div
      role="region"
      aria-label={t('editor.mode.versionLabel')}
      data-testid="mode-indicator"
      className="flex min-w-0 grow basis-[28rem] flex-wrap items-center gap-3 text-sm"
    >
      <Link className="inline-flex items-center gap-1 text-focus underline" to={{ search: '' }}>
        <Icon name="chevron-left" size={14} />
        {t('editor.mode.back')}
      </Link>
      <nav aria-label={t('editor.shell.breadcrumb')}>
        <ol className="m-0 flex list-none items-center gap-1 p-0 text-muted">
          <li>{state.area?.area.name ?? areaId ?? ''}</li>
          {state.selection === null ? null : (
            <li aria-current="location" className="before:mr-1 before:content-['›']">
              {state.selection.id}
            </li>
          )}
        </ol>
      </nav>
      <span
        data-testid="mode-chip"
        className="rounded-full border border-line bg-sunken px-2 py-0.5 text-xs font-semibold"
      >
        {availability.save ? t('editor.shell.mode.edit') : t('editor.shell.mode.readOnly')}
      </span>
      <strong className="mr-auto" data-mode={version === null ? 'area' : 'version'}>
        {version === null
          ? t('editor.mode.area')
          : t('editor.mode.version', {
              name: version.scenario.name,
              versionId: version.version.versionId,
            })}
      </strong>
      <span
        role="status"
        data-dirty={dirty}
        className="rounded-full border border-line bg-sunken px-2 py-0.5 text-xs"
      >
        {dirty ? t('editor.shell.draftUnsaved') : t('editor.mode.saved')}
      </span>
      {version !== null && versions.length > 1 ? (
        <nav aria-label={t('editor.mode.switchVersion')} className="flex flex-wrap gap-1">
          {versions.map((id) => (
            <Link
              key={id}
              className={buttonClass('secondary')}
              aria-current={id === version.version.versionId ? 'page' : undefined}
              to={{ search: versionSearch(version.scenario.scenarioId, id, areaId) }}
            >
              {id}
            </Link>
          ))}
        </nav>
      ) : null}
    </div>
  );
}
