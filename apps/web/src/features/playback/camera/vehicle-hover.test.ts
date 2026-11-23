// Hover pick, cursor and hover id (Requirement 29.4), over fake ports: one pick per frame, none while
// a button is down or on touch, cursor rules, clear on leave and on dispose.
import { describe, expect, it, vi } from 'vitest';
import type { VehicleState } from '@simtj/playback';
import { installVehicleHover, type HoverPointer, type HoverTarget } from './vehicle-hover';
const vehicle = (id: string, type: string, x: number): VehicleState =>
  ({ vehicleId: id, vehicleType: type, lon: x, lat: 0 }) as VehicleState;
function setup(over: { selected?: string | null; vehicles?: VehicleState[] } = {}) {
  const listeners = new Map<string, Set<(e: HoverPointer) => void>>();
  const canvas: HoverTarget = {
    addEventListener: (t, fn) => {
      listeners.set(t, (listeners.get(t) ?? new Set()).add(fn));
    },
    removeEventListener: (t, fn) => {
      listeners.get(t)?.delete(fn);
    },
  };
  const fire = (type: string, e: Partial<HoverPointer> = {}): void => {
    for (const fn of [...(listeners.get(type) ?? [])]) fn({ clientX: 0, clientY: 0, ...e });
  };
  const frames: Array<() => void> = [];
  const raf = vi.fn((fn: () => void) => frames.push(fn));
  const caf = vi.fn();
  const flush = (): void => {
    for (const fn of frames.splice(0)) fn();
  };
  const renderFns = new Set<() => void>();
  const setCursor = vi.fn();
  const setHover = vi.fn();
  const visible = vi.fn(
    () => over.vehicles ?? [vehicle('car-1', 'passenger', 100), vehicle('bus-1', 'bus', 300)],
  );
  const dispose = installVehicleHover({
    canvas,
    toCanvas: (x, y) => ({ x, y }),
    project: (p) => ({ x: p[0], y: 0 }),
    visible,
    selectedId: () => over.selected ?? null,
    raf,
    caf,
    setCursor,
    setHover,
    onFrame: (fn) => {
      renderFns.add(fn);
      return () => renderFns.delete(fn);
    },
  });
  return { fire, flush, raf, caf, setCursor, setHover, visible, dispose, renderFns, listeners };
}
describe('vehicle hover (29.4)', () => {
  it('runs one pick per frame however many pointer events arrive', () => {
    const s = setup();
    for (let i = 0; i < 50; i += 1) s.fire('pointermove', { clientX: 100 + (i % 3) });
    expect(s.raf).toHaveBeenCalledTimes(1);
    expect(s.visible).not.toHaveBeenCalled();
    s.flush();
    expect(s.visible).toHaveBeenCalledTimes(1);
  });
  it('shows a pointer cursor and hovers a car, as the click would pick it', () => {
    const s = setup();
    s.fire('pointermove', { clientX: 110 });
    s.flush();
    expect(s.setCursor).toHaveBeenLastCalledWith('pointer');
    expect(s.setHover).toHaveBeenLastCalledWith('car-1');
  });
  it('uses the default cursor and no hover over a bus', () => {
    const s = setup();
    s.fire('pointermove', { clientX: 305 });
    s.flush();
    expect(s.setCursor).toHaveBeenLastCalledWith('default');
    expect(s.setHover).not.toHaveBeenCalled();
  });
  it('leaves the cursor to the map over empty road and outside the pick radius', () => {
    const s = setup();
    s.fire('pointermove', { clientX: 110 });
    s.flush();
    s.fire('pointermove', { clientX: 200 });
    s.flush();
    expect(s.setCursor).toHaveBeenLastCalledWith('');
    expect(s.setHover).toHaveBeenLastCalledWith(null);
  });
  it('does not hover the selected vehicle, but its cursor is still a pointer', () => {
    const s = setup({ selected: 'car-1' });
    s.fire('pointermove', { clientX: 100 });
    s.flush();
    expect(s.setCursor).toHaveBeenLastCalledWith('pointer');
    expect(s.setHover).not.toHaveBeenCalled();
  });
  it('only reports changes', () => {
    const s = setup();
    s.fire('pointermove', { clientX: 100 });
    s.flush();
    s.fire('pointermove', { clientX: 102 });
    s.flush();
    expect(s.setCursor).toHaveBeenCalledTimes(1);
    expect(s.setHover).toHaveBeenCalledTimes(1);
  });
  it('does nothing while a button is down, and clears what was shown', () => {
    const s = setup();
    s.fire('pointermove', { clientX: 100 });
    s.flush();
    s.fire('pointerdown', { buttons: 1 });
    expect(s.setHover).toHaveBeenLastCalledWith(null);
    expect(s.setCursor).toHaveBeenLastCalledWith('');
    const before = s.visible.mock.calls.length;
    s.fire('pointermove', { clientX: 100, buttons: 1 });
    s.flush();
    expect(s.visible.mock.calls.length).toBe(before);
    // A release outside the canvas still ends the drag: the next move reports no button.
    s.fire('pointermove', { clientX: 100, buttons: 0 });
    s.flush();
    expect(s.setHover).toHaveBeenLastCalledWith('car-1');
  });
  it('ignores touch pointers', () => {
    const s = setup();
    s.fire('pointermove', { clientX: 100, pointerType: 'touch' });
    s.fire('pointerdown', { pointerType: 'touch' });
    expect(s.raf).not.toHaveBeenCalled();
    expect(s.setCursor).not.toHaveBeenCalled();
  });
  it('restores the cursor on leave and on dispose, and cancels a pending pick', () => {
    const s = setup();
    s.fire('pointermove', { clientX: 100 });
    s.flush();
    s.fire('pointerleave');
    expect(s.setCursor).toHaveBeenLastCalledWith('');
    expect(s.setHover).toHaveBeenLastCalledWith(null);
    s.fire('pointermove', { clientX: 100 });
    s.flush();
    expect(s.setCursor).toHaveBeenLastCalledWith('pointer');
    s.fire('pointermove', { clientX: 100 });
    s.dispose();
    expect(s.caf).toHaveBeenCalled();
    expect(s.setCursor).toHaveBeenLastCalledWith('');
    expect(s.setHover).toHaveBeenLastCalledWith(null);
    for (const set of s.listeners.values()) expect(set.size).toBe(0);
    expect(s.renderFns.size).toBe(0);
  });
  it('re-picks on a map frame only while a vehicle is hovered, so a vehicle that left clears', () => {
    const vehicles = [vehicle('car-1', 'passenger', 100)];
    const s = setup({ vehicles });
    for (const fn of s.renderFns) fn();
    expect(s.raf).not.toHaveBeenCalled();
    s.fire('pointermove', { clientX: 100 });
    s.flush();
    vehicles[0] = vehicle('car-1', 'passenger', 400);
    for (const fn of s.renderFns) fn();
    s.flush();
    expect(s.setHover).toHaveBeenLastCalledWith(null);
    expect(s.setCursor).toHaveBeenLastCalledWith('');
  });
});
