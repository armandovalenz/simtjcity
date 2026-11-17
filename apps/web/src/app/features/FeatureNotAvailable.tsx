// Shown when a Feature_Module's entry is not part of this build. Plain status text: no success
// indicator, no placeholder metric (12.3).
import type { ReactElement } from 'react';
import { useT } from '../../shared/i18n/i18n';
import { Banner, PageContainer } from '../../shared/ui';

export function FeatureNotAvailable(): ReactElement {
  const t = useT();
  return (
    <PageContainer>
      <Banner>
        <p className="m-0">{t('common.featureNotAvailable')}</p>
      </Banner>
    </PageContainer>
  );
}
