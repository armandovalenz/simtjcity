// The AI Helper mascot: a robot wearing a yellow engineer hard hat. A plain, self-contained SVG
// with no external assets and no dependencies, so it is easy to swap: keep the props and replace
// the shapes. Pass `label` for a standalone image; omit it when text next to the mascot already
// names it, and the SVG is hidden from assistive technology.
import { useId, type ReactElement } from 'react';

export interface HelperMascotProps {
  /** Accessible name. When absent the mascot is decorative (`aria-hidden`). */
  readonly label?: string;
  /** Pixel size of the square drawing. Default 40. */
  readonly size?: number;
  readonly className?: string;
}

// Colors come from the shared tokens (`a11y/tokens.css`, `--mascot-*`). `var()` does not work in an
// SVG presentation attribute, so they are applied through `style`. The dark outline carries the
// 3:1 non-text contrast of the yellow hat against light surfaces (WCAG 1.4.11); the token tests
// check each pair.
const HAT = { fill: 'var(--mascot-hat)', stroke: 'var(--mascot-line)' } as const;
const HAT_SHADE = { fill: 'var(--mascot-hat-shade)' } as const;
const BODY = { fill: 'var(--mascot-body)', stroke: 'var(--mascot-line)' } as const;
const LINE = { stroke: 'var(--mascot-line)' } as const;
const LINE_FILL = { fill: 'var(--mascot-line)' } as const;
const EYE_WHITE = { fill: 'var(--mascot-eye-white)', stroke: 'var(--mascot-line)' } as const;
const EYE = { fill: 'var(--mascot-eye)' } as const;

export function HelperMascot({ label, size = 40, className }: HelperMascotProps): ReactElement {
  const titleId = useId();
  const labelled = label !== undefined && label !== '';
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={className}
      data-testid="helper-mascot"
      {...(labelled
        ? { role: 'img', 'aria-labelledby': titleId }
        : { 'aria-hidden': true, focusable: 'false' })}
    >
      {labelled ? <title id={titleId}>{label}</title> : null}
      {/* Antenna */}
      <line x1="32" y1="6" x2="32" y2="13" style={LINE} strokeWidth="2.5" />
      <circle cx="32" cy="5" r="2.5" style={EYE} />
      {/* Hard hat: dome, ridge and brim */}
      <path d="M13 31a19 19 0 0 1 38 0z" style={HAT} strokeWidth="2" />
      <rect x="28" y="12" width="8" height="19" rx="2" style={HAT_SHADE} />
      <rect x="8" y="30" width="48" height="6" rx="3" style={HAT} strokeWidth="2" />
      {/* Head */}
      <rect x="14" y="36" width="36" height="22" rx="7" style={BODY} strokeWidth="2" />
      {/* Eyes */}
      <circle cx="24" cy="46" r="4" style={EYE_WHITE} strokeWidth="1.5" />
      <circle cx="40" cy="46" r="4" style={EYE_WHITE} strokeWidth="1.5" />
      <circle cx="24" cy="46" r="2" style={EYE} />
      <circle cx="40" cy="46" r="2" style={EYE} />
      {/* Mouth */}
      <path d="M26 53h12" style={LINE} strokeWidth="2" strokeLinecap="round" />
      {/* Ear bolts */}
      <circle cx="12" cy="47" r="2.5" style={LINE_FILL} />
      <circle cx="52" cy="47" r="2.5" style={LINE_FILL} />
    </svg>
  );
}
