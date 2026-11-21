// Feature-local Message_Catalog for the keys of Requirements 18 to 25 (G-05). The shell's
// catalog (`src/shared/i18n`) is owned by web-shell-agent and these keys are not in it yet, so the
// editor resolves them here, in both locales, with the same `{placeholder}` rule the shell uses.
// A key that the shell already has is read from the shell. When the G-05 PR lands, the two JSON
// files move into the shell catalog and `isLocalKey` stops matching; callers do not change.
import { useCallback } from 'react';
import { useLocale, useT, type Locale, type MessageKey, type Translated } from '../../../shared';
import en from './en-US.json';
import es from './es-MX.json';

export type LocalMessageKey = keyof typeof en;
/** A key the editor may translate: the shell's catalog or this feature's. */
export type EditorMessageKey = MessageKey | LocalMessageKey;
export type MessageParams = Readonly<Record<string, string>>;

export const LOCAL_CATALOGS: Readonly<Record<Locale, Readonly<Record<string, string>>>> = {
  'en-US': en,
  'es-MX': es,
};

export function isLocalKey(key: string): key is LocalMessageKey {
  return Object.prototype.hasOwnProperty.call(en, key);
}

function fill(value: string, params?: MessageParams): string {
  return value.replace(/\{(\w+)\}/g, (whole, name: string) => params?.[name] ?? whole);
}

/** Pure. An unknown key returns the key itself, like the shell's `translate`. */
export function translateLocal(
  locale: Locale,
  key: LocalMessageKey,
  params?: MessageParams,
): Translated {
  return fill(LOCAL_CATALOGS[locale][key] ?? key, params) as Translated;
}

/** `t` for both catalogs. Hooks run in a fixed order, so the hook count never changes. */
export function useEditorT(): (key: EditorMessageKey, params?: MessageParams) => Translated {
  const shell = useT();
  const [locale] = useLocale();
  return useCallback(
    (key, params) => (isLocalKey(key) ? translateLocal(locale, key, params) : shell(key, params)),
    [shell, locale],
  );
}
