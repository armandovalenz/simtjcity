// Narrow-window notice (Requirements 11.1, 11.3, 11.4). Not a live region: the shell has one (10.4).
import { useEffect, useState, type ReactElement } from 'react';
import { formatNumber } from '../../shared/i18n/format';
import { useLocale, useT } from '../../shared/i18n/i18n';
import { Banner } from '../../shared/ui';

export const MIN_WIDTH_PX = 1280;
const QUERY = `(min-width: ${String(MIN_WIDTH_PX)}px)`;

function useWideEnough(): boolean {
  const [wide, setWide] = useState<boolean>(() =>
    typeof window.matchMedia === 'function' ? window.matchMedia(QUERY).matches : true,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const list = window.matchMedia(QUERY);
    const onChange = (event: MediaQueryListEvent): void => {
      setWide(event.matches);
    };
    setWide(list.matches);
    list.addEventListener('change', onChange);
    return () => {
      list.removeEventListener('change', onChange);
    };
  }, []);
  return wide;
}

export function NarrowNotice(): ReactElement | null {
  const t = useT();
  const [locale] = useLocale();
  const wide = useWideEnough();
  if (wide) return null;
  return (
    <Banner role={null} className="m-3">
      {t('common.narrowNotice', { width: formatNumber(locale, MIN_WIDTH_PX) })}
    </Banner>
  );
}
