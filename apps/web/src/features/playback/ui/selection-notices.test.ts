// Selection notices (27.14): what each one becomes, in both locales.
import { describe, expect, it } from 'vitest';
import { SHIPPED_CATALOGS, translate } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import type { MessageKey } from '../../../shared';
import { translateOverlay } from './overlay-catalog';
import { selectionNoticeEffect } from './selection-notices';

const tr = (locale: Locale) => ({
  t: (key: MessageKey) => translate(SHIPPED_CATALOGS[locale], key),
  ot: (key: Parameters<typeof translateOverlay>[1], params?: Record<string, string>) =>
    translateOverlay(locale, key, params),
});

describe('selection notices', () => {
  it('a bus click is an info snackbar and nothing else', () => {
    const e = selectionNoticeEffect({ kind: 'notSelectable', vehicleKey: 'bus' }, tr('en-US'));
    expect(e).toEqual({
      snack: { text: 'Only cars and motorcycles can be selected.', resume: false },
    });
  });
  it('a plain selection is spoken once, with no snackbar', () => {
    const e = selectionNoticeEffect(
      { kind: 'selected', vehicleKey: 'motorcycle', vehicleId: 'm-1' },
      tr('en-US'),
    );
    expect(e).toEqual({ announce: 'Selected Motorcycle #m-1.' });
  });
  it('a vehicle that is back offers Resume', () => {
    const e = selectionNoticeEffect(
      { kind: 'vehicleBack', vehicleKey: 'passenger', vehicleId: 'c-9' },
      tr('en-US'),
    );
    expect(e.snack).toEqual({ text: 'Car #c-9 is back in the scene.', resume: true });
    expect(e.announce).toBeUndefined();
  });
  it('is complete in es-MX', () => {
    const e = selectionNoticeEffect({ kind: 'notSelectable', vehicleKey: 'truck' }, tr('es-MX'));
    expect(e.snack?.text).toBe('Solo se pueden seleccionar autos y motocicletas.');
    const back = selectionNoticeEffect(
      { kind: 'vehicleBack', vehicleKey: 'taxi', vehicleId: 't-2' },
      tr('es-MX'),
    );
    expect(back.snack?.text).toMatch(/#t-2 volvió a la escena\.$/);
  });
});
