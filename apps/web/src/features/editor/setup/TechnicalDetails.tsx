// Technical_Details (scenario-setup-ux R2.2, R2.3): a collapsed disclosure that holds the original
// SUMO or contract term, the full IDs and SUMO counts, so "where did this come from?" stays one
// click away. It is the only place those appear as primary text.
import type { ReactElement, ReactNode } from 'react';
import { useT } from '../../../shared';
import { SUMMARY_STYLE } from './styles';
export function TechnicalDetails(props: {
  readonly children?: ReactNode;
  readonly id?: string;
}): ReactElement {
  const t = useT();
  return (
    <details id={props.id}>
      <summary style={SUMMARY_STYLE}>{t('editor.setup.technical.summary')}</summary>
      {props.children ?? <p>{t('editor.setup.technical.empty')}</p>}
    </details>
  );
}
