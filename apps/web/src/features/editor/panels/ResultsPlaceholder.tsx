// Results area: empty by design. The editor never shows capacity, flow, cost or impact estimates
// (truthfulness rules 2 and 5); metrics exist only after a run produced a result manifest.
import type { ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { BODY_TEXT, PANEL_HEADING, PANEL_SECTION } from '../styles';
export function ResultsPlaceholder(): ReactElement {
  const t = useEditorT();
  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-results-h" data-testid="results-empty">
      <h3 className={PANEL_HEADING} id="ed-results-h">
        {t('editor.shell.results.heading')}
      </h3>
      <p className={BODY_TEXT}>{t('editor.shell.results.empty')}</p>
      <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0">
        {(['editor.v3.results.capacity', 'editor.v3.results.delay'] as const).map((key) => (
          <li key={key} className="rounded-md bg-sunken p-3">
            <p className="m-0 text-xs text-muted">{t(key)}</p>
            <p className="m-0 text-sm font-medium text-on-surface">
              {t('editor.v3.results.afterSim')}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
