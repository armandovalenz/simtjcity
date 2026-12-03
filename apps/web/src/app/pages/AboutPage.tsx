// About page: logo, one-line description with the synthetic/simulated disclosure, the creator, then
// what you can do (plan, save, simulate, replay, compare), what you get, Spín and its approval
// rule, what results mean and don't mean, and the software and data credits. Public, so it is
// reachable from the sign-in screen and from the Account_Menu. The credits are data
// (`shared/about/credits.ts`); this component only renders them.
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
import { SpinLogo } from '../../shared/helper/SpinLogo';
import { useT, type MessageKey } from '../../shared/i18n/i18n';
import { Banner, PageHeader, Panel } from '../../shared/ui';
import { HOME_PATH } from '../paths';

const GROUP_HEADING = {
  software: 'about.groupSoftware',
  data: 'about.groupData',
  services: 'about.groupServices',
  assets: 'about.groupAssets',
} as const satisfies Record<CreditGroup, MessageKey>;

/** The workflow, in order: a short bold term and its sentence. */
const FLOW_STEPS = [
  ['about.doPlanTerm', 'about.doPlanBody'],
  ['about.doSaveTerm', 'about.doSaveBody'],
  ['about.doSimulateTerm', 'about.doSimulateBody'],
  ['about.doReplayTerm', 'about.doReplayBody'],
  ['about.doCompareTerm', 'about.doCompareBody'],
] as const satisfies readonly (readonly [MessageKey, MessageKey])[];

const OUTCOMES = [
  'about.outcomeVersions',
  'about.outcomeRun',
  'about.outcomeReplay',
  'about.outcomeDeltas',
  'about.outcomeProvenance',
] as const satisfies readonly MessageKey[];

/** Truthfulness limits (product.md): potential effects only, synthetic, simulated, comparability
 *  gate, failed runs shown as failed. */
const MEANING = [
  'about.meaningPotential',
  'about.meaningSynthetic',
  'about.meaningSimulated',
  'about.meaningComparable',
  'about.meaningFailed',
] as const satisfies readonly MessageKey[];

const LIST = 'm-0 flex max-w-[70ch] flex-col gap-2 pl-5 leading-relaxed';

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
      <Panel aria-labelledby="about-do-heading">
        <h2 id="about-do-heading" className="mt-0">
          {t('about.doHeading')}
        </h2>
        <p className="mt-0 max-w-[70ch] text-muted">{t('about.doIntro')}</p>
        <ol className={LIST}>
          {FLOW_STEPS.map(([term, body]) => (
            <li key={term}>
              <strong className="font-semibold">{t(term)}</strong> {t(body)}
            </li>
          ))}
        </ol>
      </Panel>
      <Panel aria-labelledby="about-outcomes-heading">
        <h2 id="about-outcomes-heading" className="mt-0">
          {t('about.outcomesHeading')}
        </h2>
        <ul className={LIST}>
          {OUTCOMES.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
      </Panel>
      <Panel aria-labelledby="about-spin-heading">
        <div className="flex items-start gap-4">
          <SpinLogo size={48} />
          <div className="min-w-0">
            <h2 id="about-spin-heading" className="mt-0">
              {t('about.spinHeading')}
            </h2>
            <p className="mt-0 max-w-[70ch] leading-relaxed">{t('about.spinBody')}</p>
            <p className="max-w-[70ch] font-medium leading-relaxed">{t('about.spinApproval')}</p>
            <p className="mb-0 max-w-[70ch] text-sm leading-relaxed text-muted">
              {t('helper.aboutBody')}
            </p>
          </div>
        </div>
      </Panel>
      <Panel aria-labelledby="about-meaning-heading">
        <h2 id="about-meaning-heading" className="mt-0">
          {t('about.meaningHeading')}
        </h2>
        <ul className={LIST}>
          {MEANING.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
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
