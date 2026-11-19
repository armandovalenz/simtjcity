// Map colors of the network overlay, all derived from the design tokens (`shared/a11y/tokens`,
// mirrored in `tokens.css`). MapLibre needs literal colors, so they are read from `COLOR_TOKENS`,
// which `theme.test.ts` keeps equal to the CSS custom properties. Light basemap: dark asphalt roads
// with grey casing, white markings, blue selection with a white halo (design/screens/02).
import { COLOR_TOKENS } from '../../../shared/a11y/tokens';

export const MAP_COLOR = Object.freeze({
  /** Asphalt: lane, edge line, connection and junction fill: `--on-surface` (near black). */
  asphalt: COLOR_TOKENS['--on-surface'],
  /** Lane fill (vehicle lanes): asphalt. */
  laneFill: COLOR_TOKENS['--on-surface'],
  /** Selection and hover halo on asphalt: `--surface` (white). */
  halo: COLOR_TOKENS['--surface'],
  /** Lane casing and low-zoom edge line: `--border-strong` (3:1 on white and on the basemap). */
  casing: COLOR_TOKENS['--border-strong'],
  /** Lane separators, arrows and bus label ink: `--surface` (white on asphalt). */
  marking: COLOR_TOKENS['--surface'],
  /** Map text and icon ink: `--on-surface`. */
  ink: COLOR_TOKENS['--on-surface'],
  /** Bus-only lanes: `--on-primary-container` (dark blue, never a data color). */
  busLane: COLOR_TOKENS['--on-primary-container'],
  /** Lanes that are closed or not for motor vehicles, when shown: `--border-strong`. */
  auxLane: COLOR_TOKENS['--border-strong'],
  /** Context edges outside the study area: `--border-strong`. */
  context: COLOR_TOKENS['--border-strong'],
  /** Selection glow and ring: `--primary`. */
  selected: COLOR_TOKENS['--primary'],
  /** Traffic-light controlled connections: `--primary-hover`. */
  tls: COLOR_TOKENS['--primary-hover'],
  /** Halo behind map text and fill of map handles: `--map-overlay-bg`. */
  textHalo: COLOR_TOKENS['--map-overlay-bg'],
  /** Validation issue highlight: `--danger`. */
  issue: COLOR_TOKENS['--danger'],
  /** User change outline and surrounding zones: `--on-warning-container`. */
  change: COLOR_TOKENS['--on-warning-container'],
  /** Proposal preview and desire lines: `--replay-fg`. */
  preview: COLOR_TOKENS['--replay-fg'],
  /** Transit route: `--live-fg`. */
  route: COLOR_TOKENS['--live-fg'],
  /** Internal zone outline: `--on-primary-container`. */
  zone: COLOR_TOKENS['--on-primary-container'],
} as const);
