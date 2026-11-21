// Synthetic_Demand_Banner (Requirement 22.19, product truthfulness rule 1): "SYNTHETIC DEMAND" with
// the assumption note, as text, for every role, sticky at the top of the demand panel.
import type { ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';

export function SyntheticDemandBanner(props: { readonly sticky?: boolean }): ReactElement {
  const t = useEditorT();
  return (
    <div
      role="note"
      className={`z-10 rounded-md border-2 border-synthetic-fg bg-synthetic-bg px-3 py-2 text-sm text-synthetic-fg ${props.sticky === false ? 'static' : 'sticky top-0'}`}
    >
      <strong>{t('editor.demand.syntheticLabel')}</strong>{' '}
      <span>{t('editor.demand.assumptionNote')}</span>
    </div>
  );
}
