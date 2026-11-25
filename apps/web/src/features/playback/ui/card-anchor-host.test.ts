// The insets the vehicle card keeps clear of, measured from marked elements (Requirement 29.3).
import { afterEach, describe, expect, it } from 'vitest';
import { measureInsets } from './card-anchor-host';
afterEach(() => {
  document.body.replaceChildren();
});
const rect = (l: number, t: number, w: number, h: number): DOMRect =>
  ({ left: l, top: t, width: w, height: h, right: l + w, bottom: t + h, x: l, y: t }) as DOMRect;
function setup() {
  const frame = document.createElement('div');
  frame.setAttribute('data-card-frame', '');
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => rect(10, 20, 1000, 600);
  frame.append(canvas);
  document.body.append(frame);
  const mark = (side: string, r: DOMRect): HTMLElement => {
    const el = document.createElement('div');
    el.setAttribute('data-card-avoid', side);
    el.getBoundingClientRect = () => r;
    frame.append(el);
    return el;
  };
  return { canvas, mark };
}
describe('measureInsets (29.3)', () => {
  it('is zero without marked elements', () => {
    const { canvas } = setup();
    expect(measureInsets(canvas)).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
  });
  it('measures the player bar, both panels and the chips from the canvas edges', () => {
    const { canvas, mark } = setup();
    mark('bottom', rect(22, 520, 976, 70));
    mark('left', rect(22, 68, 256, 480));
    mark('right', rect(742, 68, 256, 480));
    mark('top', rect(22, 32, 976, 36));
    expect(measureInsets(canvas)).toEqual({ left: 268, top: 48, right: 268, bottom: 100 });
  });
  it('ignores elements with no size (a hidden panel body)', () => {
    const { canvas, mark } = setup();
    mark('left', rect(0, 0, 0, 0));
    expect(measureInsets(canvas).left).toBe(0);
  });
});
