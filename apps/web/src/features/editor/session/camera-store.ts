// Camera_Store (Requirements 1.6, 1.7). Stores only a validated camera view per project and area,
// written at most once per CAMERA_WRITE_INTERVAL_MS with a trailing write.
import { z } from 'zod';

export const CAMERA_WRITE_INTERVAL_MS = 500;

const CameraEntrySchema = z.strictObject({
  center: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]),
  zoom: z.number().min(0).max(24),
  bearing: z.number().min(-180).max(180),
  pitch: z.number().min(0).max(85),
});

export type CameraView = z.infer<typeof CameraEntrySchema>;

export function cameraStoreKey(projectId: string, areaId: string): string {
  return `simtj.editor.camera.${projectId}.${areaId}`;
}

/** Strict: anything that is not a finite, in-range view is ignored (1.7). */
export function parseCameraEntry(raw: string | null): CameraView | null {
  if (raw === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = CameraEntrySchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

export function serializeCameraEntry(view: CameraView): string {
  return JSON.stringify({
    center: [view.center[0], view.center[1]],
    zoom: view.zoom,
    bearing: view.bearing,
    pitch: view.pitch,
  });
}

/**
 * Throttle with a trailing write. `onMove` returns the view to write now, or `null` when it is
 * held back; `flush` returns the held view, if any.
 */
export function cameraWriter(now: () => number): {
  onMove(view: CameraView): CameraView | null;
  flush(): CameraView | null;
} {
  let lastWriteAt: number | null = null;
  let held: CameraView | null = null;
  return {
    onMove(view) {
      const t = now();
      if (lastWriteAt === null || t - lastWriteAt >= CAMERA_WRITE_INTERVAL_MS) {
        lastWriteAt = t;
        held = null;
        return view;
      }
      held = view;
      return null;
    },
    flush() {
      const out = held;
      held = null;
      if (out !== null) lastWriteAt = now();
      return out;
    },
  };
}
