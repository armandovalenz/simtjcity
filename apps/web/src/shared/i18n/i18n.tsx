// I18n_Module runtime (Requirement 15): MessageKey, translate, provider and hooks.
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import enUS from './en-US.json';
import esMX from './es-MX.json';
import {
  LOCALE_STORAGE_KEY,
  selectInitialLocale,
  type Catalog,
  type Locale,
} from './locale';

type ShippedCatalog = typeof enUS;

/** `<namespace>.<key>` derived from `en-US.json`: an unknown key fails `pnpm typecheck`. */
export type MessageKey = {
  [N in keyof ShippedCatalog & string]: `${N}.${keyof ShippedCatalog[N] & string}`;
}[keyof ShippedCatalog & string];

declare const translatedBrand: unique symbol;
/** A string that came from the Message_Catalog. `announce()` accepts only this type. */
export type Translated = string & { readonly [translatedBrand]: true };

export type MessageParams = Readonly<Record<string, string>>;

export const SHIPPED_CATALOGS: Readonly<Record<Locale, Catalog>> = {
  'en-US': enUS,
  'es-MX': esMX,
};

/** Pure. Fills `{name}` placeholders; an unknown key returns the key itself. */
export function translate(catalog: Catalog, key: MessageKey, params?: MessageParams): Translated {
  const dot = key.indexOf('.');
  const value = catalog[key.slice(0, dot)]?.[key.slice(dot + 1)] ?? key;
  const filled = value.replace(/\{(\w+)\}/g, (whole, name: string) => params?.[name] ?? whole);
  return filled as Translated;
}

export type LocaleStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface LocaleEnvironment {
  readonly storage: LocaleStorage | null;
  readonly languages: readonly string[];
  readonly document: Pick<Document, 'documentElement'>;
}

function browserEnvironment(): LocaleEnvironment {
  let storage: LocaleStorage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  return { storage, languages: navigator.languages, document };
}

function readSaved(storage: LocaleStorage | null): string | null {
  try {
    return storage?.getItem(LOCALE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Stores only the Locale string under `simtj.locale` and sets `<html lang>` (15.10). */
export function applyLocale(
  locale: Locale,
  env: Pick<LocaleEnvironment, 'storage' | 'document'>,
): void {
  try {
    env.storage?.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Storage may be unavailable; the Locale still applies for this page.
  }
  env.document.documentElement.lang = locale;
}

interface I18nContextValue {
  readonly locale: Locale;
  readonly setLocale: (locale: Locale) => void;
  readonly t: (key: MessageKey, params?: MessageParams) => Translated;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export interface I18nProviderProps {
  readonly children?: ReactNode;
  /** Injected for tests; defaults to the browser's storage, languages and document. */
  readonly environment?: LocaleEnvironment;
  readonly catalogs?: Readonly<Record<Locale, Catalog>>;
}

export function I18nProvider({
  children,
  environment,
  catalogs = SHIPPED_CATALOGS,
}: I18nProviderProps): ReactElement {
  const env = useMemo(() => environment ?? browserEnvironment(), [environment]);
  const [locale, setLocaleState] = useState<Locale>(() => {
    const initial = selectInitialLocale(readSaved(env.storage), env.languages);
    env.document.documentElement.lang = initial;
    return initial;
  });
  const setLocale = useCallback(
    (next: Locale): void => {
      applyLocale(next, env);
      setLocaleState(next);
    },
    [env],
  );
  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t: (key, params) => translate(catalogs[locale], key, params),
    }),
    [locale, setLocale, catalogs],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (ctx === null) throw new Error('useT/useLocale must be used inside I18nProvider');
  return ctx;
}

export function useT(): (key: MessageKey, params?: MessageParams) => Translated {
  return useI18n().t;
}

export function useLocale(): [Locale, (locale: Locale) => void] {
  const { locale, setLocale } = useI18n();
  return [locale, setLocale];
}
