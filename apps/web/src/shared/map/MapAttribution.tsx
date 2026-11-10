// Always-visible, non-collapsible attribution overlay (Requirement 8.4).
import type { ReactElement } from 'react';
import { useRuntimeConfig } from '../config/runtime-config';
import { useT } from '../i18n/i18n';
import { composeAttribution } from './attribution';

export function MapAttribution(): ReactElement {
  const t = useT();
  const { tileAttribution } = useRuntimeConfig();
  const segments = composeAttribution(tileAttribution);
  return (
    <div
      role="group"
      aria-label={t('map.attributionLabel')}
      style={{
        position: 'absolute',
        right: 0,
        bottom: 0,
        display: 'flex',
        gap: '8px',
        padding: '2px 8px',
        fontSize: '12px',
        color: 'var(--on-surface)',
        background: 'var(--surface-raised)',
      }}
    >
      {segments.map((segment) =>
        segment.textKey !== undefined ? (
          segment.href !== undefined ? (
            <a key={segment.textKey} href={segment.href} target="_blank" rel="noopener noreferrer">
              {t(segment.textKey)}
            </a>
          ) : (
            <span key={segment.textKey}>{t(segment.textKey)}</span>
          )
        ) : (
          <span key={segment.text}>{segment.text}</span>
        ),
      )}
    </div>
  );
}
