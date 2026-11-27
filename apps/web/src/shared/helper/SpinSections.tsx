// Collapsible sections above the conversation: page help, glossary questions and shortcuts.
// Memory has its own section (`HelperMemorySection`). Only one section is open at a time.
import { useId, type ReactElement, type ReactNode } from 'react';
import { useT, type MessageKey } from '../i18n/i18n';
import { Icon } from '../icons/Icon';
import type { SpinSection } from './SpinToolbar';
export type SpinHelpTopic = 'editor' | 'playback' | 'comparison' | 'members' | 'general';
/** Maps a shell route ID to its help topic; anything unlisted gets the general help. */
export function helpTopicForRoute(routeId: string | undefined): SpinHelpTopic {
  if (routeId === 'editor') return 'editor';
  if (routeId === 'playback' || routeId === 'live') return 'playback';
  if (routeId === 'comparison') return 'comparison';
  if (routeId === 'members') return 'members';
  return 'general';
}
const HELP_KEY: Readonly<Record<SpinHelpTopic, MessageKey>> = {
  editor: 'helper.helpEditor',
  playback: 'helper.helpPlayback',
  comparison: 'helper.helpComparison',
  members: 'helper.helpMembers',
  general: 'helper.helpGeneral',
};
const GLOSSARY_KEYS = [
  'helper.glossaryQ1',
  'helper.glossaryQ2',
  'helper.glossaryQ3',
  'helper.glossaryQ4',
] as const satisfies readonly MessageKey[];
export function CollapsibleSection({
  id,
  title,
  open,
  onToggle,
  children,
}: {
  readonly id: SpinSection;
  readonly title: string;
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
  readonly children: ReactNode;
}): ReactElement {
  const bodyId = useId();
  return (
    <section aria-label={title} className="border-b border-line">
      <h3 className="m-0 text-sm">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          data-section-toggle={id}
          onClick={() => {
            onToggle(!open);
          }}
          className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left font-medium"
        >
          <span>{title}</span>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} />
        </button>
      </h3>
      {/* Focusable so keyboard users can scroll it when the text is taller than 14 rem. */}
      <div
        id={bodyId}
        hidden={!open}
        {...(open ? { role: 'region', 'aria-label': title, tabIndex: 0 } : {})}
        className="max-h-56 overflow-auto px-4 pb-3 text-sm"
      >
        {open ? children : null}
      </div>
    </section>
  );
}
export function HelpBody({ topic }: { readonly topic: SpinHelpTopic }): ReactElement {
  const t = useT();
  return (
    <>
      <p className="m-0 mb-3 max-w-[70ch] leading-relaxed">{t(HELP_KEY[topic])}</p>
      <h4 className="m-0 mb-1 text-xs font-semibold">{t('helper.aboutTitle')}</h4>
      <p className="m-0 max-w-[70ch] text-xs leading-relaxed text-muted">{t('helper.aboutBody')}</p>
    </>
  );
}
export function GlossaryBody({
  disabled,
  onAsk,
}: {
  readonly disabled: boolean;
  readonly onAsk: (question: string) => void;
}): ReactElement {
  const t = useT();
  return (
    <>
      <p className="m-0 mb-2 text-xs text-muted">{t('helper.glossaryIntro')}</p>
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {GLOSSARY_KEYS.map((key) => (
          <li key={key}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                onAsk(t(key));
              }}
              className="rounded-full border border-line-strong bg-surface px-3 py-1 text-left text-sm hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-60 motion-safe:transition-colors"
            >
              {t(key)}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
export function ShortcutsBody(): ReactElement {
  const t = useT();
  const rows: readonly (readonly [MessageKey, MessageKey])[] = [
    ['helper.keyEnter', 'helper.shortcutSend'],
    ['helper.keyShiftEnter', 'helper.shortcutNewline'],
    ['helper.keyEsc', 'helper.shortcutClose'],
    ['helper.keyArrows', 'helper.shortcutMenuMove'],
    ['helper.keyHomeEnd', 'helper.shortcutMenuEnds'],
    ['helper.keyLeftRight', 'helper.shortcutResize'],
  ];
  return (
    <>
      <p className="m-0 mb-2 text-xs text-muted">{t('helper.shortcutsIntro')}</p>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
        {rows.map(([keys, action]) => (
          <div key={keys} className="contents">
            <dt>
              <kbd className="rounded border border-line-strong bg-sunken px-1.5 py-0.5 font-mono text-xs">
                {t(keys)}
              </kbd>
            </dt>
            <dd className="m-0">{t(action)}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
