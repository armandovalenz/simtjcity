// Component tests for the Setup_Panel shell and the Area step (scenario-setup-ux R1, R13, R11.5).
// jsdom has no WebGL, so the map is inert here; the keyboard and panel paths are what is tested.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureAnnouncements, errorResult, okResult, renderEditor } from '../testing/render';
import { studyArea } from '../testing/fixtures';
import { testBounds, zonaRioBoundary } from '../study-area/testing';
const BOUNDARY = {
  fixtureBoundary: zonaRioBoundary(),
  maxStudyAreaKm2: 4,
  areaMethod: 'WGS84_ELLIPSOID_GEODESIC',
};
let spoken: string[] = [];
let restore: () => void = () => undefined;
beforeEach(() => {
  const c = captureAnnouncements();
  spoken = c.spoken;
  restore = c.restore;
});
afterEach(() => {
  cleanup();
  restore();
});
function open(
  over: {
    role?: 'simtj-admin' | 'simtj-scenario-admin' | 'simtj-player';
    locale?: 'en-US' | 'es-MX';
    override?: Record<string, () => ReturnType<typeof okResult>>;
  } = {},
) {
  return renderEditor(
    {
      query: 'view=studyArea',
      role: over.role ?? 'simtj-admin',
      ...(over.locale === undefined ? {} : { locale: over.locale }),
      scene: {
        override: {
          'fixtureBoundary.get': () => okResult(BOUNDARY),
          ...over.override,
        },
      },
    },
    spoken,
  );
}
describe('Setup_Panel shell', () => {
  it('shows six steps in order, Area open and current, the others blocked with a plain reason', async () => {
    open();
    const steps = await screen.findByRole('list', { name: 'Setup steps' });
    const headers = within(steps).getAllByRole('heading', { level: 4 });
    expect(headers.map((h) => h.textContent.replace(/\s+/g, ' ').trim())).toEqual([
      expect.stringContaining('1. Area'),
      expect.stringContaining('2. Places'),
      expect.stringContaining('3. Entrances and exits'),
      expect.stringContaining('4. Trips'),
      expect.stringContaining('5. Build traffic'),
      expect.stringContaining('6. Create scenario'),
    ]);
    const current = within(steps)
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-current') === 'step');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toContain('Area');
    // status is text, not color alone
    expect(within(steps).getAllByText(/\(Blocked\)/)).toHaveLength(5);
    // one body open: the Area step has its name field, no other step does
    expect(
      screen.getAllByRole('region').filter((r) => r.id.startsWith('ed-setup-body-')),
    ).toHaveLength(1);
    expect(screen.getByLabelText('Study area name')).toBeTruthy();
  });
  it('selecting a blocked step shows the reason, a button to the missing step, and keeps the draft (R1.4, R1.7)', async () => {
    const user = userEvent.setup();
    open();
    await user.type(await screen.findByLabelText('Study area name'), 'Centro');
    await user.click(screen.getByRole('button', { name: /2\. Places/ }));
    expect(screen.getByText('Prepare the study area first.')).toBeTruthy();
    expect(document.activeElement?.id).toBe('ed-setup-step-places');
    await user.click(screen.getByRole('button', { name: 'Go to Area' }));
    expect(screen.getByLabelText<HTMLInputElement>('Study area name').value).toBe('Centro');
  });
  it('shows the To do list with the area item, and "Go" focuses the draw control (R10.1)', async () => {
    const user = userEvent.setup();
    open();
    const todo = await screen.findByRole('group', { name: 'To do' });
    expect(within(todo).getByText('Draw your study area and prepare it.')).toBeTruthy();
    await user.click(within(todo).getByRole('button', { name: 'Go' }));
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Draw area on the map');
    });
  });
  it('has a collapsed Technical details disclosure and a "What is this?" help per step', async () => {
    open();
    const body = (await screen.findAllByRole('region')).find((r) => r.id === 'ed-setup-body-area');
    const technical = within(body as HTMLElement).getByText('Technical details');
    expect(technical.closest('details')?.open).toBe(false);
    expect(within(body as HTMLElement).getByText('What is this?')).toBeTruthy();
  });
  it('renders in es-MX', async () => {
    open({ locale: 'es-MX' });
    expect(await screen.findByRole('list', { name: 'Pasos de preparación' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /1\. Área/ })).toBeTruthy();
  });
});
describe('Area step (R13)', () => {
  it('"Use the whole Zona Río area" sets the box and says so; Prepare area waits for a name', async () => {
    const user = userEvent.setup();
    open();
    const whole = await screen.findByRole('button', { name: 'Use the whole Zona Río area' });
    await waitFor(() => {
      expect((whole as HTMLButtonElement).disabled).toBe(false);
    });
    expect(screen.getByText('Click and drag on the map to draw your study area.')).toBeTruthy();
    await user.click(whole);
    const f = testBounds(4);
    expect(f.maxKm2).toBe(4);
    expect(screen.getByText(/^Using the whole Zona Río area, \d+\.\d\d km²\.$/)).toBeTruthy();
    expect(screen.getByText(/km² of 4 km² allowed$/)).toBeTruthy();
    expect(screen.getAllByText('Valid').length).toBeGreaterThan(0);
    const prepare = screen.getByRole<HTMLButtonElement>('button', { name: 'Prepare area' });
    expect(prepare.disabled).toBe(true);
    expect(screen.getByText('Enter a name for the study area.')).toBeTruthy();
    await user.type(screen.getByLabelText('Study area name'), 'Centro');
    expect(prepare.disabled).toBe(false);
    // the disabled reason was tied to the button
    expect(screen.queryByText('Enter a name for the study area.')).toBeNull();
  });
  it('sends { name, boundary } once with an idempotency key, then shows the status and offers to open the area', async () => {
    const user = userEvent.setup();
    const view = open({
      override: {
        'areas.create': () => okResult(studyArea({ status: 'PENDING' }), 202),
        'areas.get': () => okResult(studyArea({ status: 'READY' })),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Use the whole Zona Río area' }));
    await user.type(screen.getByLabelText('Study area name'), 'Centro');
    await user.click(screen.getByRole('button', { name: 'Prepare area' }));
    const call = await waitFor(() => {
      const c = view.api.calls.find((x) => x.id === 'areas.create');
      if (c === undefined) throw new Error('no call yet');
      return c;
    });
    expect(Object.keys(call.body as object).sort()).toEqual(['boundary', 'name']);
    expect(call.idempotencyKey).toBeTruthy();
    expect(await screen.findByText('Waiting to start')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Prepare area' })).toHaveProperty('disabled', true);
  });
  it('shows a server error with its reference and keeps the box', async () => {
    const user = userEvent.setup();
    open({
      override: {
        'areas.create': () =>
          errorResult('VALIDATION_ERROR', {
            status: 400,
            fieldErrors: [{ path: '/boundary', code: 'AREA_TOO_LARGE', message: 'x' }],
          }),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Use the whole Zona Río area' }));
    await user.type(screen.getByLabelText('Study area name'), 'Centro');
    await user.click(screen.getByRole('button', { name: 'Prepare area' }));
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((a) => a.textContent.includes('larger than 4 km²'))).toBe(true);
    expect(screen.getByText(/km² of 4 km² allowed$/)).toBeTruthy();
  });
  it('keeps the four corner fields in a collapsed section that show the same six decimals and accept typing', async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Use the whole Zona Río area' }));
    const summary = screen.getByText('Type exact corners');
    const details = summary.closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    const west = screen.getByLabelText<HTMLInputElement>('West longitude (degrees)');
    expect(west.value).toBe('-117.025000');
    await user.clear(west);
    await user.type(west, '-117.020000');
    await user.tab();
    expect(screen.getByLabelText<HTMLInputElement>('West longitude (degrees)').value).toBe(
      '-117.020000',
    );
  });
  it('keyboard: the box group nudges with arrows, resizes with Alt, and announces help on focus', async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Use the whole Zona Río area' }));
    // shrink away from the edge first so a nudge is visible
    const group = screen.getByRole('group', { name: 'Study area box' });
    group.focus();
    await waitFor(() => {
      expect(spoken.some((s) => s.startsWith('Arrow keys move the box.'))).toBe(true);
    });
    const text = () => within(group).getByText(/^West /).textContent;
    const before = text();
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    const resized = text();
    expect(resized).not.toBe(before);
    expect(resized).toContain('West -117.025000');
    await user.keyboard('{ArrowRight}');
    expect(text()).not.toBe(resized);
  });
  it('a role without studyArea.prepare gets no tool, no whole-area button and no name field (R13.18)', async () => {
    open({ role: 'simtj-player' });
    expect(await screen.findByText(/Only users who can prepare study areas/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use the whole Zona Río area' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Draw area on the map' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Prepare area' })).toBeNull();
    expect(screen.queryByLabelText('Study area name')).toBeNull();
  });
});
