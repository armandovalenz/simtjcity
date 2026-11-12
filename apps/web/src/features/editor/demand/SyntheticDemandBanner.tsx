// Synthetic_Demand_Banner (Requirement 22.19, product truthfulness rule 1): "SYNTHETIC DEMAND" with
// the assumption note, as text, for every role, sticky at the top of the demand panel.
import type { ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';

export function SyntheticDemandBanner(props: { readonly sticky?: boolean }): ReactElement {
  const t = useEditorT();
  return (
    <div
      role="note"
      style={{
        position: props.sticky === false ? 'static' : 'sticky',
        top: 0,
        zIndex: 1,
        background: 'var(--label-bg)',
        color: 'var(--label-fg)',
        border: '2px solid var(--label-fg)',
        padding: '4px 8px',
      }}
    >
      <strong>{t('editor.demand.syntheticLabel')}</strong>{' '}
      <span>{t('editor.demand.assumptionNote')}</span>
    </div>
  );
}
