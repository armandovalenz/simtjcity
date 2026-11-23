// About page: logo, one-line description with the synthetic/simulated disclosure, the creator and
// the software and data credits. Public, so it is reachable from the sign-in screen and from the
// Account_Menu. The credits are data (`shared/about/credits.ts`); this component only renders them.
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { DECORATIVE_ALT, LOGO_LARGE_URL } from '../../shared/brand';
import {
  CREDITS,
  CREDIT_GROUPS,
  OSM_ATTRIBUTION,
  OSM_COPYRIGHT_URL,
  type Credit,
  type CreditGroup,
  type CreditId,
} from '../../shared/about/credits';
import { useT, type MessageKey } from '../../shared/i18n/i18n';
import { Banner, PageHeader, Panel } from '../../shared/ui';
import { HOME_PATH } from '../paths';

const GROUP_HEADING = {
  software: 'about.groupSoftware',
  data: 'about.groupData',
  services: 'about.groupServices',
  assets: 'about.groupAssets',
} as const satisfies Record<CreditGroup, MessageKey>;

function roleKey(id: CreditId): MessageKey {
  return `about.role_${id}`;
}

function CreditItem({ credit }: { readonly credit: Credit }): ReactElement {
  const t = useT();
  return (
    <li className="flex flex-col gap-0.5 py-2">
      <a href={credit.url} target="_blank" rel="noopener noreferrer" className="font-medium">
        {credit.name}
        <span className="sr-only">{t('about.opensInNewTab')}</span>
      </a>
      <span className="text-muted">{t(roleKey(credit.id as CreditId))}</span>
      <span className="text-sm text-muted">
        {t('about.licenseLine', { license: credit.licence })}
      </span>
    </li>
  );
}

export function AboutPage(): ReactElement {
  const t = useT();
  return (
    <div className="flex flex-col gap-6">
      <p className="m-0">
        <Link to={HOME_PATH}>{t('about.backLink')}</Link>
      </p>
      <Panel>
        <div className="flex items-start gap-4">
          <img
            src={LOGO_LARGE_URL}
            alt={DECORATIVE_ALT}
            width={96}
            height={96}
            className="size-24 rounded-xl"
          />
          <div className="min-w-0">
            <PageHeader title={t('titles.about')} />
            <p className="m-0">{t('about.description')}</p>
            <p className="mb-0 mt-2 text-muted">{t('about.creator')}</p>
          </div>
        </div>
        <Banner tone="info" role={null} className="mt-4">
          {t('about.disclaimer')}
        </Banner>
      </Panel>
      <Panel aria-labelledby="about-credits-heading">
        <h2 id="about-credits-heading" className="mt-0">
          {t('about.creditsHeading')}
        </h2>
        <p className="mt-0 text-muted">{t('about.creditsIntro')}</p>
        <p className="font-medium">
          <a href={OSM_COPYRIGHT_URL} target="_blank" rel="noopener noreferrer">
            {OSM_ATTRIBUTION}
          </a>
        </p>
        {CREDIT_GROUPS.map((group) => (
          <section key={group} aria-labelledby={`about-group-${group}`}>
            <h3 id={`about-group-${group}`}>{t(GROUP_HEADING[group])}</h3>
            {group === 'assets' ? <p className="mt-0 text-muted">{t('about.assetsNote')}</p> : null}
            <ul className="m-0 list-none divide-y divide-line p-0">
              {CREDITS.filter((c) => c.group === group).map((c) => (
                <CreditItem key={c.id} credit={c} />
              ))}
            </ul>
          </section>
        ))}
      </Panel>
    </div>
  );
}
