// Class strings shared by the editor panels (ADR-012). Tailwind utilities over the theme tokens
// only: no arbitrary colors. Shared UI components (Button, Banner, Panel, DataChip) come from
// `src/shared`; this file only names the repeated layout and text patterns of the mockups
// (design/screens/02-editor-2d-roads, 03-editor-2d-transit).
export const PANEL_SECTION =
  'flex min-w-0 shrink-0 flex-col gap-3 rounded-lg border border-line bg-raised p-4 shadow-sm';
export const PANEL_HEADING = 'm-0 font-headline text-lg font-semibold text-on-surface';
export const PANEL_SUBHEADING = 'm-0 font-headline text-base font-semibold text-on-surface';
export const BODY_TEXT = 'm-0 text-sm text-on-surface';
export const MUTED_TEXT = 'm-0 text-xs text-muted';
export const FIELD_ROW = 'flex flex-col gap-1 text-sm text-on-surface';
export const INLINE_ROW = 'flex flex-wrap items-center gap-2';
export const FIELDSET =
  'm-0 flex flex-col gap-2 rounded-md border border-line p-3 text-sm text-on-surface';
export const LEGEND = 'px-1 text-xs font-semibold uppercase tracking-wide text-muted';
export const RADIO_LABEL = 'flex min-h-9 items-center gap-2 text-sm text-on-surface';
export const LIST = 'm-0 flex list-none flex-col gap-1 p-0 text-sm text-on-surface';
export const BULLET_LIST = 'm-0 flex list-disc flex-col gap-1 pl-5 text-sm text-on-surface';
export const LIST_ITEM = 'rounded-md border border-line bg-sunken px-3 py-2';
export const TABLE = 'w-full border-collapse text-left text-sm text-on-surface';
export const TABLE_CAPTION =
  'pb-2 text-left text-xs font-semibold uppercase tracking-wide text-muted';
export const TH = 'border-b border-line-strong px-2 py-1 text-xs font-semibold text-muted';
export const TD = 'border-b border-line px-2 py-1 align-top';
export const ALERT_BOX =
  'rounded-md border border-danger-text bg-sunken p-3 text-sm text-on-surface';
