import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MODAL_IDS, createModalGuard, type ModalId } from './modal-guard';
describe('createModalGuard (R3.1)', () => {
  it('grants the slot to the first asker and holds the second until release', () => {
    const g = createModalGuard();
    expect(g.request('conflict')).toBe(true);
    expect(g.request('guard')).toBe(false);
    expect(g.holder()).toBe('conflict');
    g.release('conflict');
    expect(g.holder()).toBe('guard');
    expect(g.request('guard')).toBe(true);
  });
  it('a request is idempotent and a release of a non-holder only leaves the queue', () => {
    const g = createModalGuard();
    g.request('conflict');
    g.request('guard');
    g.request('guard');
    g.release('guard');
    expect(g.holder()).toBe('conflict');
    g.release('guard');
    expect(g.holder()).toBe('conflict');
  });
  it('notifies subscribers on change', () => {
    const g = createModalGuard();
    let n = 0;
    const off = g.subscribe(() => (n += 1));
    g.request('conflict');
    g.release('conflict');
    off();
    g.request('guard');
    expect(n).toBe(2);
  });
  it('at most one dialog holds the slot, whatever the request order', () => {
    const op = fc.record({
      id: fc.constantFrom<ModalId[]>(...MODAL_IDS),
      release: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
        const g = createModalGuard();
        for (const o of ops) {
          if (o.release) g.release(o.id);
          else g.request(o.id);
          const granted = MODAL_IDS.filter((id) => g.holder() === id);
          expect(granted.length).toBeLessThanOrEqual(1);
        }
      }),
    );
  });
});
