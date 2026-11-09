// Locale-aware formatting (Requirement 15.11 to 15.13, WS-11). Used for display only: API payloads,
// identifiers, logs and stored values never pass through these functions.
import type { Locale } from './locale';

export const DISPLAY_TIME_ZONE = 'America/Tijuana';

export type FormatUnit = 'second' | 'minute' | 'meter' | 'kilometer' | 'kilometer-per-hour';

const numberFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function numberFormat(locale: Locale, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(opts)}`;
  let f = numberFormats.get(key);
  if (f === undefined) {
    f = new Intl.NumberFormat(locale, opts);
    numberFormats.set(key, f);
  }
  return f;
}

function dateFormat(locale: Locale, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const withZone: Intl.DateTimeFormatOptions = { ...opts, timeZone: DISPLAY_TIME_ZONE };
  const key = `${locale}|${JSON.stringify(withZone)}`;
  let f = dateFormats.get(key);
  if (f === undefined) {
    f = new Intl.DateTimeFormat(locale, withZone);
    dateFormats.set(key, f);
  }
  return f;
}

export function formatNumber(
  locale: Locale,
  value: number,
  opts: Intl.NumberFormatOptions = {},
): string {
  return numberFormat(locale, opts).format(value);
}

/** `ratio` 0.25 formats as 25 %. */
export function formatPercent(locale: Locale, ratio: number, digits = 0): string {
  return numberFormat(locale, {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(ratio);
}

export function formatUnit(locale: Locale, value: number, unit: FormatUnit): string {
  return numberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value);
}

const DEFAULT_DATE_TIME: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZoneName: 'short',
};

/** Formats an ISO instant in `America/Tijuana`. */
export function formatDateTime(
  locale: Locale,
  iso: string,
  opts: Intl.DateTimeFormatOptions = {},
): string {
  return dateFormat(locale, { ...DEFAULT_DATE_TIME, ...opts }).format(new Date(iso));
}

/** Wall-clock label of a simulated clock instant, in `America/Tijuana` (15.12). */
export function formatSimClock(locale: Locale, epochMs: number): string {
  return dateFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(epochMs));
}
