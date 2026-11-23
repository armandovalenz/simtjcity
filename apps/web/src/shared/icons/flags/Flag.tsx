// Inline SVG flags (US, Mexico), simplified to read at 16 to 20 px. No emoji: regional-indicator
// flags do not render on Windows. Decorative (aria-hidden) unless `label` is given, in which case
// the flag is `role="img"` with that accessible name. Next to the country or language name, omit
// `label`.
import type { ReactElement, ReactNode, SVGProps } from 'react';
import type { Locale } from '../../i18n/locale';
export interface FlagProps extends Omit<SVGProps<SVGSVGElement>, 'children' | 'aria-label'> {
  /** Accessible name. Omit when the flag sits next to text that already names it. */
  readonly label?: string;
  /** Pixel height; width follows the 3:2 box. Default 14. */
  readonly size?: 12 | 14 | 16 | 20;
}
function Frame({
  label,
  size = 14,
  children,
  ...rest
}: FlagProps & { readonly children: ReactNode }): ReactElement {
  const height = size;
  const width = Math.round((size * 3) / 2);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={width}
      height={height}
      viewBox="0 0 24 16"
      className="shrink-0 rounded-[2px]"
      {...(label === undefined
        ? { 'aria-hidden': true, focusable: 'false' }
        : { role: 'img', 'aria-label': label })}
      {...rest}
    >
      {children}
      {/* A hairline keeps the white band visible on a white surface. */}
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="15"
        rx="1.5"
        fill="none"
        stroke="#202124"
        strokeOpacity="0.35"
      />
    </svg>
  );
}
export function FlagUS(props: FlagProps): ReactElement {
  const stripes = [0, 1, 2, 3, 4, 5, 6].map((i) => (
    <rect
      key={i}
      y={(i * 16) / 7}
      width="24"
      height={16 / 7}
      fill={i % 2 === 0 ? '#B22234' : '#FFFFFF'}
    />
  ));
  const stars = [0, 1, 2].flatMap((row) =>
    [0, 1, 2].map((col) => (
      <circle
        key={`${String(row)}${String(col)}`}
        cx={2 + col * 3}
        cy={2 + row * 2.8}
        r="0.7"
        fill="#FFFFFF"
      />
    )),
  );
  return (
    <Frame {...props}>
      {stripes}
      <rect width="10.5" height="9.2" fill="#3C3B6E" />
      {stars}
    </Frame>
  );
}
export function FlagMX(props: FlagProps): ReactElement {
  return (
    <Frame {...props}>
      <rect width="8" height="16" fill="#006847" />
      <rect x="8" width="8" height="16" fill="#FFFFFF" />
      <rect x="16" width="8" height="16" fill="#CE1126" />
      {/* Simplified coat of arms: a brown eagle disc over a green wreath arc. */}
      <circle cx="12" cy="8" r="2.4" fill="#8C6A3B" />
      <path
        d="M9.6 9.6a3 3 0 0 0 4.8 0"
        fill="none"
        stroke="#006847"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
    </Frame>
  );
}
/** The flag for a UI locale: `en-US` shows the US flag, `es-MX` the Mexican flag. */
export function Flag({ locale, ...props }: FlagProps & { readonly locale: Locale }): ReactElement {
  return locale === 'es-MX' ? <FlagMX {...props} /> : <FlagUS {...props} />;
}
