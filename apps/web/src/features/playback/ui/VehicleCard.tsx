// Floating vehicle card (Requirement 27.7 to 27.11). Shows the selected car or motorcycle: id, type,
// live speed, nearest road, and the actions Follow or Stop following, Focus and Close. It shows no
// destination: the trajectories carry no destination, route, lane or edge (the road row is the
// nearest mapped edge, computed from positions), and a number or place that is not in the data is
// never invented. Add a destination row only when the contract carries one.
//
// Placement. The card is a child of the map notices slot, so docking is just normal flow there. While
// the vehicle is on screen the card is taken out of flow (`data-docked="false"`) and moved beside the
// vehicle by two CSS custom properties, `--card-x` and `--card-y`, set with `style.setProperty` from
// the map's frame event: no React state per frame, no inline `<style>` and no `style` attribute in
// markup, so the production CSP (`style-src 'self'`) holds (CSSOM changes are allowed). The position
// is smoothed with the same exponential form as the follow camera, and not at all under
// Reduced_Motion. Text values update at most 4 times a second.
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type RefObject,
  type ReactElement,
} from 'react';
import {
  anchorCard,
  type Insets,
  CAMERA_MAX_DT_SECONDS,
  smoothCardPosition,
  speedDisplay,
  selectionIconFor,
  textUpdateDue,
  type LngLat,
  type Point,
} from '@simtj/playback';
import { Icon, IconButton, cx, useT } from '../../../shared';
import type { CameraController, SelectedVehicleInfo } from '../camera/camera-controller';
import { MAP_CARD } from './classes';
import type { InputModality } from './use-input-modality';
import { useOverlayT } from './overlay-catalog';

/** What the card needs from the map; a fake in tests, the real map in `createCardAnchorHost`. */
export interface CardAnchorHost {
  project(p: LngLat): { x: number; y: number };
  /** Called on every map frame: a repaint from the playback loop, or any camera move. */
  onFrame(fn: () => void): () => void;
  /** The map canvas rectangle in client pixels. */
  rect(): { left: number; top: number; w: number; h: number };
  /** What the card must keep clear of: the player bar and open floating panels (29.3). Default none. */
  insets?(): Insets;
  nowMs(): number;
  reducedMotion(): boolean;
}

export interface VehicleCardProps {
  controller: CameraController;
  host: CardAnchorHost | null;
  modality: RefObject<InputModality>;
  /** Called after Close or Escape, to put focus back on the map. */
  onClosed: () => void;
}

const CARD_CLASS =
  'pointer-events-auto flex w-72 max-w-[20rem] flex-col gap-2 p-3 text-sm data-[docked=false]:absolute data-[docked=false]:top-0 data-[docked=false]:left-0 data-[docked=false]:[transform:translate3d(var(--card-x,0px),var(--card-y,0px),0)]';

export function VehicleCard({
  controller,
  host,
  modality,
  onClosed,
}: VehicleCardProps): ReactElement | null {
  const t = useT();
  const ot = useOverlayT();
  const titleId = useId();
  useSyncExternalStore(controller.subscribe, controller.version);
  const [, setTick] = useState(0);
  const info = controller.selectedInfo();
  const vehicleId = info?.vehicleId ?? null;
  const visible = info !== null;
  const cardRef = useRef<HTMLElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  // Position and text refresh, from the map's frame event: never React state per frame.
  useEffect(() => {
    const el = cardRef.current;
    if (!visible || host === null || el === null) return undefined;
    let prev: Point | null = null;
    let lastFrameAt: number | null = null;
    let lastTextAt: number | null = null;
    const dock = (): void => {
      el.dataset['docked'] = 'true';
      el.style.removeProperty('--card-x');
      el.style.removeProperty('--card-y');
      prev = null;
    };
    const update = (): void => {
      const now = host.nowMs();
      if (textUpdateDue(lastTextAt, now)) {
        lastTextAt = now;
        setTick((n) => n + 1);
      }
      const where = controller.selectedPosition();
      const canvas = host.rect();
      if (where === null) {
        dock();
        return;
      }
      const placement = anchorCard({
        vehicle: host.project(where.position),
        card: { w: el.offsetWidth, h: el.offsetHeight },
        viewport: { w: canvas.w, h: canvas.h },
        ...(host.insets === undefined ? {} : { insets: host.insets() }),
      });
      if (placement.docked) {
        dock();
        return;
      }
      const dt =
        lastFrameAt === null
          ? 0
          : Math.min(Math.max((now - lastFrameAt) / 1000, 0), CAMERA_MAX_DT_SECONDS);
      lastFrameAt = now;
      const next = smoothCardPosition(
        prev,
        { x: placement.x, y: placement.y },
        dt,
        host.reducedMotion(),
      );
      prev = next;
      // The positioned parent is the notices slot: write the offset from its corner.
      const parent = el.offsetParent;
      const parentRect = parent === null ? null : parent.getBoundingClientRect();
      const ox = parentRect === null ? 0 : parentRect.left - canvas.left;
      const oy = parentRect === null ? 0 : parentRect.top - canvas.top;
      el.dataset['docked'] = 'false';
      el.style.setProperty('--card-x', `${(next.x - ox).toFixed(1)}px`);
      el.style.setProperty('--card-y', `${(next.y - oy).toFixed(1)}px`);
    };
    const off = host.onFrame(update);
    update();
    return () => {
      off();
      el.removeAttribute('data-docked');
      el.style.removeProperty('--card-x');
      el.style.removeProperty('--card-y');
    };
  }, [host, controller, visible]);

  // Focus moves into the card only when the selection came from the keyboard (27.11).
  const lastSelected = useRef<string | null>(null);
  useEffect(() => {
    if (
      vehicleId !== null &&
      vehicleId !== lastSelected.current &&
      modality.current === 'keyboard'
    ) {
      primaryRef.current?.focus();
    }
    lastSelected.current = vehicleId;
  }, [vehicleId, modality]);

  if (info === null) return null;
  const following = info.following;
  const absent = info.cardState === 'absent';
  const type = t(`playback.vehicleType.${info.vehicleKey}`);
  const speed = speedDisplay(info.speedMps);
  const close = (): void => {
    controller.clearSelection();
    onClosed();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  return (
    <section
      ref={cardRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid="vehicle-card"
      data-state={info.cardState}
      className={cx(MAP_CARD, CARD_CLASS)}
      onKeyDown={onKeyDown}
    >
      <div className="flex items-center gap-2">
        <Icon name={selectionIconFor(info.vehicleType)} size={20} className="text-primary" />
        <h3 id={titleId} className="m-0 min-w-0 flex-1 truncate text-sm font-medium">
          {ot('ui.vehicle.title')}
        </h3>
        {following ? (
          <span
            data-testid="vehicle-card-following"
            className="rounded-full bg-primary-container px-2 py-0.5 text-xs font-medium text-on-primary-container"
          >
            {ot('ui.vehicle.pill')}
          </span>
        ) : null}
        <IconButton
          icon="x"
          iconSize={14}
          label={ot('ui.vehicle.close')}
          variant="secondary"
          className="size-7"
          data-testid="vehicle-card-close"
          onClick={close}
        />
      </div>
      {absent ? (
        <p role="status" className="m-0 font-medium" data-testid="vehicle-card-absent">
          {ot('ui.vehicle.absent')}
        </p>
      ) : null}
      <dl className="m-0 flex flex-col gap-1">
        <Row icon="info" label={ot('ui.vehicle.row.id')} value={`#${info.vehicleId}`} mono />
        <Row
          icon={selectionIconFor(info.vehicleType)}
          label={ot('ui.vehicle.row.type')}
          value={type}
        />
        {absent ? null : (
          <>
            <Row
              icon="gauge"
              label={ot('ui.vehicle.row.speed')}
              value={ot('ui.vehicle.speed', { mps: String(speed.mps), kmh: String(speed.kmh) })}
            />
            <Row icon="route" label={ot('ui.vehicle.row.road')} value={roadText(info.road, ot)} />
          </>
        )}
        {/* No destination row: the trajectory contract has no destination (see the file comment). */}
      </dl>
      <p className="m-0 text-xs text-muted">{ot('ui.vehicle.simulated')}</p>
      <div className="flex flex-wrap items-center gap-2">
        {following ? (
          <button
            ref={primaryRef}
            type="button"
            data-testid="vehicle-card-stop"
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border-2 border-danger bg-surface px-3 py-1 text-sm font-medium text-danger-text transition-colors hover:bg-danger-container"
            onClick={() => {
              controller.stopFollow();
            }}
          >
            <Icon name="x" />
            {ot('ui.vehicle.stopFollowing')}
          </button>
        ) : (
          <button
            ref={primaryRef}
            type="button"
            data-testid="vehicle-card-follow"
            disabled={absent}
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-transparent bg-primary px-3 py-1 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
            onClick={() => {
              controller.startFollow(info.vehicleId);
            }}
          >
            <Icon name={selectionIconFor(info.vehicleType)} />
            {ot('ui.vehicle.follow')}
          </button>
        )}
        <button
          type="button"
          data-testid="vehicle-card-focus"
          disabled={absent || following}
          className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1 text-sm font-medium text-primary transition-colors hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-60"
          onClick={() => {
            controller.focusSelected();
          }}
        >
          <Icon name="crosshair" />
          {ot('ui.vehicle.focus')}
        </button>
      </div>
    </section>
  );
}

function roadText(road: SelectedVehicleInfo['road'], ot: ReturnType<typeof useOverlayT>): string {
  if (road === null || road.kind === 'unavailable') return ot('ui.vehicle.roadUnavailable');
  if (road.kind === 'offNetwork') return ot('ui.vehicle.offNetwork');
  return road.name === null
    ? `${ot('ui.vehicle.unnamedRoad')} (${ot('ui.vehicle.roadId', { id: road.id })})`
    : road.name;
}

function Row({
  icon,
  label,
  value,
  mono = false,
}: {
  icon: 'info' | 'car' | 'motorbike' | 'gauge' | 'route';
  label: string;
  value: string;
  mono?: boolean;
}): ReactElement {
  return (
    <div className="flex items-start gap-2">
      <Icon name={icon} size={14} className="mt-0.5 text-muted" />
      <dt className="m-0 w-20 shrink-0 text-xs text-muted">{label}</dt>
      <dd className={cx('m-0 min-w-0 flex-1 break-words', mono && 'font-mono text-xs')}>{value}</dd>
    </div>
  );
}
