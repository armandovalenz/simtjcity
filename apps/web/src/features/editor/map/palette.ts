// Map colors of the network overlay. Chrome-like colors come from the design tokens
// (`shared/a11y/tokens`, design/DESIGN.md); the two data colors below are reserved for data and
// have no token: the issue red of the validation highlight and the AI-proposal violet.
import { COLOR_TOKENS } from '../../../shared/a11y/tokens';

export const MAP_COLOR = Object.freeze({
  /** Lane and junction fill: `--surface-overlay`. */
  laneFill: COLOR_TOKENS['--surface-overlay'],
  /** Lane casing and low-zoom edge line: `--surface-sunken`. */
  casing: COLOR_TOKENS['--surface-sunken'],
  /** Lane separators and arrows: `--on-surface`. */
  marking: COLOR_TOKENS['--on-surface'],
  /** Bus-only lanes: `--primary-hover` (blue-violet, never a data color). */
  busLane: COLOR_TOKENS['--primary-hover'],
  /** Lanes that are closed or not for motor vehicles, when shown: `--border-strong`. */
  auxLane: COLOR_TOKENS['--border-strong'],
  /** Context edges outside the study area: `--border-strong`. */
  context: COLOR_TOKENS['--border-strong'],
  /** Selection glow and ring: `--primary`. */
  selected: COLOR_TOKENS['--primary'],
  /** Traffic-light controlled connections: `--focus-ring`. */
  tls: COLOR_TOKENS['--focus-ring'],
  /** Halo behind map text: `--surface-sunken`. */
  textHalo: COLOR_TOKENS['--surface-sunken'],
  /** Validation issue highlight (data red; no token). */
  issue: '#b42318',
  /** User change outline (no token). */
  change: '#7a2e0e',
  /** Proposal preview (no token). */
  preview: '#5b21b6',
  /** Transit route (data green; no token). */
  route: '#0f6b3a',
} as const);
