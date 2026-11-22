// The "more than three" paths of the demand lists on the Zona Río zone and demand fixtures
// (fixtures/zona-rio, read-only) behind a scripted Api_Client (a labeled fake): the Trips Simple
// view dialog, the desire-line dialog and the demand switch. Five places give four destinations
// per place; a four-place subset gives exactly three and stays inline.
import { readFileSync } from 'node:fs';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDialogBridge } from '../shared-ui/dialog-bridge';
import { AREA_ID, DEMAND_ID, NET_ID, zonePointer } from '../testing/fixtures';
import {
  captureAnnouncements,
  okResult,
  renderEditor,
  type RenderOptions,
} from '../testing/render';
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
  act(() => {
    resetDialogBridge();
  });
});
const DIR = `${process.cwd()}/../../fixtures/zona-rio`;
interface RawZones {
  zoneSetRevisionId: string;
  features: Array<{ properties: { zoneId: string; name: string } }>;
}
interface RawOd {
  odMatrix: Array<{ originZoneId: string; destinationZoneId: string }>;
}
const zonesRaw = JSON.parse(readFileSync(`${DIR}/zones/zones.geojson`, 'utf8')) as RawZones &
  Record<string, unknown>;
const zonesManifest = JSON.parse(readFileSync(`${DIR}/zones/manifest.json`, 'utf8')) as Record<
  string,
  unknown
>;
const odRaw = JSON.parse(readFileSync(`${DIR}/demand/od-inputs.json`, 'utf8')) as RawOd &
  Record<string, unknown>;
const ZID = zonesRaw.zoneSetRevisionId;
const revision = (id: string): Record<string, unknown> => ({
  demandRevisionId: id,
  networkRevisionId: NET_ID,
  zoneSetRevisionId: ZID,
  synthetic: true,
  dataLabel: 'SYNTHETIC_DEMAND',
  createdAt: '2026-11-08T00:00:00Z',
});
/** The fixture zones, optionally cut to the first `keep` zones (and the trips among them). */
function scene(keep: number | null, extra: RenderOptions = {}): RenderOptions {
  const zones =
    keep === null ? zonesRaw : { ...zonesRaw, features: zonesRaw.features.slice(0, keep) };
  const ids = new Set(zones.features.map((f) => f.properties.zoneId));
  const od = {
    ...odRaw,
    odMatrix: odRaw.odMatrix.filter((c) => ids.has(c.originZoneId) && ids.has(c.destinationZoneId)),
  };
  return {
    ...extra,
    scene: {
      ...extra.scene,
      override: {
        'zoneSets.list': () => okResult({ items: [zonePointer(ZID)], nextCursor: null }),
        'zoneSets.get': () =>
          okResult({
            pointer: zonePointer(ZID),
            manifest: { ...zonesManifest, networkRevisionId: NET_ID },
          }),
        'demandRevisions.get': () => okResult(revision(DEMAND_ID)),
        ...extra.scene?.override,
      },
      fetchBodies: {
        zonesGeojson: { ...zones, networkRevisionId: NET_ID },
        odInputs: od,
        ...extra.scene?.fetchBodies,
      },
    },
  };
}
const setupHeader = (n: number): HTMLElement =>
  screen.getByRole('button', { name: new RegExp(`^${String(n)}\\. `) });
async function openTripsStep(
  user: ReturnType<typeof userEvent.setup>,
  keep: number | null,
): Promise<void> {
  renderEditor(
    scene(keep, {
      query: `areaId=${AREA_ID}`,
      scene: {
        override: {
          'demandRevisions.list': () =>
            okResult({ items: [revision(DEMAND_ID)], nextCursor: null }),
        },
      },
    }),
    capture.spoken,
  );
  await screen.findByRole('heading', { name: 'Set up traffic' });
  await screen.findByRole('button', { name: /^3\./ });
  await user.click(setupHeader(4));
  await screen.findByRole('radio', { name: 'Simple' });
}
describe('Trips, Simple view', () => {
  it('above three destinations: a summary and an opener; the dialog edits the same draft', async () => {
    const user = userEvent.setup();
    await openTripsStep(user, null);
    const summary = await screen.findByTestId('simple-summary');
    expect(summary.textContent).toMatch(/^Trips from .+ to 4 other places\.$/);
    // No per-destination fields in the side column.
    expect(screen.queryAllByRole('textbox', { name: /^Cars per hour from/ })).toHaveLength(0);
    const opener = screen.getByRole('button', { name: /^Edit trips from / });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: /^Trips from / });
    const fields = within(dialog).getAllByRole<HTMLInputElement>('textbox', {
      name: /^Cars per hour from/,
    });
    expect(fields).toHaveLength(4);
    const first = fields[0] as HTMLInputElement;
    await user.clear(first);
    await user.type(first, '123');
    await user.tab();
    await waitFor(() => {
      expect(
        within(dialog)
          .getAllByRole<HTMLInputElement>('textbox', { name: /^Cars per hour from/ })
          .some((f) => f.value === '123'),
      ).toBe(true);
    });
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
    // The Advanced view reads the same draft: the 123 is in its trips table.
    await user.click(screen.getByRole('radio', { name: 'Advanced' }));
    await user.click(await screen.findByRole('button', { name: 'Edit trips between places' }));
    const table = await screen.findByRole('table', { name: 'Trips between places' });
    expect(
      within(table)
        .getAllByRole<HTMLInputElement>('textbox')
        .some((f) => f.value === '123'),
    ).toBe(true);
  });
  it('at exactly three destinations the fields stay inline and there is no opener', async () => {
    const user = userEvent.setup();
    await openTripsStep(user, 4);
    await screen.findAllByRole('textbox', { name: /^Cars per hour from/ });
    expect(screen.getAllByRole('textbox', { name: /^Cars per hour from/ })).toHaveLength(3);
    expect(screen.queryByTestId('simple-summary')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit trips from / })).toBeNull();
  });
});
describe('desire lines dialog', () => {
  const openDesire = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
    renderEditor(scene(null), capture.spoken);
    await screen.findByRole('heading', { name: 'Trips between places' });
    await user.click(await screen.findByRole('button', { name: 'See all trips on the map' }));
    return screen.findByRole('dialog', { name: 'Trips on the map' });
  };
  it('lists every pair, sorts from the header and each pair is a link that leaves a Back chip for the same row', async () => {
    const user = userEvent.setup();
    const dialog = await openDesire(user);
    const table = within(dialog).getByRole('table', { name: 'Desire lines' });
    const rows = (): HTMLElement[] => within(table).getAllByRole('row').slice(1);
    const originOf = (r: HTMLElement): string =>
      within(r).getAllByRole('cell')[0]?.textContent ?? '';
    // Sort by origin zone: ascending, then descending.
    const header = within(table).getByRole('button', { name: /^Origin zone/ });
    await user.click(header);
    const ascending = rows().map(originOf);
    expect(ascending.length).toBeGreaterThan(3);
    expect([...ascending].sort((a, b) => a.localeCompare(b))).toEqual(ascending);
    expect(header.closest('th')?.getAttribute('aria-sort')).toBe('ascending');
    await user.click(within(table).getByRole('button', { name: /^Origin zone/ }));
    expect(
      within(table)
        .getByRole('button', { name: /^Origin zone/ })
        .closest('th')
        ?.getAttribute('aria-sort'),
    ).toBe('descending');
    expect(rows().map(originOf)).toEqual([...ascending].reverse());
    // The third row's origin is a link: it closes the dialog and the chip reopens on that row.
    const third = rows()[2] as HTMLElement;
    const lineId = third.getAttribute('data-row-key');
    await user.click(within(third).getAllByRole('button')[0] as HTMLElement);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await user.click(screen.getByRole('button', { name: 'Back to Trips on the map' }));
    await screen.findByRole('dialog', { name: 'Trips on the map' });
    expect(document.activeElement?.closest('tr')?.getAttribute('data-row-key')).toBe(lineId);
  });
  it('the side column keeps the three busiest pairs and the opener', async () => {
    const user = userEvent.setup();
    await openDesire(user);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    const top = screen.getByRole('list', { name: 'Busiest trip pairs' });
    expect(within(top).getAllByRole('listitem')).toHaveLength(3);
  });
});
describe('demand switch', () => {
  const REVISIONS = (count: number): unknown => ({
    items: [
      revision(DEMAND_ID),
      ...Array.from({ length: count }, (_, i) => revision(`demand-other000${String(i + 1)}`)),
    ],
    nextCursor: null,
  });
  it('above three other revisions it is one select, not a stack of radios', async () => {
    const user = userEvent.setup();
    renderEditor(
      scene(null, {
        scene: { override: { 'demandRevisions.list': () => okResult(REVISIONS(4)) } },
      }),
      capture.spoken,
    );
    await screen.findByRole('heading', { name: 'Trips between places' });
    await user.click(await screen.findByRole('button', { name: 'Change traffic setup' }));
    const select = await screen.findByRole<HTMLSelectElement>('combobox', {
      name: 'Traffic setup',
    });
    expect(screen.queryAllByRole('radio', { name: /\(synthetic\)$/ })).toHaveLength(0);
    // The placeholder plus the four other revisions; the current one is not offered.
    expect(within(select).getAllByRole('option')).toHaveLength(5);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Switch demand' }).disabled).toBe(
      true,
    );
    await user.selectOptions(select, 'demand-other0003');
    expect(select.value).toBe('demand-other0003');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Switch demand' }).disabled).toBe(
      false,
    );
  });
  it('up to three other revisions stay as radios', async () => {
    const user = userEvent.setup();
    renderEditor(
      scene(null, {
        scene: { override: { 'demandRevisions.list': () => okResult(REVISIONS(3)) } },
      }),
      capture.spoken,
    );
    await screen.findByRole('heading', { name: 'Trips between places' });
    await user.click(await screen.findByRole('button', { name: 'Change traffic setup' }));
    expect(await screen.findAllByRole('radio', { name: /\(synthetic\)$/ })).toHaveLength(3);
    expect(screen.queryByRole('combobox', { name: 'Traffic setup' })).toBeNull();
  });
});
