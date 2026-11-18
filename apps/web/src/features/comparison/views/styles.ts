// Shared class names (Tailwind utilities over the design tokens, ADR-012). No rule selects on an
// outcome: every outcome cell has the same class (Requirements 9.7, 11.3).
export const CELL_CLASS = 'px-3 py-2 text-right align-top tabular-nums';
export const TABLE_WRAP_CLASS = 'overflow-x-auto rounded-lg border border-line bg-raised';
export const TABLE_CLASS = 'w-full border-collapse text-sm';
export const CAPTION_CLASS = 'px-3 py-2 text-left font-headline text-lg font-semibold';
export const TH_CLASS = 'border-b border-line-strong bg-sunken px-3 py-2 text-left font-semibold';
export const TH_NUM_CLASS =
  'border-b border-line-strong bg-sunken px-3 py-2 text-right font-semibold';
export const ROW_HEADER_CLASS = 'px-3 py-2 text-left font-medium align-top';
export const ROW_CLASS = 'border-b border-line last:border-b-0';
export const TEXT_CELL_CLASS = 'px-3 py-2 align-top';
export const H2_CLASS = 'mb-3 mt-0';
export const H3_CLASS = 'mb-2 mt-6';
export const LIST_CLASS = 'm-0 list-none space-y-2 p-0';
export const LINK_CLASS = 'text-primary underline underline-offset-2';
